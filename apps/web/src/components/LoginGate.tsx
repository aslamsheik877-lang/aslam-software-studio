"use client";
import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
export default function LoginGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<"checking"|"in"|"out">("checking");
  const [email, setEmail] = useState(""); const [pw, setPw] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { apiFetch("/auth/me").then(() => setState("in")).catch(() => setState("out")); }, []);
  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    try { await apiFetch("/auth/login", { method: "POST", body: JSON.stringify({ email: email.trim(), password: pw }) }); setState("in"); }
    catch (x) { setErr(x instanceof Error ? x.message : "Login failed."); }
    finally { setBusy(false); }
  }
  if (state === "checking") return <main id="main"><p>Checking login…</p></main>;
  if (state === "in") return <>{children}</>;
  return (<main id="main"><h1>ASLAM SOFTWARE STUDIO</h1><p>Sign in to open the company dashboard. This uses the existing login.</p>
    {err && <p className="status-msg" role="alert">{err}</p>}
    <form onSubmit={login}>
      <label htmlFor="login-email">Email</label>
      <input id="login-email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      <label htmlFor="login-pw">Password</label>
      <input id="login-pw" type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
      <button type="submit" disabled={busy || !email || !pw} style={{ marginTop: ".75rem" }}>{busy ? "Signing in…" : "Sign in"}</button>
      <p>Buttons stay disabled until both fields are filled. Reason is shown by this text.</p>
      <p><a href="/enquiry">Send a project enquiry</a></p>
    </form></main>);
}
