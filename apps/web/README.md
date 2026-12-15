# Dashboard (apps/web)

Ek page ka studio dashboard. Bina build step ke chalta hai: `index.html`, `styles.css`, `app.js`.

## Roz kholne ka link

https://aslam-studio-control-room-4lqf76.freebuff.site

## Kya kaam karta hai

- **Overview** — counters, recent enquiries, pipeline, activity.
- **Enquiries** — list, status filter, status change, internal note, naya quotation.
- **Quotations** — list aur status change.
- **Team** — users list, role ke saath naya user, enable/disable.

## Data ka sach

Abhi **demo data** hai. Data tumhare browser ki `localStorage` me save hota hai. Server/API se connected nahi hai.
"Reset demo data" button sab wapas shuru ki halat me le aata hai.

Agla kadam: `apps/api` ke real endpoints (`/auth/login`, `/admin/customer-enquiries`, `/admin/users`) se jodna.

## Local par chalana

```bash
cd apps/web
python3 -m http.server 3000
# browser: http://localhost:3000
```

## Deploy

Manifest: `apps/web/site-manifest.json` (Worker `worker.js` + `dist/` assets).

```bash
mkdir -p apps/web/dist
cp apps/web/index.html apps/web/styles.css apps/web/app.js apps/web/dist/
```

Phir Sites me `site-manifest.json` se deploy karo.
