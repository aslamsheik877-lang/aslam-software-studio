#!/usr/bin/env python3
"""
ASLAM SOFTWARE STUDIO - free lead finder.

Free source se naye project padhta hai, title se filter karta hai,
leads.csv mein jodta hai, aur Telegram par report bhejta hai.
Koi paid tool nahi. Sirf Python ki built-in library.

  python3 scripts/leads.py
  python3 scripts/leads.py --limit 10
"""

from __future__ import annotations

import csv
import html
import os
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

CSV_PATH = Path(os.environ.get("LEADS_CSV", "leads.csv"))
CSV_HEADER = [
    "date", "source", "title", "company", "url",
    "email", "score", "status", "notes",
]

# Kam ke keywords. Title mein ek bhi mile to lead aage jata hai.
KEYWORDS = [
    "ecommerce", "e-commerce", "online store", "webshop", "shopify",
    "woocommerce", "magento", "store website", "storefront", "checkout",
    "payment gateway", "shopping cart", "marketplace", "booking system",
    "point of sale", "pos system", "inventory system", "erp", "crm",
    "admin dashboard", "web app", "website", "wordpress", "next.js",
    "nextjs", "laravel", "django", "mobile app", "php", "developer",
]

# Title mein isme se ek shabd zaroori hai. Warna catering jaisa kaam aa jata hai.
TECH_TERMS = [
    "website", "web", "app", "developer", "develop", "programmer", "coding",
    "code", "software", "api", "frontend", "backend", "wordpress", "shopify",
    "woocommerce", "magento", "laravel", "django", "react", "next.js",
    "nextjs", "node", "php", "python", "html", "css", "ecommerce",
    "e-commerce", "checkout", "database", "plugin", "html5", "java",
]

STRONG_CATEGORIES = (
    "web-development", "ecommerce", "mobile-apps", "wordpress",
    "website-build", "software-development", "web-design", "shopify",
)

SKIP_WORDS = [
    "unpaid", "no pay", "equity only", "for free", "intern", "internship",
    "student project", "academic", "thesis", "course assignment",
]

JOB_MARKERS = [
    "full-time", "full time", "per year", "per annum", "annual salary",
    "benefits", "we are hiring", "join our team", "salary range", "401(k)",
]

PREFERRED_REGIONS = [
    "saudi", "riyadh", "jeddah", "dammam", "ksa", "uae", "dubai", "qatar",
    "kuwait", "bahrain", "oman", "india", "pakistan", "bangladesh",
]

UA = "Mozilla/5.0 (compatible; AslamLeadFinder/1.0)"


def fetch(url: str, timeout: int = 25) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def clean(text: str) -> str:
    text = re.sub(r"<[^>]+>", " ", text or "")
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def has_word(text: str, word: str) -> bool:
    """Poora shabd dhoondo, adhoora nahi. 'app' shabd 'happy' mein na aaye."""
    return re.search(rf"(?<![a-z0-9]){re.escape(word)}(?![a-z0-9])", text) is not None


def from_freelancer() -> list[dict]:
    """Freelancer.com ka public RSS. Yahan asli customer project post karte hain."""
    leads: list[dict] = []
    try:
        root = ET.fromstring(fetch("https://www.freelancer.com/rss.xml"))
    except Exception as error:  # noqa: BLE001
        print(f"freelancer failed: {error}", file=sys.stderr)
        return leads

    for item in root.iter("item"):
        title = clean(item.findtext("title", ""))
        link = (item.findtext("link", "") or "").strip()
        body = clean(item.findtext("description", ""))
        if not title or not link:
            continue
        leads.append({
            "source": "freelancer",
            "title": title,
            "company": "",
            "url": link,
            "body": body,
        })
    return leads


def score_lead(lead: dict) -> tuple[int, str]:
    """0 = bekaar. 1-5 = jitna zyada utna achha."""
    title = lead["title"].lower()
    body = lead["body"].lower()
    url = lead["url"].lower()

    if any(word in title for word in SKIP_WORDS):
        return 0, "skipped: unpaid/intern"
    if any(word in title for word in JOB_MARKERS):
        return 0, "skipped: job post"

    # Faisla title se hota hai. Freelancer ka description boilerplate hota hai.
    if not any(has_word(title, word) for word in TECH_TERMS):
        return 0, "skipped: not a software job"

    hits = [word for word in KEYWORDS if word in title]
    if not hits:
        return 0, "no match"

    score = 1
    if any(f"/projects/{category}" in url for category in STRONG_CATEGORIES):
        score += 2
    if any(word in title for word in ("ecommerce", "e-commerce", "online store",
                                      "shopify", "woocommerce", "magento", "store website")):
        score += 1
    if any(region in body for region in PREFERRED_REGIONS):
        score += 1
    if re.search(r"(?:\$|usd|sar|aed|rs\.?)\s?\d", body):
        score += 1

    return min(5, score), ",".join(hits[:4])


def load_seen_urls() -> set[str]:
    if not CSV_PATH.exists():
        return set()
    with CSV_PATH.open(newline="", encoding="utf-8") as handle:
        return {row.get("url", "") for row in csv.DictReader(handle)}


def append_rows(rows: list[dict]) -> None:
    new_file = not CSV_PATH.exists()
    with CSV_PATH.open("a", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=CSV_HEADER)
        if new_file:
            writer.writeheader()
        for row in rows:
            writer.writerow(row)


def send_telegram(lines: list[str], total: int) -> None:
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        print("Telegram skipped: no token/chat id.", file=sys.stderr)
        return

    body = "\n".join([
        f"Aaj ke {total} naye lead",
        "",
        *lines,
        "",
        "Mail bhejne ke liye leads.csv kholo.",
    ])[:4000]

    data = urllib.parse.urlencode({
        "chat_id": chat_id,
        "text": body,
        "disable_web_page_preview": "true",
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
    limit = 8
    if "--limit" in sys.argv:
        try:
            limit = int(sys.argv[sys.argv.index("--limit") + 1])
        except (IndexError, ValueError):
            pass

    all_leads = from_freelancer()

    seen = load_seen_urls()
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    fresh: list[dict] = []
    for lead in all_leads:
        url = lead.get("url", "").strip()
        if not url or url in seen:
            continue
        score, reason = score_lead(lead)
        if score <= 0:
            continue
        seen.add(url)
        fresh.append({
            "date": today,
            "source": lead["source"],
            "title": lead["title"][:160],
            "company": lead["company"][:80],
            "url": url,
            "email": "",
            "score": score,
            "status": "new",
            "notes": reason,
        })

    fresh.sort(key=lambda row: (-row["score"], row["source"]))
    fresh = fresh[:50]

    if not fresh:
        print("Koi naya lead nahi mila.")
        send_telegram(["Aaj koi naya lead nahi mila."], 0)
        return 0

    append_rows(fresh)

    lines = [
        f"[{row['score']}] {row['title'][:70]} ({row['source']})"
        for row in fresh[:limit]
    ]
    send_telegram(lines, len(fresh))
    print(f"{len(fresh)} naya lead leads.csv mein joda.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
