# Security & Privacy Policy

## Data Privacy Principles

CP Five Star Smart Manager is designed to run **offline-first in the browser** (`localStorage`). No sales, purchase, or financial data is transmitted to any external server when hosted on GitHub Pages.

- **Never commit shop data** (`.json` backups, `.csv`/`.xlsx` exports, `CPFS-*` messages, or generated `CP-Five-Star-Staff-Entry.html` files) to this repository.
- **Public GitHub Pages** exposes only the app source code and the sample menu in `src/data/seed.js`.
- **Staff access keys** are shared out-of-band (e.g., private message) and can be blocked immediately from **Staff → Block**. Use **Stop old files** to invalidate older staff HTML files.

## Reporting a Vulnerability

If you discover a security or privacy issue:

1. **Do not** open a public issue containing sensitive details or real shop data.
2. Report it privately through GitHub's **Security → Report a vulnerability** feature (if enabled) or contact the repository maintainer directly.
3. Please include clear reproduction steps and the affected file or feature.

We will acknowledge reports as soon as possible and prioritize fixes that protect data integrity and privacy.

## Known Limitations

- `CPFS-ENTRY:` WhatsApp codes are Base64-encoded for portability, not cryptographically signed. Always verify unexpected staff totals before approving or keeping them.
- Data stored in `localStorage` is readable by anyone with unlocked physical access to the device or browser profile. Use device screen locks and keep JSON backups in a secure location.
