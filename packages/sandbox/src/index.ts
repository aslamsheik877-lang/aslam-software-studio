import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

export interface SandboxFile {
  path: string;
  content: string | Uint8Array;
}

export interface DockerSandboxOptions {
  image: string;
  dockerBinary?: string;
  timeoutMs?: number;
  memoryMb?: number;
  cpuCount?: number;
  pidsLimit?: number;
  workspaceSizeMb?: number;
  maxFiles?: number;
  maxInputBytes?: number;
  maxOutputBytes?: number;
}

export interface SandboxRunInput {
  tenantId: string;
  workspaceId: string;
  files: readonly SandboxFile[];
  command: readonly string[];
  signal?: AbortSignal;
}

export interface SandboxRunResult {
  tenantId: string;
  workspaceId: string;
  containerName: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
}

interface NormalizedOptions {
  image: string;
  dockerBinary: string;
  timeoutMs: number;
  memoryMb: number;
  cpuCount: number;
  pidsLimit: number;
  workspaceSizeMb: number;
  maxFiles: number;
  maxInputBytes: number;
  maxOutputBytes: number;
}

interface DockerResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
}

const IMAGE_DIGEST = /^(?:docker\.io\/library\/)?node@sha256:[a-f0-9]{64}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const SANDBOX_UID = "10001:10001";
const CONTAINER_PATH = "/workspace";

/** Trusted bootstrap code: customer files arrive on stdin, never via a host mount. */
const WORKSPACE_BOOTSTRAP = [
  'import fs from "node:fs/promises";',
  'import path from "node:path";',
  'const chunks = [];',
  'for await (const chunk of process.stdin) chunks.push(chunk);',
  'const files = JSON.parse(Buffer.concat(chunks).toString("utf8"));',
  'for (const file of files) {',
  '  const parts = file.path.split("/");',
  '  if (!file.path || file.path.startsWith("/") || file.path.includes("\\\\") || parts.some((part) => !part || part === "." || part === "..")) throw new Error("Unsafe workspace path.");',
  '  const target = path.join("/workspace", ...parts);',
  '  const relative = path.relative("/workspace", target);',
  '  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Workspace path escaped its tmpfs mount.");',
  '  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o777 });',
  '  await fs.writeFile(target, Buffer.from(file.contentBase64, "base64"), { flag: "wx", mode: 0o666 });',
  '  await fs.chmod(target, 0o666);',
  '}'
].join("\n");

function boundedNumber(
  name: string,
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
  integerOnly = false
): number {
  const resolved = value ?? fallback;
  if (!Number.isFinite(resolved) || resolved < minimum || resolved > maximum || (integerOnly && !Number.isInteger(resolved))) {
    throw new Error(name + " must be between " + minimum + " and " + maximum + ".");
  }
  return resolved;
}

function normalizeOptions(options: DockerSandboxOptions): NormalizedOptions {
  if (!IMAGE_DIGEST.test(options.image)) {
    throw new Error("Sandbox image must be an approved Node runtime image pinned to an OCI sha256 digest; mutable or unapproved images are not allowed.");
  }
  const dockerBinary = options.dockerBinary ?? "docker";
  if (dockerBinary.trim().length === 0 || dockerBinary.includes("\0")) {
    throw new Error("dockerBinary must be a non-empty executable path.");
  }
  const workspaceSizeMb = boundedNumber("workspaceSizeMb", options.workspaceSizeMb, 256, 16, 512, true);
  const maxInputBytes = boundedNumber("maxInputBytes", options.maxInputBytes, 25 * 1024 * 1024, 1_024, 100 * 1024 * 1024, true);
  if (maxInputBytes > workspaceSizeMb * 1024 * 1024) {
    throw new Error("maxInputBytes cannot exceed the workspace tmpfs size.");
  }
  return {
    image: options.image,
    dockerBinary,
    timeoutMs: boundedNumber("timeoutMs", options.timeoutMs, 120_000, 100, 600_000, true),
    memoryMb: boundedNumber("memoryMb", options.memoryMb, 768, 128, 2_048, true),
    cpuCount: boundedNumber("cpuCount", options.cpuCount, 1, 0.1, 2),
    pidsLimit: boundedNumber("pidsLimit", options.pidsLimit, 128, 16, 512, true),
    workspaceSizeMb,
    maxFiles: boundedNumber("maxFiles", options.maxFiles, 1_000, 1, 5_000, true),
    maxInputBytes,
    maxOutputBytes: boundedNumber("maxOutputBytes", options.maxOutputBytes, 256 * 1024, 1_024, 1024 * 1024, true)
  };
}

