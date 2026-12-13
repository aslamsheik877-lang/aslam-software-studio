"use client";
import { useEffect, useState } from "react";
import { apiFetch, QUICK_CONTROLS, TASK_COLUMNS } from "../lib/api";

type Task = { id: string; title: string; status: string; priority?: string };
type Employee = { id: string; employeeCode: string; displayName: string; jobTitle: string; status?: string; department?: { name: string } | null };

export default function Dashboard() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const [pendingApproval, setPendingApproval] = useState(0);
  const [confirmControl, setConfirmControl] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [selected, setSelected] = useState<Task | null>(null);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState("ALL");
  const [filterText, setFilterText] = useState("");

  async function load() {
    try {
      const [t, e] = await Promise.all([apiFetch("/tasks?limit=100"), apiFetch("/admin/identities").catch(() => ({ identities: [] }))]);
      setTasks((t.tasks as Task[]) ?? []);
      setEmployees(((e.identities as Employee[]) ?? []).map((x) => ({ ...x })));
      setPendingApproval(((t.tasks as Task[]) ?? []).filter((x) => x.status === "WAITING_APPROVAL").length);
      setErr("");
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load dashboard. Check API login/status."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function createTask(ev: React.FormEvent) {
    ev.preventDefault(); if (!newTitle.trim()) return;
    try {
      await apiFetch("/tasks", { method: "POST", body: JSON.stringify({ title: newTitle.trim(), idempotencyKey: `web-${Date.now()}`, taskType: "foundation.echo", payload: {} }) });
      setNewTitle(""); setMsg("Task created."); await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "Task create failed."); }
  }
  async function moveTask(task: Task, status: string) {
    try { await apiFetch(`/tasks/${task.id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }); setMsg(`Task moved to ${status}.`); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Move failed."); }
  }
  async function runQuickControl(key: string) {
    // Confirmation already shown via dialog. Backend must audit-log; API route added with dashboard API.
    try { await apiFetch("/quick-controls", { method: "POST", body: JSON.stringify({ control: key, confirmed: true }) }); setMsg(`${key} recorded (audit log).`); }
    catch (e) { setErr(e instanceof Error ? e.message : "Quick Control failed. It may need CEO permission."); }
    setConfirmControl(null);
  }

  const visibleTasks = tasks.filter((t) => (filterStatus === "ALL" || t.status === filterStatus) && t.title.toLowerCase().includes(filterText.toLowerCase()));
  const byStatus = (s: string) => visibleTasks.filter((t) => t.status === s);
  const deptGroups = new Map<string, Employee[]>();
  for (const e of employees) { const d = e.department?.name ?? "Company"; deptGroups.set(d, [...(deptGroups.get(d) ?? []), e]); }

  return (
    <main id="main">
      <h1>ASLAM SOFTWARE STUDIO</h1>
      <p>CEO overview. All actions need permission and are written to the audit log.</p>
      <nav aria-label="Dashboard pages" style={{ display: "flex", gap: ".75rem", marginBottom: "1rem" }}>
        <a href="/audit">Audit log</a>
        <a href="/approvals">MCP approvals</a>
      </nav>
      {loading && <p className="status-msg" role="status">Loading dashboard…</p>}
      {msg && <p className="status-msg" role="status" aria-live="polite">{msg}</p>}
      {err && <p className="status-msg" role="alert">{err}</p>}

      <section aria-labelledby="overview-h" className="grid">
        <h2 id="overview-h" className="sr-only">Overview</h2>
        <div className="card"><strong>{tasks.length}</strong><div>Total tasks</div></div>
        <div className="card"><strong>{pendingApproval}</strong><div>Pending approvals</div></div>
        <div className="card"><strong>{tasks.filter((t) => t.status === "IN_PROGRESS").length}</strong><div>In progress</div></div>
        <div className="card"><strong>{employees.length}</strong><div>AI employees shown</div></div>
      </section>

      <section aria-labelledby="controls-h">
        <h2 id="controls-h">Quick Controls</h2>
        <p>Each button asks for confirmation first. The API writes an audit log entry.</p>
        <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
          {QUICK_CONTROLS.map((c) => (
            <button key={c.key} type="button" onClick={() => setConfirmControl(c.key)} aria-haspopup="dialog">{c.label}</button>
          ))}
        </div>
        {confirmControl && (
          <dialog open aria-labelledby="qc-title">
            <h3 id="qc-title">Confirm Quick Control</h3>
            <p>Run <strong>{confirmControl}</strong>? This is recorded in the audit log.</p>
            <div style={{ display: "flex", gap: ".5rem" }}>
              <button type="button" onClick={() => void runQuickControl(confirmControl)}>Yes, run it</button>
              <button type="button" className="secondary" onClick={() => setConfirmControl(null)}>Cancel</button>
            </div>
          </dialog>
        )}
      </section>

      <section aria-labelledby="newtask-h">
        <h2 id="newtask-h">Create task</h2>
        <form onSubmit={createTask}>
          <label htmlFor="task-title">Task title</label>
          <input id="task-title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required maxLength={200} />
          <button type="submit" style={{ marginTop: ".5rem" }}>Create task</button>
        </form>
      </section>

      <section aria-labelledby="board-h">
        <h2 id="board-h">Task board</h2>
        <p>Use the buttons on a card to change status. Cards are buttons — keyboard works.</p>
        <div style={{ display: "flex", gap: ".75rem", flexWrap: "wrap", marginBottom: ".75rem" }}>
          <div><label htmlFor="filter-status">Filter by status</label>
            <select id="filter-status" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
              <option value="ALL">All statuses</option>
              {TASK_COLUMNS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
            </select></div>
          <div style={{ flex: "1 1 200px" }}><label htmlFor="filter-text">Search title</label>
            <input id="filter-text" value={filterText} onChange={(e) => setFilterText(e.target.value)} /></div>
          <button type="button" className="secondary" onClick={() => { setFilterStatus("ALL"); setFilterText(""); }}>Clear filters</button>
        </div>
        {!loading && visibleTasks.length === 0 && <p>No tasks match. Clear filters or create a task.</p>}
        <div className="board">
          {TASK_COLUMNS.map((col) => (
            <div className="col" key={col.status} aria-label={`${col.label} (${byStatus(col.status).length})`}>
              <h3>{col.label} ({byStatus(col.status).length})</h3>
              {byStatus(col.status).map((t) => (
                <article className="task" key={t.id}>
                  <button type="button" className="secondary" onClick={() => setSelected(t)} aria-label={`Open details for ${t.title}`}>{t.title}</button>
                  {t.priority && <div>{t.priority}</div>}
                  <label htmlFor={`mv-${t.id}`}>Move to</label>
                  <select id={`mv-${t.id}`} defaultValue={t.status} onChange={(e) => void moveTask(t, e.target.value)} aria-label={`Move ${t.title}`}>
                    {TASK_COLUMNS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
                  </select>
                </article>
              ))}
            </div>
          ))}
        </div>
        {selected && (
          <div className="card" role="region" aria-label="Task details">
            <h3>{selected.title}</h3><p>Status: {selected.status}</p>
            <button type="button" className="secondary" onClick={() => setSelected(null)}>Close details</button>
          </div>
        )}
      </section>

      <section aria-labelledby="team-h">
        <h2 id="team-h">AI employees by department</h2>
        {employees.length === 0 ? <p>No employees loaded. Log in as CEO/Department Head, or check the API.</p> :
          [...deptGroups.entries()].map(([dept, list]) => (
            <div key={dept}><h3>{dept} ({list.length})</h3><ul>{list.map((e) => <li key={e.id}>{e.displayName} — {e.jobTitle} ({e.employeeCode})</li>)}</ul></div>
          ))}
      </section>
    </main>
  );
}
