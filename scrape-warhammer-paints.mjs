import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const DEFAULT_URL = "https://www.warhammer.com/en-GB/paint";
const url = process.argv[2] || DEFAULT_URL;
const outPath = process.argv[3] || path.resolve(process.cwd(), "warhammer-paints.json");

// Citadel paint “types” we want to group by (best-effort inference)
const KNOWN_TYPES = [
  "Base",
  "Layer",
  "Shade",
  "Contrast",
  "Technical",
  "Dry",
  "Air",
  "Spray",
  "Texture",
];

function isObject(v) {
  return v && typeof v === "object" && !Array.isArray(v);
}

function walk(obj, fn) {
  const stack = [obj];
  const seen = new Set();
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || seen.has(cur)) continue;
    if (typeof cur === "object") seen.add(cur);

    fn(cur);

    if (Array.isArray(cur)) {
      for (const v of cur) stack.push(v);
    } else if (isObject(cur)) {
      for (const v of Object.values(cur)) stack.push(v);
    }
  }
}

function findNextDataJson(html) {
  const m = html.match(
    /<script[^>]*id="__NEXT_DATA__"[^>]*type="application\/json"[^>]*>(.*?)<\/script>/s
  );
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function pickString(obj, keys) {
  for (const k of keys) {
    if (typeof obj?.[k] === "string" && obj[k].trim()) return obj[k].trim();
  }
  return null;
}

function inferPaintType(item) {
  const direct =
    pickString(item, ["paintType", "paint_type", "type"]) ||
    pickString(item?.attributes || {}, ["paintType", "paint_type", "type"]);

  if (direct) {
    const match = KNOWN_TYPES.find((t) => direct.toLowerCase().includes(t.toLowerCase()));
    if (match) return match;
    return direct;
  }

  // Try tags / categories arrays
  const buckets = []
    .concat(item?.tags || [])
    .concat(item?.categories || [])
    .concat(item?.category || [])
    .filter(Boolean)
    .map((x) => (typeof x === "string" ? x : x?.name || x?.title || ""))
    .filter(Boolean);

  for (const b of buckets) {
    const match = KNOWN_TYPES.find((t) => b.toLowerCase().includes(t.toLowerCase()));
    if (match) return match;
  }

  const name = pickString(item, ["name", "title"]);
  if (name) {
    const match = KNOWN_TYPES.find((t) => name.toLowerCase().includes(t.toLowerCase()));
    if (match) return match;
  }

  const slug = pickString(item, ["slug"]) || "";
  if (slug) {
    const match = KNOWN_TYPES.find((t) => slug.toLowerCase().includes(t.toLowerCase()));
    if (match) return match;
  }

  return "Unknown";
}

function normalizeItem(item) {
  const name = pickString(item, ["name", "title"]) || "";
  const paintType = inferPaintType(item);

  return {
    name,
    paintType,
  };
}

async function scrape() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    // A realistic UA helps avoid trivial blocks
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123 Safari/537.36",
  });

  // Collect JSON responses that may contain the product list (Algolia / internal API)
  const capturedJson = [];
  page.on("request", (req) => {
    if (req.url().includes("algolia.net")) {
      console.log("Algolia Request Headers:", JSON.stringify(req.headers(), null, 2));
    }
  });

  page.on("response", async (res) => {
    const ct = (res.headers()["content-type"] || "").toLowerCase();
    if (!ct.includes("application/json")) return;
    const u = res.url();    console.log("JSON response:", u);    // Heuristic: many ecommerce sites fetch search results via “search”, “algolia”, “query”, “products”
    if (!/(algolia|search|query|product|catalog|plp)/i.test(u)) return;
    try {
      const j = await res.json();
      capturedJson.push({ url: u, json: j });
    } catch {
      // ignore
    }
  });

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  
  // Wait for content to load
  await page.waitForTimeout(3000);

  // Handle cookie banner
  try {
    console.log("Handling cookie banner...");
    // Try common selectors for OneTrust or similar
    const acceptCookies = page.locator('button#onetrust-accept-btn-handler, button:has-text("Accept All Cookies"), button:has-text("Accept all"), button:has-text("Accepter les cookies")').first();
    if (await acceptCookies.isVisible({ timeout: 5000 })) {
      await acceptCookies.click();
      await page.waitForTimeout(1000);
    }
  } catch (e) {
    console.log("Cookie banner not found or error:", e.message);
  }

  // Click "Show More" until it's gone or we have enough items
  console.log("Clicking 'Show More' to load all items...");
  let previousHeight = 0;
  for (let i = 0; i < 50; i++) { // Max 50 clicks to avoid infinite loops
    try {
      // Scroll to bottom first
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(1000);

      // Look for button with text "Show More" (case insensitive usually works with getByText if configured, but let's be safe)
      // The text in the dump was "SHOW MORE"
      const showMore = page.locator('button', { hasText: /show more/i }).first();
      
      if (await showMore.isVisible()) {
        console.log(`Clicking Show More (${i + 1})...`);
        await showMore.click();
        await page.waitForTimeout(2000);
      } else {
        console.log("Show More button not found or not visible.");
        break;
      }
    } catch (e) {
      console.log("Error clicking Show More:", e.message);
      break;
    }
  }
  
  console.log("Extracting data...");

  // 1) Preferred: parse __NEXT_DATA__ embedded JSON
  const html = await page.content();
  const nextData = findNextDataJson(html);

  let candidates = [];

  if (nextData) {
    // Walk the whole object and pick arrays that look like “products”
    walk(nextData, (node) => {
      if (!Array.isArray(node)) return;
      if (node.length < 50) return; // we expect lots of items (334)
      // Check if many elements have a 'name' or 'title' AND look like a product
      let score = 0;
      for (let i = 0; i < Math.min(50, node.length); i++) {
        const it = node[i];
        const hasName = isObject(it) && (typeof it.name === "string" || typeof it.title === "string");
        const isNotConfig = hasName && !(it.name || it.title).startsWith("prod-lazarus");
        // Real products usually have slug, sku, or price
        const hasProductFields = it.slug || it.sku || it.code || it.price || it.pricing;
        
        if (isNotConfig && hasProductFields) score++;
      }
      if (score >= 10) candidates.push(node);
    });
  }

  // Also consider captured JSON responses (often cleaner than __NEXT_DATA__)
  for (const cap of capturedJson) {
    walk(cap.json, (node) => {
      if (!Array.isArray(node)) return;
      if (node.length < 10) return; // Lower threshold
      let score = 0;
      for (let i = 0; i < Math.min(50, node.length); i++) {
        const it = node[i];
        const hasName = isObject(it) && (typeof it.name === "string" || typeof it.title === "string");
        const isNotConfig = hasName && !(it.name || it.title).startsWith("prod-lazarus");
        const hasProductFields = it.slug || it.sku || it.code || it.price || it.pricing || it.objectID;

        if (isNotConfig && hasProductFields) score++;
      }
      if (score >= 5) candidates.push(node);
    });
  }

  // Pick the “best” candidate (largest array)
  let itemsArray = candidates.sort((a, b) => b.length - a.length)[0] || null;

  // 2) Fallback: DOM scrape product cards if no JSON array found
  if (!itemsArray) {
    const domItems = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll("a[href]"));
      // Heuristic: product links often contain /shop/
      const productLinks = anchors
        .map((a) => ({
          href: a.href,
          text: (a.textContent || "").trim(),
        }))
        .filter((x) => /\/shop\//i.test(x.href) && x.text.length > 2);

      // Deduplicate by href
      const map = new Map();
      for (const p of productLinks) {
        if (!map.has(p.href)) map.set(p.href, p);
      }
      return Array.from(map.values());
    });

    itemsArray = domItems.map((d) => ({
      title: d.text,
      url: d.href,
    }));
  }

  const normalized = itemsArray.map(normalizeItem);

  fs.writeFileSync(outPath, JSON.stringify(normalized, null, 2), "utf-8");

  await browser.close();

  // Minimal console output
  console.log(`Saved: ${outPath}`);
  console.log(`Total items: ${normalized.length}`);
}

scrape().catch((e) => {
  console.error(e);
  process.exit(1);
});
