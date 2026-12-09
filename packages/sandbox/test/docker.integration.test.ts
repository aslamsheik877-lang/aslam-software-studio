import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDockerSandboxRunner, reapOrphanedSandboxContainers } from "../src/index.js";

const enabled = process.env.SANDBOX_DOCKER_TEST === "1";
const image = process.env.SANDBOX_IMAGE ?? "";
const runner = enabled && image
  ? createDockerSandboxRunner({ image, timeoutMs: 30_000 })
  : undefined;

function runSandbox(command: string[], options: { timeoutMs?: number; signal?: AbortSignal; tenantId?: string } = {}) {
  assert.ok(runner, "Docker integration test requires SANDBOX_DOCKER_TEST=1 and a digest-pinned SANDBOX_IMAGE.");
  const selectedRunner = options.timeoutMs
    ? createDockerSandboxRunner({ image, timeoutMs: options.timeoutMs })
    : runner;
  return selectedRunner.run({
    tenantId: options.tenantId ?? "tenant-integration",
    workspaceId: "demo-integration",
    files: [{ path: "src/hello.txt", content: "hello from the isolated workspace" }],
    command,
    ...(options.signal ? { signal: options.signal } : {})
  });
}

function assertContainerRemoved(containerName: string): void {
  const remaining = execFileSync("docker", [
    "ps", "-aq", "--filter", `name=^/${containerName}$`
  ], { encoding: "utf8" }).trim();
  assert.equal(remaining, "", `container ${containerName} was not removed`);
}

test("runs a real container with tenant isolation, no network, no host mounts, and bounded resources", {
  skip: !enabled || !image
}, async () => {
  const probe = `
    const fs = require("node:fs");
    const os = require("node:os");
    const status = fs.readFileSync("/proc/self/status", "utf8");
    const field = (name) => status.match(new RegExp("^" + name + ":\\\\s+([^\\\\n]+)", "m"))?.[1]?.trim();
    let rootReadOnly = false;
    const mounts = fs.readFileSync("/proc/mounts", "utf8").split(String.fromCharCode(10));
    const rootMount = mounts.find((line) => line.split(" ")[1] === "/");
    const rootMountOptions = rootMount ? rootMount.split(" ")[3] : "missing";
    const workspaceMount = mounts.find((line) => line.split(" ")[1] === "/workspace");
    const workspaceMountType = workspaceMount ? workspaceMount.split(" ")[2] : "missing";
    rootReadOnly = Boolean(rootMount && rootMount.split(" ")[3].split(",").includes("ro"));
    const workspaceIsTmpfs = Boolean(workspaceMount && workspaceMount.split(" ")[2] === "tmpfs");
    let workspaceWritable = false;
    fs.writeFileSync("/workspace/sandbox-write-check.txt", "ok");
    workspaceWritable = fs.readFileSync("/workspace/sandbox-write-check.txt", "utf8") === "ok";
    const networkNames = Object.keys(os.networkInterfaces());
    const memoryMax = fs.readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim();
    const memorySwapMax = fs.readFileSync("/sys/fs/cgroup/memory.swap.max", "utf8").trim();
    const cpuMax = fs.readFileSync("/sys/fs/cgroup/cpu.max", "utf8").trim();
    const pidsMax = fs.readFileSync("/sys/fs/cgroup/pids.max", "utf8").trim();
    const workspaceStats = fs.statfsSync("/workspace");
    const workspaceBytes = workspaceStats.bsize * workspaceStats.blocks;
    console.log(JSON.stringify({
      uid: process.getuid(),
      capEff: field("CapEff"),
      noNewPrivs: field("NoNewPrivs"),
      networkNames,
      rootReadOnly,
      rootMountOptions,
      workspaceIsTmpfs,
      workspaceMountType,
      workspaceWritable,
      memoryMax,
      memorySwapMax,
      cpuMax,
      pidsMax,
      workspaceBytes,
      suppliedFile: fs.readFileSync("/workspace/src/hello.txt", "utf8"),
      leakedSecrets: ["DATABASE_URL", "REDIS_URL", "OLLAMA_BASE_URL", "AWS_ACCESS_KEY_ID"].filter((key) => Boolean(process.env[key]))
    }));
  `;
  const result = await runSandbox(["node", "-e", probe]);
  assert.equal(result.exitCode, 0, result.stderr);
  const data = JSON.parse(result.stdout.trim()) as {
    uid: number;
    capEff: string;
    noNewPrivs: string;
    networkNames: string[];
    rootReadOnly: boolean;
    rootMountOptions: string;
    workspaceIsTmpfs: boolean;
    workspaceMountType: string;
    workspaceWritable: boolean;
    memoryMax: string;
    memorySwapMax: string;
    cpuMax: string;
    pidsMax: string;
    workspaceBytes: number;
    suppliedFile: string;
    leakedSecrets: string[];
  };
  assert.equal(data.uid, 10001, "sandbox UID must be non-root: " + JSON.stringify(data));
  assert.equal(data.capEff, "0000000000000000", "all effective Linux capabilities must be dropped: " + JSON.stringify(data));
  assert.equal(data.noNewPrivs, "1", "no-new-privileges must be enabled: " + JSON.stringify(data));
  assert.deepEqual(data.networkNames.filter((name) => name !== "lo"), [], "sandbox must have no non-loopback network interface: " + JSON.stringify(data));
  assert.equal(data.rootReadOnly, true, "container root filesystem must be read-only: " + JSON.stringify(data));
  assert.equal(data.workspaceIsTmpfs, true, "workspace must be a tmpfs mount, not a host path: " + JSON.stringify(data));
  assert.equal(data.workspaceWritable, true, "workspace tmpfs must be writable: " + JSON.stringify(data));
  assert.ok(Number(data.memoryMax) <= 768 * 1024 * 1024, "memory cgroup limit missing or too high: " + JSON.stringify(data));
  assert.equal(data.memorySwapMax, "0", "swap must be disabled: " + JSON.stringify(data));
  const [quota, period] = data.cpuMax.split(" ").map(Number);
  assert.ok(quota! / period! <= 1.01, "CPU quota missing or too high: " + JSON.stringify(data));
  assert.equal(data.pidsMax, "128", "PID limit must be enforced: " + JSON.stringify(data));
  assert.ok(data.workspaceBytes <= 256 * 1024 * 1024, "workspace tmpfs size limit missing or too high: " + JSON.stringify(data));
  assert.equal(data.suppliedFile, "hello from the isolated workspace");
  assert.deepEqual(data.leakedSecrets, []);
  assertContainerRemoved(result.containerName);
});

