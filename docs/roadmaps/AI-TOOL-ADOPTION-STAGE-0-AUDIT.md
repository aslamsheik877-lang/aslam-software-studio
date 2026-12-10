# AI Tool Adoption — Stage 0 Baseline Audit

Audit date: 2026-12-07
Audited default branch: `main`
Default branch commit at audit: `eb3628c4c4eda889c513a99b29fbcc7139f842fb`
Audit scope: repository state only. No employee workstation, cloud account, external endpoint, or billing account was accessed or changed.

## Executive result

Stage 0 repository audit is complete. The repository has a role-based coding-agent control plane, a local Ollama adapter on the separate draft demo-generation branch, task queue/outbox infrastructure, and demo-workspace metadata/API behavior. It does **not** yet have a live AI inference path connected to the worker, an isolated source-code execution sandbox, or a real preview deployment/cleanup implementation.

No employee tool installation or external provider activation is claimed. No paid service or provider secret was enabled by this audit.

## Verified baseline

| Area | Observed repository state | Status |
|---|---|---|
| Task worker | `apps/worker/src/index.ts` starts PostgreSQL-backed BullMQ worker and transactional outbox dispatcher. | Present |
| Task execution | `packages/task-workflow/src/index.ts` accepts only `foundation.echo`; other task types fail as unsupported. | Prototype only |
| Agent roles and authorization | `packages/agents/src/index.ts` defines seven roles, scoped repository permissions, task contracts and sequential orchestration/human approval. | Control plane present |
| Ollama adapter | `packages/agents/src/providers.ts` exists on draft PR #9 branch only; loopback-only URL, JSON response parsing, bounded response size and timeout. | Not in main; not worker-connected |
| Ollama tests | `packages/agents/test/providers.test.ts` exists on draft PR #9 branch. | Not CI-verified in this audit |
| Kilo Code | No employee installation evidence or reproducible onboarding configuration found in the audited repository paths. | Not adopted/verified |
| NVIDIA NIM | No NIM provider adapter, credentials, or benchmark evidence in the audited repository. | Not adopted/verified |
| Customer demo records | API and `apps/api/test/free-demo-builder.test.ts` cover isolated workspace metadata, synthetic-data policy, integration mode restrictions, audit/outbox and status/feedback behavior. | Metadata/API tests present |
| Demo code execution | No isolated customer-code sandbox or resource-enforced build/test runner is connected. | Missing |
| Preview publishing | No real deployment adapter, externally verified health check, or automatic preview compute/storage teardown is connected. | Missing |
| Customer portal | No verified end-to-end customer-facing preview/feedback/revision portal. | Missing |
| CI coverage | `.github/workflows/postgres-foundation.yml` runs on named feature-branch pushes and has manual dispatch; it previously did not include this roadmap branch. | Branch trigger added in Stage 0 |

## Draft PR separation

- PR #9 (`feat/demo-generation-publishing-engine`) remains a draft and unmerged. It contains the Ollama adapter and tests, plus the demo generation/publishing architecture specification. Its own description correctly records that worker integration, sandbox execution, real publishing and CI verification remain outstanding.
- PR #10 (`docs/ai-provider-adoption-roadmap`) is the sequential adoption/integration roadmap and Stage 0 audit record. It remains a draft until Stage 0 checks are verified.
- Neither PR is represented as a completed production feature.

## Stage 0 changes

1. Recorded the approved sequence and non-negotiable stage gates in `docs/roadmaps/AI-TOOL-ADOPTION-AND-INTEGRATION.md`.
2. Added this baseline audit with concrete repository paths and current limitations.
3. Added the roadmap branch to the existing foundation validation workflow's push trigger so this branch can receive the repository's standard CI validation.
4. Did not add API keys, activate hosted providers, change production settings, or enable paid billing.

## Stage 0 exit criteria

- [x] Sequential roadmap committed to the roadmap branch.
- [x] Current provider, worker, demo and publishing baseline audited from repository files.
- [x] Existing draft demo-generation work kept separate and unmerged.
- [x] No provider secret or paid service enabled by Stage 0 changes.
- [x] Fresh GitHub Actions run #114 for corrected commit `7d0205ba13da731a0a849fd4dbd4aeae4eb053f2` completed successfully; all 29 job steps passed.

## Handoff rule

Stage 1 (Ollama employee adoption) must not begin until the Stage 0 workflow run is completed successfully and its result is inspected. If CI fails, fix the failure and obtain a fresh successful run first.

Employee adoption requires an actual supported employee development machine and its resource details. Repository-only work cannot truthfully prove that Ollama is installed or runs on a workstation.
