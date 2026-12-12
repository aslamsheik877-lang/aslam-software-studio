#!/usr/bin/env python3
"""
ASLAM SOFTWARE STUDIO - free sales assistant.

leads.csv se naye lead padhta hai, Gemini (free) se 2-3 line ka offer
likhta hai, aur Telegram par bhej deta hai. Status "new" -> "quoted".

Koi paid tool nahi. Sirf Python ki built-in library.

  python3 scripts/sales_agent.py
  python3 scripts/sales_agent.py --limit 1
"""

from __future__ import annotations

import csv
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

CSV_PATH = Path(os.environ.get("LEADS_CSV", "leads.csv"))
API_URL = (
    "https://generativelanguage.googleapis.com/v1beta/models/"
    "gemini-3.5-flash-lite:generateContent"
)

# Gemini ko kaun hain ye batana zaroori hai, warna bakwas likhega.
ABOUT = """You are the sales writer for Aslam Software Studio, a small remote software team
based in Saudi Arabia (2 senior developers + a designer).
We build: online stores (WooCommerce, Shopify, Magento), web apps, small business websites,
payment/wallet integration, and fix slow or broken PHP/WordPress sites.
We work fast, we speak English, and we give a fixed price before starting."""

PROMPT = """A client posted this project:
Title: {title}
Link: {link}

Write a short proposal the client will actually read. Rules:
- English, 3 sentences, maximum 55 words total.
- First sentence: show you understood the exact problem in the title.
- Second sentence: how we solve it + one similar thing we did.
- Third sentence: one question or a clear next step (fixed price after a 5-minute chat).
- No greeting like "Dear Sir", no emojis, no bullet points, no placeholders like [name].
- Start directly with the first sentence."""


def call_gemini(api_key: str, title: str, link: str) -> str:
    payload = {
        "systemInstruction": {"parts": [{"text": ABOUT}]},
        "contents": [{"parts": [{"text": PROMPT.format(title=title, link=link)}]}],
        "generationConfig": {"temperature": 0.7, "maxOutputTokens": 300},
    }
    request = urllib.request.Request(
        API_URL,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        data = json.loads(response.read())
    parts = data["candidates"][0]["content"]["parts"]
    return " ".join(part.get("text", "") for part in parts).strip()


def read_rows() -> list[dict]:
    if not CSV_PATH.exists():
        return []
    with CSV_PATH.open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def write_rows(rows: list[dict], fieldnames: list[str]) -> None:
    with CSV_PATH.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def send_telegram(text: str) -> None:
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        print("Telegram skipped: no token/chat id.", file=sys.stderr)
        return
    data = urllib.parse.urlencode({
        "chat_id": chat_id,
        "text": text[:3900],
        "disable_web_page_preview": "false",
    }).encode()
    request = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendMessage", data=data
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            response.read()
    except Exception as error:  # noqa: BLE001
        print(f"telegram failed: {error}", file=sys.stderr)


def main() -> int:
    limit = 2
    if "--limit" in sys.argv:
        try:
            limit = int(sys.argv[sys.argv.index("--limit") + 1])
        except (IndexError, ValueError):
            pass

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("GEMINI_API_KEY nahi mili. Sales assistant band.", file=sys.stderr)
        return 0

    rows = read_rows()
    if not rows:
        print("leads.csv khaali hai.")
        return 0

    fieldnames = list(rows[0].keys())
    pending = [row for row in rows if (row.get("status") or "").strip() == "new"]
    pending.sort(key=lambda row: int(row.get("score") or 0), reverse=True)
    pending = pending[:limit]

    if not pending:
        print("Naya lead nahi. Sales assistant ne kuch nahi likha.")
        return 0

    written = 0
    for row in pending:
        title = (row.get("title") or "").strip()
        link = (row.get("url") or "").strip()
        try:
            pitch = call_gemini(api_key, title, link)
        except Exception as error:  # noqa: BLE001
            print(f"gemini failed: {error}", file=sys.stderr)
            continue
        if not pitch:
            continue
        row["status"] = "quoted"
        written += 1
        send_telegram("\n".join([
            "Naya offer taiyar hai",
            "",
            f"Project: {title}",
            "",
            "Bhejne ke liye text:",
            pitch,
            "",
            f"Link: {link}",
        ]))
        print(f"Offer likha: {title}")

    if written:
        write_rows(rows, fieldnames)
    print(f"{written} offer Telegram par bheja.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
