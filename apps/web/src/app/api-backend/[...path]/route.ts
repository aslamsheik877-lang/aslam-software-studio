/**
 * Same-origin proxy to the API.
 *
 * The dashboard calls `/api-backend/...` on the web host. This handler forwards
 * the request to API_INTERNAL_BASE, so the session cookie (SameSite=Strict)
 * stays on one host. No CORS is needed and the cookie is never cross-site.
 *
 * API_INTERNAL_BASE is read at request time, so it can change without a rebuild.
 */
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_API_INTERNAL_BASE = "http://127.0.0.1:4000";

const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "cache-control",
  "x-request-id",
  "x-content-type-options",
  "referrer-policy"
] as const;

function upstreamBase(): string {
  const value = process.env.API_INTERNAL_BASE?.trim() || DEFAULT_API_INTERNAL_BASE;
  return value.replace(/\/+$/, "");
}

async function proxy(request: NextRequest, path: string[]): Promise<Response> {
  const target = `${upstreamBase()}/${path.map((part) => encodeURIComponent(part)).join("/")}${request.nextUrl.search}`;
  const headers = new Headers();
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("cookie", cookie);
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.text();

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(30_000)
    });
  } catch {
    return Response.json({ error: "API is not reachable." }, { status: 502 });
  }

  const responseHeaders = new Headers();
  for (const key of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(key);
    if (value) responseHeaders.set(key, value);
  }
  for (const value of upstream.headers.getSetCookie()) {
    responseHeaders.append("set-cookie", value);
  }
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

type RouteContext = { params: Promise<{ path: string[] }> };

async function handler(request: NextRequest, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  return proxy(request, path);
}

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const PUT = handler;
export const DELETE = handler;
