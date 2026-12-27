# CP Five Star Smart Manager

A single-file shop management app for a food and drinks outlet (Beach Café franchise, Kolatoli, Cox's Bazar).
It replaces Kobo forms and a Power BI dashboard with one page: data entry, stock, costs, profit and a dashboard.

Developed by **Md. Hasan Miah**. Built with Claude (Anthropic).

> The app is one file, `index.html`. No server, no build step, no install.

## What it does

| Area | Features |
|---|---|
| Sales | Daily sales per outlet (Beach Cafe 1 to 10), CP products and drinks, daily costs, cash check, dues, Foodpanda/Foodi/bKash/BRAC QR/POS amounts |
| Purchase | CP products, bags/sauces/supplies and drinks, with rate and quantity. Totals are calculated as you type |
| Stock | Remaining stock for CP products and drinks, total bought and sold, value at buy and sell rate, stock count with edit and delete |
| Dashboard | Sales trend, total cost, net profit after all costs and fees, best sellers, channel analysis, cost analysis, owner money (received vs due) |
| Outlook | Next-month estimate and cost-reduction ideas |
| Records | Edit or delete entries, search and outlet/month filters, CSV export (Excel formula-safe), JSON backup & restore, edit history (auto-capped) |
| Staff | A separate entry file for staff: no profit shown, no editing, cryptographic keys you can block, duplicate-safe WhatsApp import |
| Experience | Installable PWA (offline cache), Light/Dark/Auto theme toggle, owner draft auto-save, `Noto Sans Bengali` typography |

## Run it

1. Download `index.html`.
2. Open it in Chrome or Edge (phone or computer).
3. Press **Load sample menu**, then change names and prices in **Setup**.

### Develop in GitHub Codespaces

Open the repository > **Code > Codespaces > Create codespace on main**. The dev container runs `npm start` and previews the app on port 8080. Full steps in Bengali: `docs/CODESPACES-bn.md`.

### Publish with GitHub Pages

1. Push these files to `main` (the `.github/workflows/pages.yml` workflow deploys `index.html`).
2. Go to **Settings > Pages** and set **Source** to **GitHub Actions**.
3. Your app opens at `https://<username>.github.io/<repository>/`.

## Where the data is stored

Data stays in the browser's local storage on the device that opens the app. Nothing is sent to a server.
Because of this:

- Each device and each browser has its own copy of the data.
- Clearing browser data deletes it. Use **Setup > Backup** often and keep the JSON file safe.
- Use one main device for the owner.

## Staff entry (works offline, no accounts)

1. Owner: **Staff** tab > create a key for each staff member > **Download staff file**.
2. Send `CP-Five-Star-Staff-Entry.html` to staff on WhatsApp. It holds only the menu and prices, no sales or profit.
3. Staff open it, register with their key, fill sales and purchases, and send each entry as a WhatsApp message.
4. Owner: paste the messages (or a WhatsApp chat export `.txt`) into **Entries sent by WhatsApp**.
5. Send staff the daily update message so their stock and "Added" marks refresh.
6. Block a key to stop a lost phone. **Stop old files** cancels every earlier file.

## Privacy checklist before you publish

- This repository contains **no real sales or purchase data**. Keep it that way. Never commit a backup `.json` or an export `.csv`.
- Check Setup prices and names before sharing. The sample menu is only an example.
- Do not post staff keys or staff files.

## Limits

- Staff stock is only as fresh as the last update message.
- Staff entries need a person to paste them. There is no automatic sync in this version.
- iPhone may not open a downloaded HTML file easily. Android is smoother.
- The app was built to be hosted on claude.ai too, where shared online mode and automatic staff sync exist. Those need a claude.ai account and are not available on GitHub Pages.

## Files

- `index.html`: the whole app
- `manifest.json`, `sw.js`, `icon.svg`: PWA & offline support
- `package.json`, `.devcontainer/`: Codespaces preview (`npm start`)
- `.github/workflows/pages.yml`: GitHub Pages deployment
- `docs/CODESPACES-bn.md`: Bengali Codespaces guide
- `docs/GUIDE-bn.md`: Bengali user guide
- `LICENSE`: MIT

## License

MIT. See `LICENSE`.
