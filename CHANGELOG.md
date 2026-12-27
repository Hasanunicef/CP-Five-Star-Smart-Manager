# Changelog

All notable changes to **CP Five Star Smart Manager** are documented in this file.
This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.3.0] - 2026-12-27

### Added
- **Supabase Cloud Sync (optional)** with real Email/Password auth, dynamic `@supabase/supabase-js` v2 client, and automatic fallback to offline `localStorage`.
- Production Postgres schema & Row Level Security (`supabase/schema.sql`) with `profiles`, `shop_docs`, `staff_submissions`, sanitized `staff_catalog` view (hiding buy prices/profit from staff), and Realtime replication.
- Cloud Sync setup UI inside **Setup** (Project URL + public anon key validation, Sign in / Create account / Sign out, and one-click **Push local data to Cloud** migration).
- Cloud staff approval & real-time submissions inbox inside **Staff** tab when connected to Supabase.
- Pure Supabase helper module (`src/lib/cloud.js`) with Vitest unit tests (`tests/cloud.test.js`).
- Bengali Supabase setup guide (`docs/SUPABASE-bn.md`).

### Changed
- Upgraded GitHub Actions (`checkout@v7`, `setup-node@v7`, `configure-pages@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5`) and `eslint` to `^10.17.0`.

## [1.2.0] - 2026-12-27

### Added
- Modular source architecture under `src/` (`styles/`, `data/`, `lib/`, `app.js`, `template.html`).
- Zero-dependency deterministic build pipeline (`scripts/build.mjs`) producing standalone `index.html`.
- Automated Vitest unit test suite (`tests/utils.test.js`, `tests/calc.test.js`).
- ESLint flat config (`eslint.config.js`) and `.editorconfig`.
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running build consistency check, lint, and unit tests.
- GitHub Issue templates (bug report, feature request), PR template, and Dependabot configuration.
- Project documentation: `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`.

### Changed
- Updated `package.json` to ESM with `build`, `build:check`, `test`, `test:run`, and `lint` scripts.
- Updated GitHub Pages deployment workflow to verify the built app before deploying.
- Upgraded `README.md` with CI status badges, architecture overview, and developer workflow.

## [1.1.0] - 2026-12-27

### Added
- JSON Backup Restore with validation and preview confirmation in **Setup**.
- Automatic draft save/restore for owner Sales and Purchase forms.
- Storage quota warning and edit history auto-cap (max 300 entries) with **Trim to latest 50**.
- Add/Remove buttons for Products, Drinks, and Supplies in **Setup**, plus Drinks low-stock reorder levels (`minQty`).
- Search bar, outlet filter, and month filter in **Records**.
- Header theme toggle (`Auto` / `Dark` / `Light`).
- `Noto Sans Bengali` font loading for crisp Bengali typography.
- PWA support (`manifest.json`, `sw.js`, `icon.svg`) for offline use and home-screen install.

### Fixed
- Fixed `Chicken Sandwich` seed `ppk` (`33` → `1`) and added `safePpk()` guards.
- Preserved `cash.counted === 0` in sales calculations, form inputs, and exports.
- Snapshotted `ppk` on CP product purchase lines so pack-size changes do not rewrite historical stock.
- Made stock, stock counts, outlook, and CSV exports outlet-aware.
- Fixed `ownerModel()` opening cash (summed first report per outlet) and signed due reconciliation.
- Made stock count edits atomic (reuse IDs) and stored outlet per count record.
- Eliminated Setup ID collisions using `uid()` and restored original button labels on `armDelete()`.
- Used local timestamps in Edit History CSV exports and neutralized Excel formula injection.
- Hardened WhatsApp staff imports (type, date format, duplicate day/outlet checks), UTF-8 Base64 encoding, and cryptographic staff keys (`crypto.getRandomValues`).
- Added `/*__SEED_START__*/` markers for formatting-safe `buildStaffFile()`.

## [1.0.0] - 2026-12-27

### Added
- Initial public release of CP Five Star Smart Manager single-file app with sample menu.
- Sales, Purchase, Stock, Dashboard, Outlook, Records, Setup, and Staff WhatsApp workflow.
- Bengali user guide (`docs/GUIDE-bn.md`) and Codespaces guide (`docs/CODESPACES-bn.md`).
- Automated GitHub Pages workflow and MIT License.
