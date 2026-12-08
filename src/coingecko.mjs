// Coingecko REST client. Every call returns { data, src } where src is the exact
// URL + timestamp that produced the data, so the memo can cite it.

const BASE = "https://api.coingecko.com/api/v3";
const MIN_GAP_MS = Number(process.env.CG_MIN_GAP_MS || 1500); // public tier: ~30 calls/min
let chain = Promise.resolve();

function headers() {
  const h = { accept: "application/json" };
  const key = process.env.COINGECKO_API_KEY;
  if (key) h["x-cg-pro-api-key"] = key; // Analyst/Demo key, optional
  return h;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Small disk cache so repeated runs (and the web UI) do not burn the public rate limit.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const CACHE_DIR = path.join(process.cwd(), ".cache");
const CACHE_TTL_MS = Number(process.env.CG_CACHE_TTL_MS || 10 * 60 * 1000);

function cacheFile(url) {
  const h = crypto.createHash("sha1").update(url).digest("hex").slice(0, 16);
  return path.join(CACHE_DIR, `${h}.json`);
}
function readCache(url) {
  try {
    const f = cacheFile(url);
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    if (Date.now() - j.at < CACHE_TTL_MS) return j.value;
  } catch {
    /* miss */
  }
  return null;
}
function writeCache(url, value) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile(url), JSON.stringify({ at: Date.now(), value }));
  } catch {
    /* cache is best-effort */
  }
}

/** Serialises calls so the public tier's rate limit is respected, retrying on 429. */
function paced(fn) {
  const run = async () => {
    await sleep(MIN_GAP_MS);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (e.status === 429 && attempt < 2) {
          await sleep(8000 * (attempt + 1));
          continue;
        }
        throw e;
      }
    }
  };
  chain = chain.then(run, run);
  return chain;
}

async function get(path, label) {
  return paced(async () => {
    const url = `${BASE}${path}`;
    const cached = readCache(url);
    if (cached) return cached;
    const t0 = Date.now();
    const res = await fetch(url, { headers: headers() });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`Coingecko ${res.status} on ${path}: ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Coingecko returned non-JSON for ${path}`);
    }
    const out = {
      data,
      src: { label, url, status: res.status, fetchedAt: new Date().toISOString(), ms: Date.now() - t0 },
    };
    writeCache(url, out);
    return out;
  });
}

/** Search by symbol/name. Returns the raw candidate list. */
export async function searchToken(query) {
  return get(`/search?query=${encodeURIComponent(query)}`, `Coingecko search "${query}"`);
}

/** Market row for one coin id (price, mcap, volume, rank, ath...). */
export async function markets(ids, vs = "usd") {
  return get(
    `/coins/markets?vs_currency=${vs}&ids=${encodeURIComponent(ids.join(","))}&price_change_percentage=24h,7d,30d`,
    `Coingecko markets [${ids.join(",")}]`
  );
}

/** Full coin detail: description, links, platforms, ath, community. */
export async function coinDetail(id) {
  return get(
    `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=true&community_data=true&developer_data=false`,
    `Coingecko coin ${id}`
  );
}

/** Price/mcap/volume history. days: 1,7,30,90,365,max */
export async function marketChart(id, days = 90, vs = "usd") {
  return get(
    `/coins/${encodeURIComponent(id)}/market_chart?vs_currency=${vs}&days=${days}`,
    `Coingecko market_chart ${id} ${days}d`
  );
}

/** All categories, ordered by market cap. */
export async function categories() {
  return get("/coins/categories?order=market_cap_desc", "Coingecko categories");
}

/** Trending search list (what the market is looking at right now). */
export async function trending() {
  return get("/search/trending", "Coingecko trending");
}

/**
 * Resolve a free-text query to a single best coin candidate.
 * Prefers exact symbol matches, then name matches, then rank.
 */
export function pickBestCandidate(candidates, query) {
  const q = query.trim().toLowerCase();
  const scored = candidates
    .map((c) => {
      const sym = String(c.symbol || "").toLowerCase();
      const name = String(c.name || "").toLowerCase();
      let score = 0;
      if (sym === q) score += 100;
      else if (sym.startsWith(q)) score += 30;
      if (name === q) score += 80;
      else if (name.includes(q)) score += 15;
      const rank = c.market_cap_rank;
      if (typeof rank === "number" && rank > 0) score += Math.max(0, 40 - Math.log10(rank) * 12);
      return { c, score };
    })
    .sort((a, b) => b.score - a.score);
  return scored.length ? scored[0].c : null;
}