function validateIdentifier(name: string, value: string): void {
  if (!SAFE_ID.test(value)) throw new Error(name + " must be 1-64 safe alphanumeric, dot, underscore or hyphen characters.");
}

function validateCommand(command: readonly string[]): void {
  if (!Array.isArray(command) || command.length < 1 || command.length > 64) {
    throw new Error("command must contain between 1 and 64 arguments.");
  }
  let totalLength = 0;
  for (const part of command) {
    if (typeof part !== "string" || part.length === 0 || part.includes("\0")) {
      throw new Error("command arguments must be non-empty strings without NUL bytes.");
    }
    totalLength += Buffer.byteLength(part);
  }
  if (totalLength > 8_192) throw new Error("command arguments exceed the 8192-byte limit.");
}

function validateFilePath(filePath: string): string[] {
  if (
    typeof filePath !== "string" ||
    filePath.length === 0 ||
    filePath.length > 240 ||
    filePath.startsWith("/") ||
    filePath.includes("\\") ||
    filePath.includes("\0") ||
    /[\u0000-\u001f\u007f]/.test(filePath)
  ) {
    throw new Error("Sandbox file paths must be safe relative POSIX paths.");
  }
  const segments = filePath.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    throw new Error("Sandbox file paths cannot contain empty, dot or parent-directory segments.");
  }
  return segments;
}

function encodeWorkspaceFiles(options: NormalizedOptions, files: readonly SandboxFile[]): Buffer {
  if (!Array.isArray(files) || files.length > options.maxFiles) {
    throw new Error("Sandbox input exceeds the " + options.maxFiles + "-file limit.");
  }
  const seen = new Set<string>();
  const encoded: Array<{ path: string; contentBase64: string }> = [];
  let totalBytes = 0;

  for (const file of files) {
    if (!file || (typeof file.content !== "string" && !(file.content instanceof Uint8Array))) {
      throw new Error("Each sandbox file must contain text or bytes.");
    }
    const segments = validateFilePath(file.path);
    const normalized = segments.join("/");
    if (seen.has(normalized)) throw new Error("Duplicate sandbox file path: " + normalized);
    for (let index = 1; index < segments.length; index += 1) {
      const parent = segments.slice(0, index).join("/");
      if (seen.has(parent)) throw new Error("Sandbox file path conflicts with a parent file: " + parent);
    }
    for (const existing of seen) {
      if (existing.startsWith(normalized + "/")) {
        throw new Error("Sandbox file path conflicts with an existing child: " + existing);
      }
    }
    seen.add(normalized);

    const bytes = typeof file.content === "string" ? Buffer.from(file.content, "utf8") : Buffer.from(file.content);
    totalBytes += bytes.byteLength;
    if (totalBytes > options.maxInputBytes) {
      throw new Error("Sandbox input exceeds the " + options.maxInputBytes + "-byte limit.");
    }
    encoded.push({ path: normalized, contentBase64: bytes.toString("base64") });
  }

  return Buffer.from(JSON.stringify(encoded), "utf8");
}

function runDockerCommand(
  binary: string,
  args: string[],
  timeoutMs: number,
  signal: AbortSignal | undefined,
  maxOutputBytes: number,
  stdin: Buffer | undefined = undefined
): Promise<DockerResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      resolvePromise({ exitCode: 130, stdout: "", stderr: "Sandbox execution cancelled.", timedOut: false, cancelled: true });
      return;
    }

    let child;
    try {
      child = spawn(binary, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
      rejectPromise(error);
      return;
    }

    let stdout: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    let stderr: Buffer<ArrayBufferLike> = Buffer.alloc(0);
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let stopReason: "timeout" | "cancelled" | undefined;
    let timeoutHandle: NodeJS.Timeout | undefined;
    let killHandle: NodeJS.Timeout | undefined;
    const append = (current: Buffer<ArrayBufferLike>, chunk: Buffer, truncated: (value: boolean) => void): Buffer<ArrayBufferLike> => {
      if (current.byteLength >= maxOutputBytes) {
        truncated(true);
        return current;
      }
      const remaining = maxOutputBytes - current.byteLength;
      if (chunk.byteLength > remaining) truncated(true);
      return Buffer.concat([current, chunk.subarray(0, remaining)]);
    };
    const onStdout = (chunk: Buffer): void => {
      stdout = append(stdout, chunk, (value) => { stdoutTruncated = value; });
    };
    const onStderr = (chunk: Buffer): void => {
      stderr = append(stderr, chunk, (value) => { stderrTruncated = value; });
    };
    const stop = (reason: "timeout" | "cancelled"): void => {
      if (stopReason) return;
      stopReason = reason;
      child.kill("SIGTERM");
      killHandle = setTimeout(() => child.kill("SIGKILL"), 750);
    };
    const onAbort = (): void => stop("cancelled");

    child.stdout.on("data", onStdout);
    child.stderr.on("data", onStderr);
    child.stdin.on("error", () => { /* Docker may close stdin early; close reports the command result. */ });
    child.once("error", (error) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (killHandle) clearTimeout(killHandle);
      signal?.removeEventListener("abort", onAbort);
      rejectPromise(error);
    });
    child.once("close", (code) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (killHandle) clearTimeout(killHandle);
      signal?.removeEventListener("abort", onAbort);
      const out = stdout.toString("utf8") + (stdoutTruncated ? "\n[stdout truncated]" : "");
      const err = stderr.toString("utf8") + (stderrTruncated ? "\n[stderr truncated]" : "");
      resolvePromise({
        exitCode: stopReason === "timeout" ? 124 : stopReason === "cancelled" ? 130 : code ?? 1,
        stdout: out,
        stderr: err,
        timedOut: stopReason === "timeout",
        cancelled: stopReason === "cancelled"
      });
    });

    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    timeoutHandle = setTimeout(() => stop("timeout"), timeoutMs);
    child.stdin.end(stdin);
  });
}

