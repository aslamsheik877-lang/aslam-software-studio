# AI Employee Workflows

**Status:** Proposed workflow model. Employee identities are fictional role profiles, not deployed autonomous agents.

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

The authoritative names, roles and portrait paths remain in ai-employees/inventory.csv.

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

## Handoffs
A department may hand off work only with a structured result, evidence, unresolved questions and next-step recommendation. Receiving roles must validate inputs rather than treating another agent's output as trusted instructions.

## Human approval gates
Require human approval for customer commitments, quotations, contract terms, purchases, paid API usage beyond pre-approved caps, production deployment, data export, security exceptions, irreversible deletion and financial transactions.

## Autonomy limits
Agents may draft, analyse, test and prepare proposed changes within assigned scope. They must not grant themselves permissions, alter their own budgets, bypass QA/security gates or approve their own sensitive actions.

## Prototype acceptance
The first prototype uses one synthetic task and one configured agent role. It must save task state, produce a structured result, pause for approval when required and resume without duplicate side effects.
