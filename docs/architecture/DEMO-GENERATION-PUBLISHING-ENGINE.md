# Demo Generation & Publishing Engine

Status: Stage 2 bounded code generation is routed through the BullMQ worker. Stage 3 has an isolated, bounded sandbox testing/fixing orchestrator with deterministic unit tests; worker integration and full end-to-end verification remain pending. Preview publishing remains disabled.

## Customer outcome

A customer submits requirements once. The studio turns those requirements into a usable, isolated preview, gives the customer a private HTTPS link, collects structured feedback, and publishes a new preview for every approved revision. Employees remain the customer-facing owners; the owner does not need to operate the build pipeline.

## Current verified baseline and gaps

The repository currently has:
- Demo workspace records, requirement-revision binding, sandbox/simulated integration manifests, synthetic-data policy, expiry metadata, audit events and transactional outbox events.
- A coding-agent role/orchestration control plane with scoped path permissions, QA handoff, bounded workflow steps/runtime/budget, and a human-approval stop.
- A BullMQ worker supporting `foundation.echo` and `code.generate`; code generation is enabled only when the worker is explicitly configured with the loopback-only Ollama URL and model.

The following are not yet implemented or verified:
- Worker integration that materializes the persisted generated bundle and invokes the Stage 3 testing/fixing orchestrator.
- Per-demo workspace materialization and immutable source-artifact storage. The worker persists the validated Stage 2 bundle in the bounded workflow-run output, but does not write generated files to a host or customer workspace.
- An isolated build/test execution sandbox for customer-specific source code.
- A real deployment adapter that creates and tears down preview environments.
- A customer-facing preview portal and feedback/revision loop.
- Runtime metering, quota enforcement, cleanup and deployment health checks.

Do not mark a demo READY or expose a preview URL until the deployed application passes health checks and the artifact is tied to the exact source revision that was tested.

## End-to-end workflow

1. **Intake freeze** — snapshot the current approved requirement revision, acceptance criteria, supported devices, language, brand assets, integrations, and explicit exclusions. Later requirement changes create a new revision; they must not mutate an in-flight build.
2. **Plan** — Architect agent produces a feature map, page map, data model, API contract, integration matrix, test plan and estimate. Employee reviews unclear or contradictory requirements.
3. **Generate** — provider adapter receives a bounded task contract and only the approved synthetic sample data. It writes into a disposable per-demo workspace/branch, never into `main`.
4. **Build and test** — run dependency installation, type-check, lint, unit/integration tests, accessibility checks, production build and smoke tests inside a resource-limited sandbox. QA is independent from implementation. Failed checks trigger one bounded bug-fix/retest cycle; unresolved failures block release.
5. **Package** — produce an immutable artifact with source commit, dependency lockfile, build logs, test evidence, SBOM where supported, and an artifact digest.
6. **Deploy preview** — deploy the immutable artifact to a disposable isolated environment with a random unguessable preview identifier, HTTPS, no production secrets, synthetic data and outbound integration allowlists. Verify readiness from outside the deployment.
7. **Customer review** — provide a polished mobile-first preview page, clear demo limitations, feedback categories, screenshots/notes, and revision history. Customer feedback creates a new build request linked to the same enquiry and a new revision.
8. **Approval and handoff** — customer approval is recorded separately from employee release approval. Production credentials, real payment processing, live customer data, domain cutover and production deployment require explicit authorization and a separately approved production plan.
9. **Expiry and cleanup** — automatically stop and delete preview resources and synthetic data at expiry; retain only permitted audit/build metadata. Provide employee-visible expiry warnings and a controlled extension flow.

## Stage 3 — sandbox testing/fixing loop (implementation in progress)

The sandbox package now exports `runSandboxTestingFixingLoop`. It runs the approved test command through the disposable Docker sandbox runner, records each run, supports at most two repair cycles, and requires the injected fixer to modify only pre-existing files explicitly named in `allowedFixPaths`. A passing test returns `PASSED`; timeout or exhausted failures return `BLOCKED`. Deterministic tests cover first-run success, fail/fix/retest, bounded retries, timeout handling, out-of-allowlist writes and invalid retry limits. This is an orchestration primitive, not yet connected to the BullMQ worker or a live AI bug-fixer. It must not be considered complete until CI and real Docker integration evidence pass.

## Stage 2 — bounded code generation

The current code-generation primitive performs two provider calls in sequence: a Project Architect produces a typed implementation plan, then the selected implementation role returns complete source files. The result is accepted only after schema, exact-path allowlist, secret-material, duplicate-path, file-count and byte-limit checks. Invalid structured output may receive one bounded correction attempt. Provider identity, model, data-egress classification and cost are recorded in the result. External providers are blocked unless the task explicitly approves customer-data transfer, and external providers must report cost for budget enforcement.

