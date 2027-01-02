# Changelog

All notable changes to **CP Five Star Smart Manager** are documented in this file.
This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [2.4.0] - 2027-01-02

### Fixed
- **100% Exact Admin ↔ Staff Stock Parity**: added sanitized server-side Postgres RPC `public.get_staff_stock(p_outlet text)` (`supabase/schema.sql`) mirroring `buildEffectiveSales()` + `computeStock()` / `computeDrinksStock()` exactly (`openPcs + purchases - sales - open_pos + counts`). Eliminates the mismatch when manual sales reports, owner purchases, or `All outlets` stock counts exist — with zero buy price, selling price, or profit exposure.
- **Consistent Product & Drink Sequence Everywhere**: sorted `products`, `drinks`, and `supplies` deterministically by `id` across `sbLoadOwnerData()`, `sbLoadStaffCatalog()`, Admin `Stock`, `countView`, Staff `Stock`, and `POS` (matching `Setup`).
- **Staff Stock Negative Value Parity**: removed `Math.max(x, 0)` clamping in staff `vsStock()` so negative balances display identically to Admin (`Check count`).
- Bumped service worker cache to `cpfs-v7`.

## [2.3.0] - 2027-01-02

### Fixed
- **Staff Stock now subtracts ALL POS orders (`Open` + `Posted`)** after each item's latest physical count date (plus non-POS manual sales submissions), fixing the bug where closing POS into a Sales Report caused staff Stock to snap back to the previous night's count. Added outlet selector in staff Stock view and wired staff POS badges to `sbStaffStockMap()`.
- **Cancel / Void, Restore & Reopen for POS orders**:
  - Renamed `Void` to **`Cancel / Void`** and added **`Restore`** for accidentally voided orders.
  - Owners can now **`Reopen`** or **`Cancel / Void`** even already-`Posted` orders (automatically recalculating or deleting a POS-only Sales Report so wrong orders never pollute daily totals).
  - Deleting a Sales Report in `Records` now automatically reopens any linked POS orders (`settledSaleId = null`).
- **Auto-reset stale POS date & easier Day-End closing**:
  - When the POS cart is empty, opening POS on a new day resets the date picker to **today** automatically, with a **`Today`** shortcut button if browsing another date.
  - Renamed staff button to **`Close & Send Report (N) →`** and kept it visible in both `New Order` and `Today's Orders`, with an `Unlinked (Reopen)` badge for orphaned orders and a `Sent (Pending)` badge for orders awaiting owner approval.
- Bumped service worker cache to `cpfs-v6`.

## [2.2.0] - 2027-01-01

### Fixed
- **Zero Admin Tab Flash / Dedicated Auth Gate**: when Supabase Cloud is configured, unauthenticated visitors no longer land in local Admin mode with all 9 tabs exposed. Tabs stay hidden while connecting/signed out, and users see a clean Sign In / Create Account screen (with an explicit optional offline-only button). Signing out or having an account deleted returns immediately to the Auth Gate.
- **Admin Block / Delete / Save Access Reliability**:
  - Replaced `armDelete` on user deletion with an explicit **Delete User confirmation modal** that verifies `res.deleted === true`, surfaces real DB/RPC errors inline, and reloads users from Supabase instead of optimistically hiding rows.
  - Chained `.select(PROFILE_COLS).maybeSingle()` on every `profiles.update()` (`Block`, `Approve`, `Save access`, `Promote`, `Demote`) so silent 0-row RLS mismatches throw a visible error instead of faking success.
  - Fixed `armDelete()` so async callback rejections are caught cleanly, re-enabling the button and showing a toast error (timeout extended to 5s).
  - Grouped Super Admin `Users` into **Super Admins**, **Active Staff**, and **Blocked / Waiting Approval** so blocking visibly moves a user out of Active Staff immediately.
- **POS → Day-End Report Consistency**:
  - `loadPosIntoStaffSales()` now always generates a fresh submission `eid`, starts cleanly from POS totals (no stale draft `cash`/`exp` merge corruption), and excludes POS orders already included in a pending submission.
  - Changing Date or Outlet after loading POS orders clears the loaded items and notifies the user so old items are never submitted under a new date/outlet.
  - Admin inbox approval checks duplicate `(date, outlet)` sales reports, fetches any missing POS rows from Supabase before settling `settledSaleId`, and reloads fresh Cloud data afterward.
  - Added a clear **Open POS orders** banner inside `Records → Sales reports` linking straight to `POS` so open vs closed reports are unmistakable.
- Bumped service worker cache to `cpfs-v5`.

## [2.1.0] - 2027-01-01

