"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/api";
type Ap = { id: string; toolName: string; status: string; createdAt: string; idempotencyKey: string };
export default function ApprovalsPage() {
  const [items, setItems] = useState<Ap[]>([]); const [loading, setLoading] = useState(true); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  async function load() { try { const d = await apiFetch("/mcp-approvals"); setItems((d.approvals as Ap[]) ?? []); setErr(""); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load approvals."); } finally { setLoading(false); } }
  useEffect(() => { void load(); }, []);
  async function decide(id: string, kind: "approve"|"reject") {
    try { await apiFetch(`/mcp-approvals/${id}/${kind}`, { method: "POST", body: "{}" }); setMsg(`Approval ${kind} recorded.`); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Decision failed."); }
  }
  return (<main id="main"><Link href="/">← Dashboard</Link><h1>MCP write approvals</h1>
    <p>Write tools stay off until you approve here. No approval means no write.</p>
    {msg && <p className="status-msg" role="status">{msg}</p>}{err && <p className="status-msg" role="alert">{err}</p>}
    {loading ? <p role="status">Loading approvals…</p> : items.length === 0 ? <p>No approval requests yet.</p> :
    <ul>{items.map((a) => <li key={a.id}>{a.createdAt} — {a.toolName} ({a.status}) — key {a.idempotencyKey.slice(0, 12)}…
      {a.status === "PENDING" && <span> <button type="button" onClick={() => void decide(a.id, "approve")}>Approve</button>{" "}<button type="button" className="secondary" onClick={() => void decide(a.id, "reject")}>Reject</button></span>}
    </li>)}</ul>}</main>);
}
