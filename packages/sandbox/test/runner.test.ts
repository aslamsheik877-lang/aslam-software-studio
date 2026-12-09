import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDockerSandboxRunner, reapOrphanedSandboxContainers } from "../src/index.js";

const digestImage = `node@sha256:${"a".repeat(64)}`;

test("requires a digest-pinned image and rejects mutable tags", () => {
  assert.throws(
    () => createDockerSandboxRunner({ image: "node:24-bookworm-slim" }),
    /pinned to an OCI sha256 digest/
  );
  assert.doesNotThrow(() => createDockerSandboxRunner({ image: digestImage }));
  assert.throws(
    () => createDockerSandboxRunner({ image: `untrusted.example/runtime@sha256:${"a".repeat(64)}` }),
    /approved Node runtime image/
  );
});

test("rejects unsafe resource limits before starting Docker", () => {
  assert.throws(() => createDockerSandboxRunner({ image: digestImage, memoryMb: 64 }), /memoryMb/);
  assert.throws(() => createDockerSandboxRunner({ image: digestImage, cpuCount: 4 }), /cpuCount/);
  assert.throws(() => createDockerSandboxRunner({ image: digestImage, pidsLimit: 4 }), /pidsLimit/);
  assert.throws(() => createDockerSandboxRunner({ image: digestImage, timeoutMs: 900_000 }), /timeoutMs/);
  assert.throws(() => createDockerSandboxRunner({ image: digestImage, workspaceSizeMb: 1 }), /workspaceSizeMb/);
});

test("rejects unsafe tenant and workspace identifiers before Docker execution", async () => {
  const runner = createDockerSandboxRunner({ image: digestImage });
  await assert.rejects(
    runner.run({ tenantId: "../tenant", workspaceId: "demo-1", files: [], command: ["true"] }),
    /tenantId/
  );
  await assert.rejects(
    runner.run({ tenantId: "tenant-1", workspaceId: "demo;docker", files: [], command: ["true"] }),
    /workspaceId/
  );
});

test("rejects shell-injection-shaped command arguments only as ordinary arguments, not shell input", async () => {
  const runner = createDockerSandboxRunner({ image: digestImage });
  await assert.rejects(
    runner.run({ tenantId: "tenant-1", workspaceId: "demo-1", files: [], command: [] }),
    /between 1 and 64 arguments/
  );
  await assert.rejects(
    runner.run({ tenantId: "tenant-1", workspaceId: "demo-1", files: [], command: ["node", "x\0y"] }),
    /without NUL bytes/
  );
});

test("rejects traversal, absolute, backslash and duplicate input paths", async () => {
  const runner = createDockerSandboxRunner({ image: digestImage });
  const input = (files: Array<{ path: string; content: string }>) => runner.run({
    tenantId: "tenant-1",
    workspaceId: "demo-1",
    files,
    command: ["true"]
  });
  for (const path of ["../escape", "/absolute", "a/../../escape", "a\\b", "a//b", "./dot"]) {
    await assert.rejects(input([{ path, content: "x" }]), /safe relative POSIX|empty, dot or parent/);
  }
  await assert.rejects(
    input([{ path: "same.txt", content: "one" }, { path: "same.txt", content: "two" }]),
    /Duplicate sandbox file path/
  );
});

test("enforces file-count and input-byte limits before Docker execution", async () => {
  const runner = createDockerSandboxRunner({
    image: digestImage,
    maxFiles: 1,
    maxInputBytes: 1_024
  });
  await assert.rejects(
    runner.run({
      tenantId: "tenant-1",
      workspaceId: "demo-1",
      files: [{ path: "a", content: "1" }, { path: "b", content: "2" }],
      command: ["true"]
    }),
    /1-file limit/
  );
  await assert.rejects(
    runner.run({
      tenantId: "tenant-1",
      workspaceId: "demo-1",
      files: [{ path: "a", content: "x".repeat(1_025) }],
      command: ["true"]
    }),
    /1024-byte limit/
  );
});

test("rejects an already-aborted request without creating a container", async () => {
  const runner = createDockerSandboxRunner({ image: digestImage });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    runner.run({
      tenantId: "tenant-1",
      workspaceId: "demo-1",
      files: [],
      command: ["true"],
      signal: controller.signal
    }),
    (error: unknown) => error instanceof DOMException && error.name === "AbortError"
  );
});

test("reaps stale orphan containers, preserves recent containers, and retries transient cleanup errors", {
  skip: process.platform === "win32"
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "aslam-sandbox-reaper-"));
  const dockerBinary = join(directory, "fake-docker");
  const retryState = join(directory, "retry-state");
  const removedState = join(directory, "removed-state");
  const staleId = "a".repeat(64);
  const freshId = "b".repeat(64);
  const nowMs = 2_000_000_000_000;
  const staleCreated = nowMs - 16 * 60 * 1000;
  const freshCreated = nowMs - 2 * 60 * 1000;
  const script = `#!/bin/sh
set -eu
case "$1" in
  ps)
    printf '%s\n' '${staleId}' '${freshId}'
    ;;
  inspect)
    case "$4" in
      '${staleId}') printf '/aslam-sbx-stale|2026-01-01T00:00:00Z|${staleCreated}\n' ;;
      '${freshId}') printf '/aslam-sbx-fresh|2026-01-01T00:00:00Z|${freshCreated}\n' ;;
      *) exit 3 ;;
    esac
    ;;
  rm)
    if [ "$3" = '${staleId}' ]; then
      if [ ! -f '${retryState}' ]; then
        echo 'first-attempt' > '${retryState}'
        echo 'temporary daemon error' >&2
        exit 1
      fi
      echo "$3" >> '${removedState}'
      exit 0
    fi
    exit 4
    ;;
  *) exit 5 ;;
esac
`;
  try {
    await writeFile(dockerBinary, script, "utf8");
    await chmod(dockerBinary, 0o755);
    const removed = await reapOrphanedSandboxContainers(dockerBinary, nowMs);
    assert.equal(removed, 1);
    assert.equal((await readFile(removedState, "utf8")).trim(), staleId);
    assert.ok((await readFile(retryState, "utf8")).length > 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
