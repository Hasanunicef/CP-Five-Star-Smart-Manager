# Contributing to CP Five Star Smart Manager

Thank you for helping improve CP Five Star Smart Manager!

## Project Architecture

The app is authored as clean modules under `src/` and compiled into a standalone single-file `index.html` with **zero runtime dependencies**:

```text
src/
├── template.html      # HTML shell with build placeholders
├── styles/app.css     # Responsive design system (light/dark themes)
├── data/
│   ├── constants.js   # Channels, expenses, outlets, defaults
│   └── seed.js        # Starter sample menu (NO real business data)
├── lib/
│   ├── utils.js       # Pure helpers (formatting, escaping, CSV, Base64, dates)
│   └── calc.js        # Pure calculation engine (sales, stock, cost, owner, outlook)
└── app.js             # State, storage, audit trail, staff sync, charts & views
scripts/
└── build.mjs          # Zero-dependency bundler -> index.html
tests/
├── utils.test.js      # Vitest unit tests for helpers
└── calc.test.js       # Vitest unit tests for business calculations
```

## Development Workflow

1. **Install dev dependencies** (Node.js 20+):
   ```bash
   npm install
   ```
2. **Edit source files under `src/`** — do **not** hand-edit generated `index.html`.
3. **Rebuild standalone `index.html`**:
   ```bash
   npm run build
   ```
4. **Verify formatting, lint, build consistency, and unit tests**:
   ```bash
   npm run lint
   npm run build:check
   npm run test:run
   ```
5. **Preview locally**:
   ```bash
   npm start
   ```
   Then open `http://localhost:8080`.

## Privacy Rules

- **Never** commit real sales reports, purchases, customer names, phone numbers, backup `.json` files, CSV exports, or staff keys.
- Use only the sample menu in `src/data/seed.js` or synthetic fixtures inside `tests/`.

## Pull Request Checklist

- Changes are made in `src/` and `index.html` is rebuilt via `npm run build`.
- New calculation logic includes Vitest unit tests in `tests/`.
- `npm run lint`, `npm run build:check`, and `npm run test:run` all pass.
- No real business or staff data is included in the diff.
