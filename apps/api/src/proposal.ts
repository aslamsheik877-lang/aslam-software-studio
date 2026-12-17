// apps/api/src/proposal.ts
// Generates a short freelance proposal + a WhatsApp/email outreach message.
// Uses the shared LLM fallback chain; falls back to a deterministic template
// if every provider fails, so the tool always returns something usable.

import { generateText } from "./llm.js";

export interface ProposalInput {
  title: string;
  description: string;
  skills?: string[];
  budget?: string | undefined;
  source?: string | undefined;
  customerName?: string | undefined;
}

export interface ProposalResult {
  proposal: string;
  whatsapp: string;
  provider: string;
}

export function buildFallbackProposal(input: ProposalInput): { proposal: string; whatsapp: string } {
  const title = input.title.trim().slice(0, 160);
  const skills = (input.skills || []).map((s) => s.trim()).filter(Boolean).slice(0, 6);
  const hello = input.customerName ? `Hi ${input.customerName},` : "Hi,";

  const proposal = [
    hello,
    "",
    `I read your project "${title}" carefully. I can build this for you — and I will show you a working live demo before you pay anything.`,
    "",
    "What you get:",
    "- A clean, fast, mobile-friendly build that matches your exact requirements",
    "- A free live demo link within hours so you can see and test it first",
    "- Small feedback rounds on the design until you approve",
    "- Final delivery after approval, with source files and a short handover",
    ...(skills.length ? ["", `Relevant skills: ${skills.join(", ")}.`] : []),
    "",
    "A few quick questions:",
    "1. Do you have any reference websites or designs you like?",
    "2. What is your target launch date?",
    "",
    "I can start today. Shall I send a demo concept first?",
    "",
    "Best regards,",
    "ASLAM Software Studio"
  ].join("\n");

  const whatsapp = `${hello} I saw your project "${title}". I can build it and show you a FREE live demo before you pay anything. Should I send a demo concept first? — ASLAM Software Studio`;

  return { proposal, whatsapp };
}

function parseJsonFromText(text: string): { proposal?: string | undefined; whatsapp?: string | undefined } | null {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    const proposal = typeof obj.proposal === "string" ? obj.proposal.trim() : undefined;
    const whatsapp = typeof obj.whatsapp === "string" ? obj.whatsapp.trim() : undefined;
    return { proposal, whatsapp };
  } catch {
    return null;
  }
}

export async function generateProposal(input: ProposalInput): Promise<ProposalResult> {
  const fallback = buildFallbackProposal(input);
  const skills = (input.skills || []).map((s) => s.trim()).filter(Boolean).slice(0, 12);
  const description = input.description.trim().slice(0, 6000);

  const systemPrompt = [
    "You write short, honest freelance proposals and WhatsApp outreach messages for ASLAM Software Studio.",
    "ASLAM Software Studio builds websites, online stores, booking systems, web apps and AI automation.",
    "Its edge: the customer gets a FREE working live demo before paying anything, can give feedback on the demo, and receives the final product after approval.",
    "Rules: simple English, short sentences. Never invent years of experience, client names, awards or fake results. Do not promise impossible things. Be warm and confident.",
    "Return ONLY valid JSON with exactly two string fields: {\"proposal\": \"...\", \"whatsapp\": \"...\"}.",
    "proposal: a Freelancer.com bid / email proposal, 110-170 words. Say you read the project, what you will build, the free live demo advantage, one line about relevant skills, and end with one smart question.",
    "whatsapp: a short cold outreach WhatsApp message, max 320 characters, friendly, mentions the free demo, one clear question."
  ].join(" ");

  const userPrompt = [
    `Source: ${input.source || "FREELANCER"}`,
    input.customerName ? `Customer name: ${input.customerName}` : "",
    `Project title: ${input.title}`,
    `Project description: ${description}`,
    skills.length ? `Skills / features: ${skills.join(", ")}` : "",
    input.budget ? `Budget mentioned: ${input.budget}` : ""
  ].filter(Boolean).join("\n");

  try {
    const result = await generateText({
      systemPrompt,
      userPrompt,
      maxOutputTokens: 900,
      temperature: 0.65,
      purpose: "proposal"
    });
    if (result && result.text) {
      const parsed = parseJsonFromText(result.text);
      if (parsed?.proposal && parsed.proposal.length >= 80) {
        return {
          proposal: parsed.proposal.slice(0, 4000),
          whatsapp: (parsed.whatsapp && parsed.whatsapp.length >= 20 ? parsed.whatsapp : fallback.whatsapp).slice(0, 600),
          provider: result.provider
        };
      }
    }
  } catch (error) {
    console.error("[proposal] llm failed, using template:", error instanceof Error ? error.message : error);
  }
  return { ...fallback, provider: "template" };
}
