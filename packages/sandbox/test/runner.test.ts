import assert from "node:assert/strict";
import { test } from "node:test";
import { createDockerSandboxRunner } from "../src/index.js";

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