const SANDBOX_LABEL = "com.aslam-studio.sandbox=true";
const CREATED_AT_LABEL = "com.aslam-studio.created-at";
const ORPHAN_MAX_AGE_MS = 15 * 60 * 1000;
const MAX_REAPER_BATCH = 100;

async function removeContainer(binary: string, containerName: string): Promise<void> {
  let lastError = "docker rm returned a non-zero exit code";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await runDockerCommand(binary, ["rm", "-f", containerName], 10_000, undefined, 8_192);
    if (result.exitCode === 0 || /no such container|not found/i.test(result.stderr)) return;
    lastError = result.stderr || lastError;
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
  }
  throw new Error("Sandbox container cleanup failed after 3 attempts: " + lastError);
}

/**
 * Reaps only stale containers carrying this runner's private label and name
 * prefix. Runs before each execution so containers orphaned by a worker crash
 * are eventually removed without touching active runs (max run time is 10 min).
 * At most 100 containers are inspected per invocation.
 */
export async function reapOrphanedSandboxContainers(
  dockerBinary = "docker",
  nowMs = Date.now()
): Promise<number> {
  const listed = await runDockerCommand(
    dockerBinary,
    ["ps", "-aq", "--filter", "label=" + SANDBOX_LABEL],
    10_000,
    undefined,
    16_384
  );
  if (listed.exitCode !== 0) {
    throw new Error("Sandbox orphan scan failed: " + (listed.stderr || "docker ps returned a non-zero exit code"));
  }

  const containerIds = listed.stdout.split(/\\s+/).filter(Boolean).slice(0, MAX_REAPER_BATCH);
  let removed = 0;
  for (const containerId of containerIds) {
    if (!/^[a-f0-9]{12,64}$/i.test(containerId)) {
      throw new Error("Sandbox orphan scan returned an invalid container identifier.");
    }
    const inspected = await runDockerCommand(
      dockerBinary,
      ["inspect", "--format", "{{.Name}}|{{.Created}}|{{ index .Config.Labels \"" + CREATED_AT_LABEL + "\" }}", containerId],
      10_000,
      undefined,
      2_048
    );
    if (inspected.exitCode !== 0) {
      if (/no such object|no such container|not found/i.test(inspected.stderr)) continue;
      throw new Error("Sandbox orphan inspection failed: " + (inspected.stderr || "docker inspect returned a non-zero exit code"));
    }
    const [rawName, createdAt, createdAtLabel] = inspected.stdout.trim().split("|");
    const name = rawName?.replace(/^\\//, "");
    if (!name?.startsWith("aslam-sbx-")) continue;

    const labeledTimestamp = Number(createdAtLabel);
    const createdTimestamp = Number.isFinite(labeledTimestamp) && labeledTimestamp > 0
      ? labeledTimestamp
      : Date.parse(createdAt ?? "");
    if (!Number.isFinite(createdTimestamp) || createdTimestamp <= 0) continue;
    if (nowMs - createdTimestamp < ORPHAN_MAX_AGE_MS) continue;

    await removeContainer(dockerBinary, containerId);
    removed += 1;
  }
  return removed;
}

function createContainerArguments(options: NormalizedOptions, input: SandboxRunInput, containerName: string): string[] {
  return [
    "create",
    "--name", containerName,
    "--label", SANDBOX_LABEL,
    "--label", CREATED_AT_LABEL + "=" + String(Date.now()),
    "--label", "com.aslam-studio.tenant=" + input.tenantId,
    "--label", "com.aslam-studio.workspace=" + input.workspaceId,
    "--network", "none",
    "--read-only",
    "--memory", options.memoryMb + "m",
    "--memory-swap", options.memoryMb + "m",
    "--cpus", String(options.cpuCount),
    "--pids-limit", String(options.pidsLimit),
    "--user", SANDBOX_UID,
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges:true",
    "--ipc", "private",
    "--ulimit", "nofile=1024:1024",
    "--tmpfs", "/workspace:rw,nosuid,nodev,size=" + options.workspaceSizeMb + "m,mode=1777",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777",
    "--tmpfs", "/home/sandbox:rw,noexec,nosuid,nodev,size=16m,mode=1777",
    "--workdir", CONTAINER_PATH,
    "--env", "HOME=/tmp",
    "--env", "TMPDIR=/tmp",
    "--entrypoint", "/bin/sh",
    options.image,
    "-c",
    "while :; do sleep 3600; done"
  ];
}

/**
 * Creates a disposable Docker execution environment. Project data is streamed
 * over stdin into a bounded tmpfs; no host paths or secrets are mounted or inherited.
 */
export function createDockerSandboxRunner(rawOptions: DockerSandboxOptions) {
  const options = normalizeOptions(rawOptions);

  return {
    async run(input: SandboxRunInput): Promise<SandboxRunResult> {
      validateIdentifier("tenantId", input.tenantId);
      validateIdentifier("workspaceId", input.workspaceId);
      validateCommand(input.command);
      if (input.signal?.aborted) throw new DOMException("Sandbox execution was cancelled.", "AbortError");

      const workspacePayload = encodeWorkspaceFiles(options, input.files);
      await reapOrphanedSandboxContainers(options.dockerBinary);
      const startedAt = Date.now();
      const deadline = startedAt + options.timeoutMs;
      const containerName = "aslam-sbx-" + randomUUID().replaceAll("-", "").slice(0, 20);
      let exitCode = 1;
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let cancelled = false;

      const executeDocker = async (args: string[], stdin?: Buffer): Promise<DockerResult> => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          return { exitCode: 124, stdout: "", stderr: "Sandbox execution time limit exceeded.", timedOut: true, cancelled: false };
        }
        return runDockerCommand(options.dockerBinary, args, remaining, input.signal, options.maxOutputBytes, stdin);
      };

      try {
        const created = await executeDocker(createContainerArguments(options, input, containerName));
        stderr += created.stderr;
        if (created.exitCode !== 0 || created.timedOut || created.cancelled) {
          exitCode = created.exitCode;
          timedOut = created.timedOut;
          cancelled = created.cancelled;
        } else {
          const started = await executeDocker(["start", containerName]);
          stderr += started.stderr;
          if (started.exitCode !== 0 || started.timedOut || started.cancelled) {
            exitCode = started.exitCode;
            timedOut = started.timedOut;
            cancelled = started.cancelled;
          } else {
            const loaded = await executeDocker([
              "exec", "-i", "-u", SANDBOX_UID, "-w", CONTAINER_PATH,
              "-e", "HOME=/tmp", "-e", "TMPDIR=/tmp",
              containerName, "node", "--input-type=module", "-e", WORKSPACE_BOOTSTRAP
            ], workspacePayload);
            stderr += loaded.stderr;
            if (loaded.exitCode !== 0 || loaded.timedOut || loaded.cancelled) {
              exitCode = loaded.exitCode;
              timedOut = loaded.timedOut;
              cancelled = loaded.cancelled;
            } else {
              const executed = await executeDocker([
                "exec", "-u", SANDBOX_UID, "-w", CONTAINER_PATH,
                "-e", "HOME=/tmp", "-e", "TMPDIR=/tmp",
                containerName, ...input.command
              ]);
              exitCode = executed.exitCode;
              stdout = executed.stdout;
              stderr += executed.stderr;
              timedOut = executed.timedOut;
              cancelled = executed.cancelled;
            }
          }
        }
      } finally {
        await removeContainer(options.dockerBinary, containerName);
      }

      return {
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        containerName,
        exitCode,
        stdout,
        stderr,
        timedOut,
        cancelled,
        durationMs: Date.now() - startedAt
      };
    }
  };
}
