import type { SandboxFile, SandboxRunResult } from "./index.js";

export interface SandboxCommandRunner {
  run(input: {
    tenantId: string;
    workspaceId: string;
    files: readonly SandboxFile[];
    command: readonly string[];
    signal?: AbortSignal;
  }): Promise<SandboxRunResult>;
}

export interface TestingFixingInput {
  tenantId: string;
  workspaceId: string;
  files: readonly SandboxFile[];
  testCommand: readonly string[];
  /** Exact relative paths that a fixer may change. */
  allowedFixPaths: readonly string[];
  /** Number of repair cycles after the initial test; bounded to 0-2. */
  maxFixAttempts?: number;
  signal?: AbortSignal;
}

export interface FixRequest {
  files: readonly SandboxFile[];
  testResult: SandboxRunResult;
  attempt: number;
  signal?: AbortSignal;
}

export type SandboxFixer = (request: FixRequest) => Promise<readonly SandboxFile[]>;

export interface TestingFixingResult {
  status: "PASSED" | "BLOCKED";
  files: readonly SandboxFile[];
  testRuns: number;
  fixAttempts: number;
  history: readonly SandboxRunResult[];
  blocker?: string;
}

/**
 * Runs approved tests in a fresh disposable sandbox for every attempt.
 * Fixes are injected by the caller and restricted to an explicit path allowlist.
 * This module never publishes, deploys, or writes into a host workspace.
 */
export async function runSandboxTestingFixingLoop(
  runner: SandboxCommandRunner,
  input: TestingFixingInput,
  fixer?: SandboxFixer
): Promise<TestingFixingResult> {
  if (!input.tenantId || !input.workspaceId) throw new Error("Tenant and workspace identifiers are required.");
  if (!Array.isArray(input.files) || input.files.length === 0) throw new Error("At least one generated source file is required.");
  if (!Array.isArray(input.testCommand) || input.testCommand.length === 0) throw new Error("An approved test command is required.");

  const maxFixAttempts = input.maxFixAttempts ?? 1;
  if (!Number.isInteger(maxFixAttempts) || maxFixAttempts < 0 || maxFixAttempts > 2) {
    throw new Error("maxFixAttempts must be an integer between 0 and 2.");
  }

  const sourcePaths = new Set(input.files.map((file) => file.path));
  const allowed = new Set(input.allowedFixPaths);
  if (allowed.size !== input.allowedFixPaths.length || [...allowed].some((path) => {
    if (typeof path !== "string" || path.length === 0 || !sourcePaths.has(path) || path.includes("\\")) return true;
    const segments = path.split("/");
    return segments.some((segment) => segment === "." || segment === ".." || segment === ".git" || segment === "node_modules" || segment === ".npmrc" || segment.startsWith(".env"));
  })) {
    throw new Error("allowedFixPaths must contain unique existing source paths and cannot include secret or dependency paths.");
  }
  }

  let files = input.files.map((file) => ({ path: file.path, content: file.content }));
  const history: SandboxRunResult[] = [];
  let fixAttempts = 0;

  for (let run = 0; run <= maxFixAttempts; run += 1) {
    if (input.signal?.aborted) throw new DOMException("Testing and fixing was cancelled.", "AbortError");

    const result = await runner.run({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      files,
      command: input.testCommand,
      ...(input.signal ? { signal: input.signal } : {})
    });
    history.push(result);

    if (result.cancelled || input.signal?.aborted) {
      throw new DOMException("Testing and fixing was cancelled.", "AbortError");
    }
    if (result.timedOut) {
      return { status: "BLOCKED", files, testRuns: history.length, fixAttempts, history, blocker: "Sandbox test execution timed out." };
    }
    if (result.exitCode === 0) {
      return { status: "PASSED", files, testRuns: history.length, fixAttempts, history };
    }
    if (!fixer || fixAttempts >= maxFixAttempts) {
      return { status: "BLOCKED", files, testRuns: history.length, fixAttempts, history, blocker: "Tests failed and no approved repair cycle remains." };
    }

    const proposed = await fixer({ files, testResult: result, attempt: fixAttempts + 1, ...(input.signal ? { signal: input.signal } : {}) });
    if (input.signal?.aborted) throw new DOMException("Testing and fixing was cancelled.", "AbortError");
    if (!Array.isArray(proposed) || proposed.length === 0) {
      return { status: "BLOCKED", files, testRuns: history.length, fixAttempts, history, blocker: "Fixer returned no valid source files." };
    }

    const seen = new Set<string>();
    for (const file of proposed) {
      if (!file || !allowed.has(file.path)) {
        throw new Error("Fixer attempted to change a path outside the approved fix allowlist.");
      }
      if (seen.has(file.path)) throw new Error("Fixer returned a duplicate file path.");
      seen.add(file.path);
      if (typeof file.content !== "string" && !(file.content instanceof Uint8Array)) {
        throw new Error("Fixer returned a file without valid text or byte content.");
      }
    }

    const replacements = new Map<string, SandboxFile>();
    for (const file of proposed) replacements.set(file.path, file);
    files = files.map((file) => replacements.get(file.path) ?? file);
    for (const file of proposed) {
      if (!files.some((existing) => existing.path === file.path)) {
        throw new Error("Fixer cannot add files that were not present in the generated source bundle.");
      }
    }
    fixAttempts += 1;
  }

  return { status: "BLOCKED", files, testRuns: history.length, fixAttempts, history, blocker: "Testing loop ended without a passing result." };
}
