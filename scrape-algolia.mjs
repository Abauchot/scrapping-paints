import fs from "node:fs";
import process from "node:process";

const ALGOLIA_APP_ID = process.env.ALGOLIA_APP_ID || "M5ZIQZNQ2H";
const ALGOLIA_API_KEY = process.env.ALGOLIA_API_KEY || "REPLACE_ME";
const INDEX_NAME = process.env.ALGOLIA_INDEX || "prod-lazarus-product-en-gb";

if (!ALGOLIA_APP_ID || !ALGOLIA_API_KEY || ALGOLIA_API_KEY === "REPLACE_ME") {
  console.error('ERROR: Set ALGOLIA_APP_ID and ALGOLIA_API_KEY in your environment (e.g. export ALGOLIA_API_KEY=...)');
  process.exit(1);
} 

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

function inferPaintType(item) {
  if (item?.paintType) {
    const types = Array.isArray(item.paintType) ? item.paintType : [item.paintType];
    for (const type of types) {
      const match = KNOWN_TYPES.find((t) => type.toLowerCase().includes(t.toLowerCase()));
      if (match) return match;
    }
  }

  const productType = item?.productType || item?.type || "";
  if (productType) {
    const match = KNOWN_TYPES.find((t) => productType.toLowerCase().includes(t.toLowerCase()));
    if (match) return match;
  }

  const name = item?.name || item?.title || "";
  if (name) {
    const match = KNOWN_TYPES.find((t) => name.toLowerCase().includes(t.toLowerCase()));
    if (match) return match;
  }

  const slug = item?.slug || "";
  if (slug) {
    const match = KNOWN_TYPES.find((t) => slug.toLowerCase().includes(t.toLowerCase()));
    if (match) return match;
  }

  return "Unknown";
}

function normalizeItem(hit) {
  const name = hit?.name || hit?.title || "";
  const sku = hit?.sku || hit?.code || hit?.objectID || "";
  const slug = hit?.slug || "";
  const url = slug ? `https://www.warhammer.com/en-GB/shop/${slug}` : "";
  const price = hit?.pricing?.formatted || hit?.price?.value || null;
  const paintType = inferPaintType(hit);

  return {
    name,
    paintType,
  };
}

async function fetchAllResults() {
  const allHits = [];
  const hitsPerPage = 1000;
  let page = 0;
  let hasMore = true;

  console.log("Fetching from Algolia...");

  while (hasMore) {
    const body = {
      requests: [
        {
          indexName: INDEX_NAME,
          params: `query=&hitsPerPage=${hitsPerPage}&page=${page}&facetFilters=[["productType:Paint"]]`,
        },
      ],
    };

    const response = await fetch(
      `https://${ALGOLIA_APP_ID}-dsn.algolia.net/1/indexes/*/queries`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Algolia-Application-Id": ALGOLIA_APP_ID,
          "X-Algolia-API-Key": ALGOLIA_API_KEY,
          "Referer": "https://www.warhammer.com/",
        },
        body: JSON.stringify(body),
      }
    );

    if (!response.ok) {
      throw new Error(`Algolia request failed: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const results = data.results?.[0];
    
    if (!results || !results.hits || results.hits.length === 0) {
      hasMore = false;
      break;
    }

    allHits.push(...results.hits);
    console.log(`Page ${page + 1}: ${results.hits.length} items (total: ${allHits.length}/${results.nbHits})`);

    if (allHits.length >= results.nbHits) {
      hasMore = false;
    }

    page++;
  }

  return allHits;
}

async function scrape() {
  const outPath = process.argv[2] || "./warhammer-paints.json";

  const hits = await fetchAllResults();
  const normalized = hits.map(normalizeItem);

  fs.writeFileSync(outPath, JSON.stringify(normalized, null, 2), "utf-8");

  console.log(`Saved: ${outPath}`);
  console.log(`Total items: ${normalized.length}`);
}

scrape().catch((e) => {
  console.error(e);
  process.exit(1);
});
