"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "../../lib/api";
type Ev = { id: string; action: string; entityType: string; entityId: string; createdAt: string };
type Call = { id: string; toolName: string; status: string; effect: string; createdAt: string; errorCode: string | null };
export default function AuditPage() {
  const [events, setEvents] = useState<Ev[]>([]); const [calls, setCalls] = useState<Call[]>([]);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState("");
  useEffect(() => { (async () => {
    try { const d = await apiFetch("/audit?limit=50"); setEvents((d.events as Ev[]) ?? []); setCalls((d.mcpToolCalls as Call[]) ?? []); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load audit log."); }
    finally { setLoading(false); }
  })(); }, []);
  return (<main id="main"><Link href="/">← Dashboard</Link><h1>Audit log</h1>
    {loading && <p role="status">Loading audit log…</p>}
    {err && <p className="status-msg" role="alert">{err}</p>}
    {!loading && !err && events.length === 0 && <p>No audit events yet. Actions will appear here.</p>}
    <h2>MCP tool calls</h2>
    {!loading && calls.length === 0 ? <p>No MCP tool calls yet.</p> : <ul>{calls.map((c) => <li key={c.id}>{c.createdAt} — {c.toolName} ({c.effect}, {c.status}){c.errorCode ? ` — ${c.errorCode}` : ""}</li>)}</ul>}
    <h2>Events</h2>
    <ul>{events.map((e) => <li key={e.id}>{e.createdAt} — {e.action} ({e.entityType})</li>)}</ul></main>);
}
