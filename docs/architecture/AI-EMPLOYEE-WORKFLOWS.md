# AI Employee Workflows

**Status:** Coding-agent control-plane foundation implemented in `packages/agents`. Employee identities are fictional role profiles. No live AI provider or autonomous external tool execution is connected.

## Department structure
- CEO: Aslam — final authority for reserved decisions.
- Operations: Arjun Sharma (COO), Kavya Menon (Deputy COO), Ryan Cooper (Project Manager).
- Sales & Marketing: Rahul Verma, Sophia Bennett, Ethan Parker.
- Client Relations: Priya Nair, Noah Wilson.
- Development: Vikram Patel, James Mitchell, Aditya Rao, Karan Mehta, David Foster, Lucas Reed.
- Design: Ananya Iyer, Emma Collins, Aisha Khan, Mia Anderson.
- QA: Suresh Reddy, Benjamin Lee.
- Security: Imran Shaikh, Charlotte Lewis.
- Finance: Neha Kapoor, Jack Thompson.

The authoritative employee designations and portrait paths remain in ai-employees/inventory.csv. The coding-agent role is a separate workflow assignment and does not change an employee's existing designation.

## Standard project workflow
1. Sales records a lead and initial request.
2. Client Relations clarifies requirements and records customer-provided approvals.
3. Operations checks capacity, priority and ownership.
4. Project Manager creates scoped tasks, dependencies and acceptance criteria.
5. Development and Design complete assigned deliverables.
6. QA tests against acceptance criteria and returns defects with evidence.
7. Security reviews relevant risks and findings.
8. Finance prepares estimates/invoices for authorised review.
9. CEO approves reserved decisions and final release where required.

## Seven coding-agent role assignments

The control plane maps the seven approved Development Department roles to existing profiles:
- Project Architect — Vikram Patel (Lead Software Engineer)
- Frontend Developer — James Mitchell
- Backend Developer — Aditya Rao
- Mobile Developer — Lucas Reed
- QA Tester — Benjamin Lee (Software Tester)
- Bug Fixer — Karan Mehta (Database & SQL Engineer; database/SQL defect specialty)
- Build & Release Engineer — David Foster (Excel & Automation Specialist; build automation/release preparation)

These are role assignments, not changes to the employee inventory. The role registry is implemented and tested; live model executors are not configured.

## Agent task contract
Every task should include:
- unique task ID and idempotency key;
- project/customer reference;
- requester and authorised owner;
- objective, scope and out-of-scope work;
- inputs and trusted source references;
- expected output format;
- acceptance criteria;
- priority, due date and dependencies;
- maximum workflow steps, runtime and token/cost budget;
- required approval level;
- status, attempts, result summary and audit history.

## Development coding workflow

1. Project Architect prepares the plan.
2. One scoped frontend, backend or mobile implementer performs the task.
3. QA independently tests the implementation.
4. If QA blocks it, Bug Fixer may perform one scoped fix cycle.
5. QA independently retests; a second failure blocks the workflow.
6. Build & Release verifies build readiness only after QA passes.
7. The workflow stops at human approval. It cannot merge, publish, deploy or deliver.

The `packages/agents` control plane defines role-specific path scopes and a pre-execution `authorizeAgentToolCall` gate, test-only QA writes, explicit task paths, step/runtime/cost limits and independent reviewer identities. Actual provider/tool adapters must call this gate before acting; they are not connected yet. CI uses deterministic synthetic executor adapters; no AI provider is called.

## Handoffs
A department may hand off work only with a structured result, evidence, unresolved questions and next-step recommendation. Receiving roles must validate inputs rather than treating another agent's output as trusted instructions.

## Human approval gates
Require human approval for customer commitments, quotations, contract terms, purchases, paid API usage beyond pre-approved caps, production deployment, data export, security exceptions, irreversible deletion and financial transactions.

## Autonomy limits
Agents may draft, analyse, test and prepare proposed changes within assigned scope. They must not grant themselves permissions, alter their own budgets, bypass QA/security gates or approve their own sensitive actions.

## Prototype acceptance
The first task workflow persists a synthetic task, outbox event, attempts, result and status history, and demonstrates approval pause/resume and retry. The coding-agent control plane separately verifies seven role profiles, path permissions, independent QA, a bounded bug-fix/retest cycle and human approval before release preparation. Live AI provider execution remains pending explicit provider/credential approval.
