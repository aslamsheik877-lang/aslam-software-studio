"use client";

import { useEffect, useRef } from "react";

/**
 * Cloudflare Turnstile widget (free, unlimited).
 *
 * Put this inside the public enquiry form, render it with the free site key,
 * and send the returned token to the API as `turnstileToken`. The API verifies
 * the token with TURNSTILE_SECRET_KEY before it creates the enquiry.
 *
 * When NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set the widget renders nothing,
 * so local development works without Cloudflare.
 */

interface TurnstileOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  theme?: "auto" | "light" | "dark";
}

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: TurnstileOptions) => string;
      remove: (widgetId: string) => void;
    };
  }
}

const SCRIPT_ID = "cf-turnstile-script";
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function loadScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  if (existing) {
    return new Promise((resolve) => existing.addEventListener("load", () => resolve(), { once: true }));
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("Turnstile script failed to load.")), { once: true });
    document.head.appendChild(script);
  });
}

export default function Turnstile({
  siteKey,
  onToken,
  action
}: {
  siteKey: string | undefined;
  onToken: (token: string) => void;
  action?: string | undefined;
}) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!siteKey || !container.current) return;
    let widgetId: string | null = null;
    let cancelled = false;

    loadScript()
      .then(() => {
        if (cancelled || !container.current || !window.turnstile) return;
        widgetId = window.turnstile.render(container.current, {
          sitekey: siteKey,
          callback: onToken,
          "expired-callback": () => onToken(""),
          "error-callback": () => onToken(""),
          theme: "auto",
          ...(action ? { action } : {})
        } as TurnstileOptions);
      })
      .catch(() => onToken(""));

    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, onToken, action]);

  if (!siteKey) return null;
  return <div ref={container} data-testid="turnstile-widget" />;
}
