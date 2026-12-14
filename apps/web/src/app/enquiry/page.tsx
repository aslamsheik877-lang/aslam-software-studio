"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import Turnstile from "../../components/Turnstile";
import { apiFetch } from "../../lib/api";

/**
 * Public enquiry form.
 *
 * The browser sends the Turnstile token to the API as `turnstileToken`.
 * The API verifies it (when TURNSTILE_SECRET_KEY is set) before it stores the
 * enquiry. The form posts through the same-origin API base, so no CORS rule is
 * needed on Render.
 */

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

const PROJECT_TYPES = [
  "Website",
  "Web application",
  "Mobile application",
  "AI automation",
  "Custom software",
  "Other"
] as const;

export default function EnquiryPage() {
  const [name, setName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [projectType, setProjectType] = useState<string>("Website");
  const [requirements, setRequirements] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [token, setToken] = useState("");
  const [widgetKey, setWidgetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reference, setReference] = useState("");

  const handleToken = useCallback((value: string) => setToken(value), []);

  const contactMissing = !contactEmail.trim() && !contactPhone.trim();
  const needsToken = Boolean(SITE_KEY);
  const cannotSubmit =
    busy ||
    !name.trim() ||
    contactMissing ||
    requirements.trim().length < 20 ||
    (needsToken && !token);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (cannotSubmit) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch("/public/customer-enquiries", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          contactEmail: contactEmail.trim() || null,
          contactPhone: contactPhone.trim() || null,
          companyName: companyName.trim() || null,
          projectType,
          requirements: requirements.trim(),
          requestedFeatures: [],
          website,
          turnstileToken: token
        })
      });
      const enquiry = result.enquiry as { id?: string } | undefined;
      setReference(enquiry?.id ?? "");
      setName("");
      setContactEmail("");
      setContactPhone("");
      setCompanyName("");
      setRequirements("");
      setToken("");
      setWidgetKey((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The enquiry could not be sent.");
      setToken("");
      setWidgetKey((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main">
      <p>
        <Link href="/">← Dashboard</Link>
      </p>
      <h1>Send a project enquiry</h1>
      <p>Tell us about the project. We reply by email or phone.</p>

      {reference && (
        <p className="status-msg" role="status">
          Thank you. Your enquiry was received. Reference: {reference}
        </p>
      )}
      {error && (
        <p className="status-msg" role="alert">
          {error}
        </p>
      )}

      <form onSubmit={submit}>
        <label htmlFor="enquiry-name">Your name</label>
        <input
          id="enquiry-name"
          name="name"
          autoComplete="name"
          required
          maxLength={120}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />

        <label htmlFor="enquiry-email">Email (optional if you give a phone number)</label>
        <input
          id="enquiry-email"
          name="contactEmail"
          type="email"
          autoComplete="email"
          maxLength={254}
          value={contactEmail}
          onChange={(event) => setContactEmail(event.target.value)}
        />

        <label htmlFor="enquiry-phone">Phone (optional if you give an email)</label>
        <input
          id="enquiry-phone"
          name="contactPhone"
          type="tel"
          autoComplete="tel"
          maxLength={40}
          value={contactPhone}
          onChange={(event) => setContactPhone(event.target.value)}
        />

        <label htmlFor="enquiry-company">Company (optional)</label>
        <input
          id="enquiry-company"
          name="companyName"
          autoComplete="organization"
          maxLength={160}
          value={companyName}
          onChange={(event) => setCompanyName(event.target.value)}
        />

        <label htmlFor="enquiry-type">Project type</label>
        <select
          id="enquiry-type"
          name="projectType"
          required
          value={projectType}
          onChange={(event) => setProjectType(event.target.value)}
        >
          {PROJECT_TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>

        <label htmlFor="enquiry-requirements">What do you need? (at least 20 characters)</label>
        <textarea
          id="enquiry-requirements"
          name="requirements"
          required
          minLength={20}
          maxLength={5000}
          rows={6}
          value={requirements}
          onChange={(event) => setRequirements(event.target.value)}
        />

        {/* Honeypot: people do not see it, most bots fill it. */}
        <div className="sr-only" aria-hidden="true">
          <label htmlFor="enquiry-website">Website</label>
          <input
            id="enquiry-website"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </div>

        <Turnstile key={widgetKey} siteKey={SITE_KEY} onToken={handleToken} action="enquiry" />

        <button type="submit" disabled={cannotSubmit} style={{ marginTop: ".75rem" }}>
          {busy ? "Sending…" : "Send enquiry"}
        </button>
        {contactMissing && <p>Give an email address or a phone number.</p>}
        {needsToken && !token && <p>Complete the spam check to send the form.</p>}
      </form>
    </main>
  );
}