test("does not share files between separate customer executions", {
  skip: !enabled || !image
}, async () => {
  const first = await runSandbox([
    "node", "-e",
    "require('node:fs').writeFileSync('/workspace/customer-private.txt', 'tenant-a-only'); console.log('written')"
  ], { tenantId: "tenant-a" });
  assert.equal(first.exitCode, 0, first.stderr);
  assertContainerRemoved(first.containerName);

  const second = await runSandbox([
    "node", "-e",
    "const fs=require('node:fs'); if(fs.existsSync('/workspace/customer-private.txt')) process.exit(9); console.log('clean-workspace')"
  ], { tenantId: "tenant-b" });
  assert.equal(second.exitCode, 0, second.stderr);
  assert.match(second.stdout, /clean-workspace/);
  assertContainerRemoved(second.containerName);
});

test("kills timed-out execution and removes its container", {
  skip: !enabled || !image
}, async () => {
  const result = await runSandbox(["node", "-e", "setTimeout(() => {}, 30000)"], { timeoutMs: 20_000 });
  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, 124);
  assertContainerRemoved(result.containerName);
});

test("cancels a running container and removes it", {
  skip: !enabled || !image
}, async () => {
  const controller = new AbortController();
  const pending = runSandbox(["node", "-e", "setTimeout(() => {}, 30000)"], { signal: controller.signal });
  setTimeout(() => controller.abort(), 5_000);
  const result = await pending;
  assert.equal(result.cancelled, true);
  assert.equal(result.exitCode, 130);
  assertContainerRemoved(result.containerName);
});

test("removes the container after an unsuccessful command", {
  skip: !enabled || !image
}, async () => {
  const result = await runSandbox(["node", "-e", "process.stderr.write('expected failure'); process.exit(42)"]);
  assert.equal(result.exitCode, 42);
  assert.match(result.stderr, /expected failure/);
  assertContainerRemoved(result.containerName);
});

test("reaps stale orphaned sandbox containers but preserves recent runs", {
  skip: !enabled || !image
}, async () => {
  const staleName = "aslam-sbx-orphan-" + randomUUID().replaceAll("-", "").slice(0, 16);
  const recentName = "aslam-sbx-active-" + randomUUID().replaceAll("-", "").slice(0, 16);
  execFileSync("docker", [
    "create", "--name", staleName,
    "--label", "com.aslam-studio.sandbox=true",
    "--label", "com.aslam-studio.created-at=1",
    image, "node", "-e", "setTimeout(() => {}, 30000)"
  ], { encoding: "utf8" });
  execFileSync("docker", [
    "create", "--name", recentName,
    "--label", "com.aslam-studio.sandbox=true",
    "--label", "com.aslam-studio.created-at=" + String(Date.now()),
    image, "node", "-e", "setTimeout(() => {}, 30000)"
  ], { encoding: "utf8" });

  try {
    const removed = await reapOrphanedSandboxContainers("docker");
    assert.equal(removed, 1);
    assertContainerRemoved(staleName);
    const recent = execFileSync("docker", ["ps", "-aq", "--filter", "name=^/" + recentName + "$"], { encoding: "utf8" }).trim();
    assert.notEqual(recent, "", "reaper must preserve a recent sandbox container");
  } finally {
    execFileSync("docker", ["rm", "-f", recentName], { encoding: "utf8" });
  }
});
