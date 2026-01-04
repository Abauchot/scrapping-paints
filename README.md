# Warhammer Paints Scraper 🎨

A small project that extracts all Citadel paint names and their type (Base, Layer, Shade, Contrast, Technical, Dry, Air, Spray, Texture) from warhammer.com and writes a JSON array containing objects with `name` and `paintType`.

## Files 📁
- `scrape-algolia.mjs` — Primary scraper that queries Warhammer's Algolia index and outputs a compact JSON file (fast and preferred).
- `scrape-warhammer-paints.mjs` — Playwright-based fallback that loads the site and extracts embedded JSON (useful if Algolia is blocked).
- `debug-unknown.mjs` — Small helper used during development to inspect items that couldn't be classified.
- `warhammer-paints.json` — Output file (JSON array of `{ name, paintType }`).
- `package.json` — dev dependencies (Playwright).

## Quick start ⚡️
1. Install dependencies:

```bash
npm install
# Only needed if you plan to run the Playwright scraper:
npx playwright install chromium
```

2. Run the Algolia scraper (recommended):

```bash
node scrape-algolia.mjs ./warhammer-paints.json
```

3. Inspect the output:

```json
[
  { "name": "White Scar", "paintType": "Spray" },
  { "name": "Hexwraith Flame", "paintType": "Contrast" }
]
```

## Playwright fallback
If Algolia requests are blocked or return 403, use the Playwright script:

```bash
node scrape-warhammer-paints.mjs
```

This script tries to handle cookie banners and the site’s pagination. It writes a similar JSON structure to `warhammer-paints.json`.

## Notes & troubleshooting 🛠️
- The Algolia API key used by the script was obtained from network traffic during development. These keys may change — if you see `403 Forbidden`, try the Playwright fallback or update the key.
- **Set environment variables:** copy `.env.example` to `.env` (optional) and fill in your `ALGOLIA_API_KEY` (and optionally `ALGOLIA_APP_ID` and `ALGOLIA_INDEX`), then export them in your shell (e.g. `export ALGOLIA_API_KEY=...`) or set them in your CI. This project no longer loads `.env` automatically.
- The scraper infers paint types from several fields (`paintType`, `productType`, `name`, `slug`) to minimize `Unknown` classifications.
- Be respectful of Warhammer's Terms of Use and robots rules. Do not run aggressive, high-frequency scraping against the site.

## If you want the repo cleaned up
If you only want the minimal setup, keep `scrape-algolia.mjs`, `package.json`, and `warhammer-paints.json` and remove the other helper files.

## License
Use for personal or educational purposes. Respect the website's Terms of Service when using this tool.
