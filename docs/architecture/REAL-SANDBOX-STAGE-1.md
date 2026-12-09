# Stage 1 — Isolated Docker Sandbox

Status: implementation added; CI verification is required before this stage is accepted.

## Security boundary

The sandbox runner creates one disposable Docker container per execution. It is deliberately independent of model providers: no model, code-generation loop, customer preview publisher, or production credential is enabled by this stage.

The worker host must be a trusted, patched machine with a protected Docker daemon. The sandbox container never receives the Docker socket, project host mounts, host network, provider credentials, employee sessions, or inherited worker environment variables. Docker containers share the host kernel; this is OS-level isolation, not VM isolation. Before running hostile, adversarial customer code in production, use a dedicated hardened runner and assess a stronger boundary such as gVisor or Firecracker.

## Container policy

- Only the approved official Node runtime image is accepted, and it must be supplied as an immutable `@sha256:` digest. Mutable tags and unapproved image repositories are rejected by the runner.
- Network mode is `none`; only the container loopback interface is available.
- Process runs as numeric UID/GID `10001:10001`, with all Linux capabilities dropped and `no-new-privileges` enabled.
- Root filesystem is read-only.
- No host bind mounts or named host volumes are used.
- Project files are streamed over the Docker exec stdin pipe into a per-run `tmpfs` workspace with a hard size limit. No host staging directory, project bind mount, or archive extraction is used. Temporary directories are separate bounded `tmpfs` mounts.
- Default limits: 768 MiB memory, 1 CPU, 128 PIDs, 256 MiB workspace, 120 seconds, 1,000 files, 25 MiB input and 256 KiB captured output. Configuration is validated against hard upper bounds.
- Only explicitly supplied files and command arguments are passed to the container. Commands are launched with argument arrays, never through a host shell.
- File paths are checked for absolute paths, traversal, backslashes, control bytes and duplicates. File contents are created as regular files; archives and symlinks are not extracted.
- Timeout, cancellation, success and failure all lead to container removal. Cleanup is retried three times; persistent failure is surfaced. Before each new execution, a bounded orphan reaper removes only runner-labeled containers older than 15 minutes, preserving recent active runs. The worker host must continue invoking the runner for this recovery sweep to occur.

## CI verification

The foundation workflow pulls the Node runtime image, resolves it to its immutable registry digest, and passes that digest to the runner. The Docker integration suite checks:

1. Non-root UID, zero effective capabilities and `no-new-privileges`.
2. Read-only container root and writable project tmpfs.
3. No non-loopback network interfaces.
4. Memory, CPU, PID and workspace-size limits visible from inside the container.
5. No inherited database/provider credentials.
6. Fresh workspace isolation between separate customer executions.
7. Timeout and cancellation terminate and remove the container.
8. Unit-level rejection of mutable images, unsafe identifiers, command arguments, path traversal, duplicate files and oversized inputs.\n9. Stale orphan containers are removed while recent active containers are preserved.

## Scope and limitations

This stage provides the reusable isolated execution primitive and real Docker security tests. It does not yet connect customer demo requests to the sandbox worker, generate source code, install dependencies over the network, retrieve build artifacts, run an independent QA/fix loop, or publish previews. Those remain later stages and must not be described as complete.

The sandbox image must contain the required toolchain before execution. Network access remains disabled; there is no implicit package download or fallback to host execution.
