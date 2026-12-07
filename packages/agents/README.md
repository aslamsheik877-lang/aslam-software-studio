# @aslam-studio/agents

A provider-neutral control plane for the seven coding-agent roles in the ASLAM SOFTWARE STUDIO Development Department.

## Seven role assignments

| Agent role | Existing employee profile | Responsibility |
|---|---|---|
| Project Architect | Vikram Patel — Lead Software Engineer | Plan architecture, task boundaries and acceptance criteria |
| Frontend Developer | James Mitchell — Frontend Developer | Scoped web UI implementation |
| Backend Developer | Aditya Rao — Backend Developer | Scoped API/backend implementation |
| Mobile Developer | Lucas Reed — Mobile App Developer | Scoped mobile implementation |
| QA Tester | Benjamin Lee — Software Tester | Independent test design and acceptance review |
| Bug Fixer | Karan Mehta — Database & SQL Engineer | Scoped defect remediation, with database/SQL specialty |
| Build & Release Engineer | David Foster — Excel & Automation Specialist | Build verification and release preparation |

The agent role is a workflow assignment; existing employee designations and portrait assets are preserved.

## Workflow

1. Project Architect prepares the task plan.
2. One scoped implementation role performs the requested work.
3. QA independently reviews and tests the result.
4. If QA blocks the result, Bug Fixer receives the findings and may perform one scoped fix cycle.
5. QA must independently retest the fix.
6. Build & Release verifies build readiness.
7. The workflow stops at `READY_FOR_HUMAN_APPROVAL`. It does not merge, publish, deploy or deliver.

A failed second QA review blocks the workflow and prevents build/release preparation.

## Permission boundaries

- Frontend, Backend and Mobile agents can write only inside their role-specific source prefixes and the task's explicit `sourcePaths`.
- QA can write only inside the task's explicit `testPaths`.
- Bug Fixer can write only inside the task's explicit `sourcePaths`.
- Project Architect is read-only.
- Build & Release can run/prepare build evidence but cannot write repository files or publish a release.
- Sensitive paths such as `.env`, credentials, private keys and secret directories are denied to repository readers.
- No coding agent receives secret-read, approval-grant, release-publish or deployment permissions.

Provider/tool adapters must call `authorizeAgentToolCall` before each repository or build tool action. Every executor result is also checked against its registered agent identity and path scope. A reviewer must be distinct from the implementer and bug fixer.

## Resource limits

Every task requires:
- explicit source and test paths;
- objective, acceptance criteria and out-of-scope boundaries;
- a maximum step count and total runtime;
- a non-negative cost budget;
- mandatory human approval before release/delivery.

Executors receive an `AbortSignal` for the total workflow deadline and must honor it. Reported execution cost is checked against the task budget.

## Provider boundary

This package does not call an AI model or external tool provider. It accepts injected executor adapters; current automated tests use deterministic synthetic adapters. No provider credentials, paid API calls, deployment or external release are configured.

## Validation

The CI workflow checks role uniqueness, path permissions, secret-path denial, workflow ordering, independent QA, one bug-fix/retest cycle, blocked release on failed QA, budget limits and runtime cancellation.
