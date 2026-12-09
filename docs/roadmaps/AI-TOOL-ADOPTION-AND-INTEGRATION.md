# AI Tool Adoption and Software Integration Roadmap

Status: Approved execution sequence
Execution rule: Complete one stage, verify it with evidence, and obtain the stage gate before starting the next stage. No parallel stage work and no skipping ahead.

## Business objective

Start ASLAM SOFTWARE STUDIO with low or zero recurring AI infrastructure cost while the company serves its first customers gradually. Prioritize a successful first customer delivery over premature scale. Customer demos are temporary (target 1–2 days), isolated per customer, use synthetic/sample data, and must clearly disclose simulated integrations. Paid production services are considered only after a customer confirms an order and the owner approves the cost.

## Provider and tool roles

- **Ollama** — primary local AI inference/development provider. It is the default provider for internal AI workflows when the employee machine or designated company host can run the selected model reliably.
- **Kilo Code** — employee coding agent and coding assistant. It is a developer productivity tool, not automatically an API backend or an embedded runtime provider. Use its free-model routing only within provider terms and do not send confidential customer data to unapproved third parties.
- **NVIDIA NIM free endpoints** — internal model experimentation, quality/speed comparisons, and prototyping only. Do not rely on free endpoints for customer production or promise unlimited capacity. Do not send confidential customer data.
- **Customer Demo Builder** — company workflow for creating isolated, short-lived customer demos with synthetic data and permitted free-tier/sandbox services. This is a company product workflow, not an AI provider.

## Sequential execution plan

### Stage 0 — Roadmap and baseline audit
Scope:
- Record this approved order and execution gates.
- Audit current provider interfaces, agent worker, demo builder, sandbox and publishing gaps before implementation.
- Keep the existing draft demo-generation PR separate; do not claim the AI demo builder is complete.

Exit criteria:
- This roadmap is committed.
- Current implementation status and blockers are documented.
- No provider secrets or paid services are enabled.

### Stage 1 — Adopt and validate Ollama for employees
Scope:
- Confirm the actual employee development environment can run Ollama and the chosen model (RAM, disk, CPU/GPU, operating system).
- Establish a standard local endpoint, model selection policy, health check, timeout and resource expectations.
- Test requirements analysis, planning, code assistance and structured JSON responses using synthetic test prompts.
- Keep Ollama as the primary provider; no hosted fallback silently receives customer data.

Exit criteria:
- A documented employee setup works on at least one supported development machine.
- Health check and representative prompt tests pass.
- Model/resource limitations are documented.
- No secrets or customer-confidential information are exposed.
- Only then may Stage 2 begin.

### Stage 2 — Adopt Kilo Code for employee coding
Scope:
- Select supported editor/CLI setup and install Kilo Code for the employee development workflow.
- Configure the approved free-model routing and explain which providers may receive prompts.
- Test repository-aware code changes, debugging, tests and human review using a non-sensitive sample project.
- Keep Kilo as an employee tool; do not treat it as an application API or embed it into the customer runtime without a separately validated supported integration.

Exit criteria:
- At least one employee workflow can complete a sample code-edit/test/review task.
- Provider privacy/retention and rate-limit constraints are documented.
- No unapproved provider or confidential customer data is used.
- Only then may Stage 3 begin.

### Stage 3 — Adopt NVIDIA NIM for internal model experiments
Scope:
- Create/configure a developer account only if needed and only under the free endpoint terms.
- Test a small set of models with synthetic prompts.
- Compare quality, latency, response format and rate limits against Ollama.
- Store no API key in source control; use local secret storage/environment configuration.
- Do not make NIM free endpoints a production dependency.

Exit criteria:
- Repeatable benchmark results are recorded.
- Free-tier limitations and data handling are documented.
- No customer production traffic or confidential content is routed to free endpoints.
- Only then may Stage 4 begin.

### Stage 4 — Adopt the customer demo operating procedure
Scope:
- Define employee steps from approved customer requirements to isolated demo, customer review, feedback and quotation/order handoff.
- Enforce synthetic/sample data, explicit demo labeling, simulated integration disclosure, least privilege and 1–2 day target lifetime.
- Confirm cleanup and deletion expectations, per-demo resource limits and audit trail.
- Use free-tier services only where their terms allow the intended demo use.

Exit criteria:
- An employee can follow the procedure end-to-end for a sample customer.
- Isolation, expiry, cleanup, feedback capture and audit evidence are verified.
- No production credentials or real customer data are used.
- Only then may software integration begin.

## Software implementation sequence (after all adoption stages pass)

### Stage 5 — Integrate Ollama into the company AI provider layer
- Connect the existing local Ollama adapter to the actual worker execution path.
- Add health checks, model configuration, bounded timeouts/output, structured response validation, retries where safe and clear failure reporting.
- Verify that Ollama is still the primary provider and hosted services are never used as an implicit fallback.
- Add automated tests and a real end-to-end worker test.

Exit gate: actual worker inference succeeds against a reachable Ollama instance; tests prove loopback restrictions and no accidental hosted routing.

### Stage 6 — Integrate Kilo into employee development operations (not customer runtime)
- Decide whether repository templates, employee onboarding scripts and approved editor configuration can be safely standardized.
- Add only supported, maintainable configuration/documentation.
- Do not invent a Kilo API integration or expose Kilo credentials to the company backend.

Exit gate: employee onboarding and a sample coding workflow are reproducible; no unsupported runtime integration exists.

### Stage 7 — Add NVIDIA NIM as an opt-in internal evaluation adapter
- Add a provider adapter only if its official API/terms and security requirements are validated.
- Keep it disabled by default and restricted to internal synthetic-data evaluation.
- Enforce explicit opt-in, quotas, timeouts, secret handling and audit records.

Exit gate: tests prove it cannot receive customer production traffic or confidential data by default.

### Stage 8 — Complete the real customer demo generation engine
- Implement isolated per-customer project workspaces and constrained execution.
- Implement actual project/code generation, dependency installation, build/test, error-fix/retest loop and resource limits.
- Implement safe preview publishing, access control, expiry, cleanup and customer feedback/revision flow.
- Keep production credentials, paid integrations and production data disabled until an order is confirmed and separately approved.

Exit gate: a complete synthetic customer scenario produces a genuinely runnable, isolated preview, passes build/tests, supports feedback, expires and is cleaned up. Security and lifecycle tests must pass.

### Stage 9 — Production activation after a confirmed customer order
- Review customer scope, data classification, security, provider terms, cost and hosting.
- Obtain owner approval for every paid provider/service and any recurring commitment.
- Configure production-grade credentials, data storage, monitoring, backups, access controls and support.
- Deploy only after production acceptance tests pass.

Exit gate: customer order and owner approval are recorded; production security, reliability, cost and acceptance checks pass.

## Non-negotiable stage control

For every stage:
1. Work only on the current stage.
2. Implement the complete scoped task.
3. Run fresh relevant tests/verification.
4. Fix every discovered failure and rerun verification.
5. Report exact evidence, remaining limitations and cost implications.
6. Mark the stage COMPLETE only when its exit criteria pass.
7. Do not start or hand over the next stage until the current stage is COMPLETE.

Never claim a local installation, external account activation, live provider request, successful demo deployment or passing CI unless it was actually performed and verified. Never enable paid billing or commit secrets without explicit owner approval.
