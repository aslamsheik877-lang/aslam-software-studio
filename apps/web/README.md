# Dashboard (apps/web)

Ek page ka studio dashboard. Bina build step ke chalta hai: `index.html`, `styles.css`, `app.js`, `config.js`.

## Roz kholne ka link

https://aslam-studio-control-room-4lqf76.freebuff.site

## Kya kaam karta hai

- **Login** — email + password se API par login. Session cookie (`HttpOnly`) se chalta hai. Logout button sidebar me hai.
- **Overview** — counters, recent enquiries, pipeline, activity (server audit log se).
- **Enquiries** — API se list, status change, internal note, naya quotation.
- **Quotations** — API se list; status sirf allowed next step par badalta hai (APPROVED ke liye CEO permission chahiye).
- **Team** — API se users list, naya user (name, email, password 12+, role), enable/disable.
- Buttons aur tabs sirf wahi dikhte hain jinki permission user ke paas hai.

## API se connection

- `config.js` me `window.ASLAM_API_BASE` set karo.
  - Same domain (dashboard + API ek hi host par): khaali `""` chhodo.
  - Alag domain: API ka origin likho, jaise `https://api.example.com`.
- Alag domain par API ke env me `WEB_ORIGIN` (dashboard ka origin) set karo. Isse CORS aur `SameSite=None; Secure` cookie on ho jati hai.
- Ab data localStorage me nahi, server (PostgreSQL) me save hota hai.

## API routes jo dashboard use karta hai

- `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- `GET /admin/customer-enquiries`, `POST /admin/customer-enquiries`, `PATCH /admin/customer-enquiries/:id/status`, `POST /admin/customer-enquiries/:id/messages`
- `GET /admin/quotations`, `POST /admin/customer-enquiries/:id/quotations`, `PATCH /admin/quotations/:id/status`
- `GET /admin/users`, `POST /admin/users`, `PATCH /admin/users/:id/status`
- `GET /admin/activity`

## Local par chalana

```bash
cd apps/web
python3 -m http.server 8080
# browser: http://localhost:8080
```

API alag port par ho to `config.js` me `http://localhost:3000` daalo (aur API me `WEB_ORIGIN=http://localhost:8080`).

## Deploy

Manifest: `apps/web/site-manifest.json` (Worker `worker.js` + `dist/` assets).

```bash
mkdir -p apps/web/dist
cp apps/web/index.html apps/web/styles.css apps/web/app.js apps/web/config.js apps/web/dist/
```

Phir Sites me `site-manifest.json` se deploy karo.
