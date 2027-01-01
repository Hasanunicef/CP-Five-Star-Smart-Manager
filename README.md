# CP Five Star Smart Manager

[![CI](https://github.com/Hasanunicef/CP-Five-Star-Smart-Manager/actions/workflows/ci.yml/badge.svg)](https://github.com/Hasanunicef/CP-Five-Star-Smart-Manager/actions/workflows/ci.yml)
[![Deploy to GitHub Pages](https://github.com/Hasanunicef/CP-Five-Star-Smart-Manager/actions/workflows/pages.yml/badge.svg)](https://github.com/Hasanunicef/CP-Five-Star-Smart-Manager/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-B85C0A.svg)](LICENSE)

A fast, offline-first shop management app for a food and drinks outlet (**Beach Café franchise, Kolatoli, Cox's Bazar**).
It replaces Kobo forms and a Power BI dashboard with one installable PWA: data entry, stock, costs, profit, owner settlement, and staff entry.

Developed by **Md. Hasan Miah**.

> Source code is organized into clean ES modules under `src/` and compiled with zero runtime dependencies into the standalone single-file `index.html`.

## Features

| Area | Features |
|---|---|
| POS | Mobile-first **Point of Sale** with tap-to-add grid, live stock badges, `+1 Pack`, discount, Cash/bKash/BRAC QR/Card/Foodpanda/Foodi/Due payments, change calculator, printable/WhatsApp receipts, Today's Orders (void), and **1-click Close POS → Daily Sales** (zero double-counting) |
| Sales | Daily sales per outlet (Beach Cafe 1 to 10), CP products and drinks, daily costs, cash check (`0` cash supported), dues, Foodpanda/Foodi/bKash/BRAC QR/POS amounts |
| Purchase | CP products (with `ppk` snapshots), bags/sauces/supplies, and drinks with live totals and auto-rate updates |
| Stock | Outlet-aware remaining stock for CP products and drinks, reorder alerts, total bought and sold, value at buy and sell rate, atomic stock counts with edit/delete |
| Dashboard | Sales trend, total cost, net profit after all costs and fees, best sellers, channel analysis, cost analysis, multi-outlet owner settlement (received vs due) |
| Outlook | Current/next-month estimate, growth %, cost reduction plan, and actionable insights |
| Records | Edit or delete entries, search and outlet/month filters, formula-safe CSV export, JSON backup & restore, capped edit history |
| Admin | **Super Admin Panel** with granular per-staff section access, multi-outlet access, role promotion, active outlets manager, offline sync queue inspector, plus offline WhatsApp staff keys |
| Cloud Sync | Optional free-tier **Supabase** backend with Email/Password auth, Owner vs Staff Postgres RLS, real-time multi-device sync, and one-click local-to-cloud migration |
| Experience | Installable PWA (offline cache + automatic **Offline Sync Queue**), Light/Dark/Auto theme toggle, owner draft auto-save, `Noto Sans Bengali` typography |

## Run It

### Option 1: Open directly (zero install)
1. Download `index.html` (or visit the GitHub Pages link once enabled).
2. Open it in Chrome or Edge on phone or desktop.
3. Press **Load sample menu**, then customize names and prices in **Setup**.

### Option 2: GitHub Codespaces
Open the repository → **Code → Codespaces → Create codespace on main**. The dev container runs `npm start` and previews the app on port `8080`. Full Bengali guide: [`docs/CODESPACES-bn.md`](docs/CODESPACES-bn.md).

### Option 3: Publish with GitHub Pages
1. Go to **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Every push to `main` verifies the build and deploys `index.html`, `manifest.json`, `sw.js`, and `icon.svg`.
3. Your app opens at `https://<username>.github.io/<repository>/`.

## Project Architecture

```text
src/
├── template.html      # HTML shell with build placeholders
├── styles/app.css     # Responsive design system (light/dark/auto themes)
├── data/
│   ├── constants.js   # Channels, expenses, outlets, defaults
│   └── seed.js        # Starter sample menu (zero real shop data)
├── lib/
│   ├── utils.js       # Pure formatting, escaping, CSV, Base64 & date helpers
│   ├── calc.js        # Pure calculation engine (sales, stock, cost, owner, outlook)
│   └── cloud.js       # Pure Supabase config validation & migration helpers
└── app.js             # State, storage, cloud sync, audit trail, staff sync, charts & views
supabase/
└── schema.sql         # Postgres tables, RLS policies, staff_catalog view & Realtime
scripts/
└── build.mjs          # Zero-dependency bundler -> index.html
tests/
├── utils.test.js      # Vitest unit tests for helpers
├── calc.test.js       # Vitest unit tests for business calculations
└── cloud.test.js      # Vitest unit tests for Supabase cloud helpers
```

## Developer Commands

Requires Node.js 20+:

```bash
npm install          # Install dev dependencies (ESLint + Vitest)
npm run build        # Assemble src/ into standalone index.html
npm run build:check  # Verify index.html matches src/
npm run lint         # Run ESLint across src/, scripts/, tests/
npm run test:run     # Run Vitest unit tests once
npm start            # Serve app locally on http://localhost:8080
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md), [`CHANGELOG.md`](CHANGELOG.md), and [`SECURITY.md`](SECURITY.md) for guidelines.

## Data Storage & Privacy

- All data stays in browser `localStorage` on the device that opens the app. Nothing is sent to a server.
- Use **Setup → Backup and restore** regularly to keep safe JSON backups (and restore on a new phone).
- **Never commit** real sales/purchase records, `.json` backups, `.csv` exports, staff keys, or staff HTML files.

## Documentation

- [`docs/GUIDE-bn.md`](docs/GUIDE-bn.md) — Bengali user guide
- [`docs/CODESPACES-bn.md`](docs/CODESPACES-bn.md) — Bengali Codespaces setup guide
- [`docs/SUPABASE-bn.md`](docs/SUPABASE-bn.md) — Bengali Supabase Cloud Sync & RLS setup guide

## License

MIT. See [`LICENSE`](LICENSE).
