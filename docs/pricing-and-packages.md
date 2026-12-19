# Pricing, packages and free-demo protection

Prepared: 19 December 2026. Currency: SAR (US$1 ≈ SAR 3.75).

## 1. What the market charges (Riyadh / global)

| Scope | Market evidence | Source |
|---|---|---|
| Basic business site (5–10 pages) | SAR 999–1,999 (low-cost provider); SAR 3,000–8,000 (site or simple booking flow); SAR 5,590–11,190 (bilingual packages) | [Neolom](https://neolom.com/en/pricing/), [DAF Web](https://sa.dafweb.net/en/pricing), [CODEVAY](https://codevay.com/en/pages/saudi-web-design) |
| Site + WhatsApp ordering / booking | SAR 3,000–8,000 (simple orders/bookings); up to SAR 10,990 for bilingual + AI WhatsApp + booking | [DAF Web](https://sa.dafweb.net/en/pricing), [CODEVAY](https://codevay.com/en/pages/pricing) |
| Owner login + dashboard + database | SAR 8,000–20,000 (single-owner booking/store dashboard); SAR 20,000+ (multi-branch, roles, reports) | [DAF Web](https://sa.dafweb.net/en/pricing) |
| Freelance developers | Upwork web developers US$15–50/hour (median US$30); Fiverr entry sites from ~US$100–195 | [Upwork](https://www.upwork.com/hire/web-developers/cost/), [Fiverr](https://www.fiverr.com/categories/programming-tech/website-development) |

## 2. What the studio pays (cost side)

| Item | Cost | Note / source |
|---|---|---|
| .com domain | US$11.90–19.99/year ≈ **SAR 45–75/year** | [Vercel Domains](https://vercel.com/domains/pricing), [Hostinger](https://www.hostinger.com/tld/com-domain) |
| App hosting | Railway Hobby **US$5/month** (≈ SAR 19/month); Vercel Hobby free; Vercel Pro US$20/month | [Railway](https://railway.com/pricing), [Vercel](https://vercel.com/pricing) |
| Shared hosting (client sites) | Hostinger Premium US$2.99/month intro, US$10.99/month renewal (≈ SAR 11–41/month) | [Hostinger](https://www.hostinger.com/shared-hosting) |
| Managed Postgres | Supabase / Neon free tiers (500 MB / 1 GB); paid ≈ US$15–25/month (≈ SAR 56–94/month) | [Supabase](https://supabase.com/pricing), [Neon](https://neon.tech/pricing) |
| WhatsApp Cloud API | Saudi rate (from Oct 2025): utility **US$0.0107 ≈ SAR 0.04**/msg; marketing **US$0.0455 ≈ SAR 0.17**/msg; user-initiated messages free | [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing) |
| Transactional email | Resend free: 3,000 emails/month (100/day); Pro US$20/month | [Resend](https://resend.com/pricing) |
| AI text / image | Gemini and Groq free tiers; image fallback Pollinations free | [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing), [Groq limits](https://console.groq.com/docs/rate-limits) |
| Payment gateway | Saudi: Tap publishes **mada 1%, capped at SAR 200**; card fees, setup and monthly fees are quote-only. Moyasar and HyperPay are also quote-only. Client needs CR / freelance licence + Saudi bank account. | [Tap mada fees](https://blog.tap.company/new-mada-fees-saudi), [Moyasar FAQ](https://moyasar.com/en/resources/faqs), [HyperPay FAQ](https://www.hyperpay.com/frequently-asked-questions) |

For a typical static site the real yearly cost is only a domain (~SAR 60) and free hosting. A site with dashboard + database costs roughly SAR 250–500/year in hosting/DB if kept on paid tiers.

## 3. Recommended launch prices (new studio, below market)

| Package | What the client gets | Market range | **Our launch price** |
|---|---|---|---|
| **Starter — Website** | 5–7 sections, mobile-first, WhatsApp button, contact form, Google Maps, gallery, basic SEO, 1 language | SAR 1,500–4,000 | **SAR 1,499** |
| **Business — Website + Ordering** | 8–12 sections, menu/catalogue + prices, cart/booking form that sends the order to the owner's WhatsApp, gallery, reviews, FAQ, 1 language | SAR 3,000–8,000 | **SAR 2,999** |
| **Premium — Website + Owner Dashboard** | Everything in Business + owner login dashboard (orders list, status update, Excel export, daily WhatsApp/email summary), database, Arabic + English | SAR 8,000–20,000 | **SAR 5,999** |

Prices exclude VAT (15% if applicable). Suggested payment terms: 50% advance, 50% before final handover.

### Add-ons (ask every client casually, then recommend what the business needs)

Ask: "Aapke business ke liye ye cheezein zaroori hoti hain — aapko chahiye ya nahi? Agar pata nahi to hum suggest karenge."

| Add-on | Price (SAR) |
|---|---|
| Owner dashboard (orders, status, Excel export) on Business package | +2,000 |
| Online payment gateway integration (Mada / Visa / Apple Pay) | +1,200 (gateway fees extra, client pays) |
| Extra language (Arabic or English) | +499 (included in Premium) |
| Extra page / section | +150 each |
| Daily WhatsApp / email order summary | +500 (included in Premium) |
| Multi-branch orders / reports | +1,500 |
| Staff logins with limited access | +750 |
| Domain + hosting setup (first year included) | +450 (client pays renewal after year 1) |
| Content / menu copywriting | +300 |
| Maintenance & support | SAR 149/month (updates, backup, small changes) |

### Online payment rule

Always ask before the final build (the checklist asks: Yes / No / Not sure).
- If **No**: orders go to WhatsApp; cash / pay on delivery.
- If **Yes**: add **+SAR 1,200 integration** to the quote and tell the client clearly:
  - gateway account is in the client's name (needs CR / freelance licence + Saudi bank account),
  - gateway fees are extra (e.g. Tap mada 1%, cap SAR 200; card fees from the gateway's written quote),
  - integration time starts after the merchant account is approved.

### Yearly running costs (client pays directly after year 1)

- Domain: ~SAR 60/year
- Hosting: SAR 0–450/year for a static site; ~SAR 240–900/year with dashboard + database
- WhatsApp template messages: ~SAR 0.04 (utility) to SAR 0.17 (marketing) per message; replies inside the 24-hour window are free
- Email: free up to 3,000 emails/month
- Payment gateway: per-transaction fee as per gateway contract

## 4. Free demo protection (implemented in code)

The studio gives a free demo, but only after the prospect shows real interest.

1. **Checklist first, demo second.** The daily hunt creates the lead, runs free research, then sends a `/checklist/<token>` link. No AI demo and no AI images are built yet.
2. **Checklist submission = real interest.** The client fills business details, picks features and recommended add-ons, answers the payment question and can upload logo/photos/menu. Only a submitted checklist starts the demo build (with the client's own photos used first, saving AI image credits).
3. **Owner approval stays.** The demo is never sent to the client automatically.
4. **One active lead at a time**, default 48-hour checklist wait (`CHECKLIST_WAIT_HOURS`). If the client does not fill the checklist in time, the next daily hunt continues; the lead stays visible as waiting in the admin panel.
5. **One checklist link and one submission per lead**; 8 submits per IP per 10 minutes; honeypot field.
6. **Upload caps**: 6 files, 1.5 MB each, 6 MB total; type checked by magic bytes (JPG/PNG/WebP/PDF); photos resized in the browser before upload.
7. **Demo link expires after 14 days**; source code and final product are delivered after payment.
8. **Existing AI budget**: daily AI cap with a reserve for paid deliveries, daily lead cap (default 20, auto hunt 1/day).

Market practice behind this: free previews are qualified before design, limited in scope, one per business/phone, and demos are archived after 14 days if the prospect does not proceed (e.g. [ABC Sites terms](https://abcsites.ai/terms), [Project Monet](https://www.projectmonet.space/free-website-demo), [Thomas Digital](https://thomasdigital.com/free-mockup)). Some agencies also take a small refundable/creditable deposit (e.g. [WebGlow](https://webglow.ca/mockup), US$99) — optional if abuse continues.