The current Ollama adapter is marked `LOCAL_ONLY` and reports zero provider cost. No hosted provider adapter is enabled. The worker accepts an explicit `code.generate` task, validates its bounded contract, invokes the injected provider-neutral generation workflow, and persists the resulting `READY_FOR_TESTING` source bundle in the associated workflow-run output with a 256000-byte cap. Generated files are not materialized into a workspace or executed by this stage; Stage 3 owns sandbox execution and the testing/fixing loop.

## Required architecture

### Generation adapter

Use a provider-neutral interface so the studio can switch between:
- Open-source/local coding agents on studio-controlled runners.
- A hosted model API through an OpenAI-compatible or vendor-specific adapter.
- A customer-funded provider key only when explicitly approved and securely stored.

The adapter must expose provider/model identity, token or usage metering where available, timeout/cancellation, structured output validation, retry classification, and a hard per-demo spend ceiling. No provider key is stored in source control, task payloads, prompts, build logs or customer-visible pages.

### Execution sandbox

- One isolated disposable workspace per build attempt.
- Non-root execution, read-only base image, ephemeral filesystem, CPU/RAM/PID/time/storage limits, restricted network egress and no Docker socket/host mounts.
- No access to studio production credentials, employee sessions, other customers' workspaces or production databases.
- Dependency install and build commands run from an explicit allowlist; untrusted scripts are not run on the API host.
- Cancellation and timeout terminate the entire process/container tree.
- Every changed path is checked against task/agent permissions before artifact creation.

### Preview deployment adapter

Define a provider-neutral contract for create, inspect, health-check, extend-expiry, rollback and destroy. Initial targets should be portable OCI containers on a studio-controlled Coolify/Dokploy-style host, with optional managed preview providers later. Provider selection is configuration, not business logic.

Each preview must have:
- Unique unguessable URL and HTTPS.
- Tenant isolation and no shared writable storage.
- Synthetic seed data and sandbox-only integrations.
- Explicit expiry and hard resource caps.
- Health-check result, deployment ID, artifact digest and source revision recorded.
- Automated cleanup on expiry, cancellation, failure or customer closure.

### Customer experience

The customer should see a branded status journey:
- Requirements understood
- Design and build in progress
- Quality checks
- Preview ready
- Your feedback
- Updated preview
- Approval

The preview should open directly on mobile without an account for the invited customer, while feedback submission uses a short-lived signed access token. Show a concise "What is real / What is simulated" panel for sandbox integrations. Never show internal logs, secrets, employee notes or another customer's information.

## Data and lifecycle invariants

- A demo build is immutable once packaged; every change creates a new build revision.
- Enquiry, requirement revision, demo workspace, build attempt, artifact and deployment IDs are linked.
- State transitions are compare-and-set and audited.
- Queue events are idempotent; retries cannot create duplicate deployments.
- READY means build + QA + deployment + external health check all passed.
- CUSTOMER_REVIEW means the customer link is reachable and expiry/cleanup are scheduled.
- APPROVED is not equivalent to production release.
- Deployment failure, quota exhaustion, expiry or policy violation fails closed and never silently falls back to a public/shared environment.

## Cost and provider policy

Start with open-source software and free tiers for internal experiments. Free-tier availability, commercial-use terms, sleep limits, storage, egress and preview-count caps must be rechecked before selecting a provider. The system must estimate and display expected per-demo cost before generation, enforce a hard budget, and stop before incurring unapproved paid usage. Do not promise customers unlimited free hosting or AI generation.

## Acceptance gates

The feature is not complete until all of the following have automated evidence:
1. Provider adapter contract tests, timeout/cancellation tests and budget-cap tests.
2. A real sandbox run that generates a small app from a fixture requirement without host/tenant access.
3. Independent QA and a failing-test -> fix -> retest path.
4. Immutable artifact digest and source revision linkage.
5. Real preview deployment, HTTPS reachability and external health check.
6. Revision creates a separate preview and preserves the previous revision.
7. Customer feedback is authenticated, scoped and audited.
8. Expiry destroys compute, storage and preview routes; cleanup is idempotent.
9. Negative tests prove no production credentials, live integrations or cross-tenant access.
10. End-to-end workflow test from approved requirement revision to customer preview link.
11. A clean CI run on the feature branch and reviewed pull request before merge.

## Initial implementation order

A. Define typed generation/deployment contracts and persistence for build attempts/artifacts/deployments.
B. Implement provider-neutral adapters and fake adapters for deterministic tests.
C. Add isolated sandbox runner and real provider adapter behind disabled-by-default configuration.
D. Connect demo creation to the outbox/worker with idempotent state transitions.
E. Add preview deployment, health checks, feedback/revision and expiry cleanup.
F. Run security, integration and end-to-end tests. Enable real providers only after credentials, billing caps and operator controls are configured.