### Added
- **Live Realtime Staff Access Sync** (`sbSubscribeStaff` + `visibilitychange` auto-refresh + manual **Refresh** button): changes to a staff member's permissions, outlets, approval/block status, role promotion/demotion, or deletion now reflect **immediately** on their phone without re-login.
- **Permanent Delete User** in Super Admin Panel via hardened `public.admin_delete_user(uuid)` Supabase RPC (owner-only, prevents self-delete, cascades login/profile/unapproved submissions while preserving all business records in `shop_docs`).
- **POS → Day-End Report for Staff**: new `buildPosDayEndPrefill()` helper and **Send Day-End →** / **Load today's POS** flow lets staff pull open POS orders & payment splits into the Daily Sales form, add daily costs, cash counted & transfers, and submit to Owner inbox. Approving the submission automatically marks matched POS orders as `Posted` (zero double-counting).
- Rich submission previews in Super Admin inbox (sales total, daily costs, cash diff, `POS ×N` badge, and open-POS conflict warning).
- Live staff **Home** summary (today's POS orders, open POS count, reports sent today) and shelf-count-based **Stock** display in Supabase mode without exposing buy prices or profit.

### Fixed
- Separated `STAFF_SECTIONS` from `OWNER_ONLY_SECTIONS` in Super Admin Panel so owners are no longer shown misleading editable checkboxes for owner-only tabs (`Outlook`, `Records`, `Setup`, `Admin`).
- Fixed `lockedOutlet()` and `outletSel()` for multi-outlet staff so staff assigned to 2+ outlets can switch cleanly between their allowed outlets in `Sales` and `Buy`.
- Preserved `cash.counted === 0` in staff `vsSales` cash-difference preview.
- Skipped `logAudit()` on Supabase staff writes (`pos`/`counts`) to eliminate console 403 warnings (audit remains owner-only via RLS).
- Improved `390px` mobile bottom-nav tab spacing and overflow handling (`Outlook` / `Records`).

## [2.0.1] - 2027-01-01

### Changed
- **Postgres & RLS Optimization (`supabase/schema.sql` v2.1)** following Supabase Postgres Best Practices:
  - Wrapped RLS policy helper calls in `(select ...)` InitPlan subqueries so they evaluate once per statement instead of per row.
  - Consolidated multiple permissive policies on `public.shop_docs` into a single policy per action (`SELECT`, `INSERT`, `UPDATE`, `DELETE`).
  - Dropped redundant `idx_shop_docs_col` index (already covered by `PRIMARY KEY (col, id)`).
  - Added composite, partial, and covering indexes tailored to app queries (`idx_shop_docs_col_outlet`, `idx_shop_docs_open_pos`, `idx_shop_docs_sales_date`, `idx_shop_docs_audit_updated`, `idx_staff_sub_created_at`, `idx_staff_sub_pending`, `idx_staff_sub_user_created`, `idx_profiles_created_at`).
  - Converted FK indexes on nullable columns (`updated_by`, `reviewed_by`) into compact partial indexes.
  - Hardened `set search_path = ''` across all `SECURITY DEFINER` helper and trigger functions.
- Replaced `select('*')` with explicit column lists in `src/app.js` and capped the `audit` query to `MAX_AUDIT` (300) using the new partial index.

## [2.0.0] - 2027-01-01

### Added
- **Super Admin Panel (`Admin` tab)** with granular per-staff **Section Access** (`Home`, `POS`, `Sales`, `Buy`, `Stock`, `Outlook`, `Records`, `Setup`, `Admin`), **Multi-Outlet Access**, role promotion/demotion, approve/block controls, Active Outlets manager, and System & Sync queue inspector.
- **Mobile-first POS System (`POS` tab)** with responsive tap-to-add CP Food & Drinks grid, live stock pills, `+1 Pack` shortcut, sticky desktop cart / mobile slide-up checkout sheet, discount & customer fields, Cash/bKash/BRAC QR/Card/Foodpanda/Foodi/Due payment methods, exact/quick cash change calculator, printable/WhatsApp thermal receipt modal, and Today's Orders (with void).
- **Unified POS ↔ Daily Sales Integration** with zero double-counting: open POS orders reflect live in Home, Stock, and Outlook, and 1-click **Close POS → Daily Sales** converts them cleanly (with Replace / Merge conflict dialog if a manual report already exists).
- **Offline-first Sync Queue**: POS orders, sales, purchases, and stock counts save locally when offline and auto-sync to Supabase Cloud when connectivity returns (with live header status pill and manual **Sync now** button).
- Hardened Supabase schema (`supabase/schema.sql` v2.0) adding `profiles.permissions`, `profiles.outlets`, `'pos'` collection support, and Postgres RLS helpers `private.has_perm()` / `private.can_access_outlet()`.
- Pure POS/permissions/queue module (`src/lib/pos.js`) with Vitest unit tests (`tests/pos.test.js`).

### Changed
- Bumped service worker cache to `cpfs-v3` and updated single-file build pipeline (`scripts/build.mjs`).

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
