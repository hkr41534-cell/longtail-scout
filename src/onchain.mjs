// GeckoTerminal (Coingecko's onchain data product) client.
// Gives us what the price API cannot: per-pool liquidity, DEX venue, 24h pool volume.

const BASE = "https://api.geckoterminal.com/api/v2";

async function get(path, label) {
  const url = `${BASE}${path}`;
  const t0 = Date.now();
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`GeckoTerminal ${res.status} on ${path}`);
    err.status = res.status;
    throw err;
  }
  return {
    data: JSON.parse(text),
    src: { label, url, status: res.status, fetchedAt: new Date().toISOString(), ms: Date.now() - t0 },
  };
}

/** Token metadata, holder distribution and issuer controls for a Solana mint. */
export async function tokenInfo(mint) {
  const { data, src } = await get(`/networks/solana/tokens/${mint}/info`, `GeckoTerminal token info ${mint}`);
  const a = data?.data?.attributes || {};
  const dist = a.holders?.distribution_percentage || {};
  return {
    data: {
      address: a.address,
      name: a.name,
      symbol: a.symbol,
      decimals: a.decimals,
      imageUrl: a.image_url,
      priceUsd: Number(a.price_usd) || null,
      liquidityUsd: Number(a.total_reserve_in_usd) || null,
      fdvUsd: Number(a.fdv_usd) || null,
      holdersCount: a.holders?.count ?? null,
      holdersUpdatedAt: a.holders?.last_updated ?? null,
      top10Pct: dist.top_10 !== undefined ? Number(dist.top_10) : null,
      next10Pct: dist["11_20"] !== undefined ? Number(dist["11_20"]) : null,
      next20Pct: dist["21_40"] !== undefined ? Number(dist["21_40"]) : null,
      restPct: dist.rest !== undefined ? Number(dist.rest) : null,
      mintAuthority: a.mint_authority ?? null,
      freezeAuthority: a.freeze_authority ?? null,
      isHoneypot: a.is_honeypot ?? null,
      gtScore: a.gt_score ?? null,
      categories: a.categories ?? [],
      developerHoldingPct: a.developer_holding_percentage !== undefined ? Number(a.developer_holding_percentage) : null,
    },
    src,
  };
}

/** All pools for a token, best liquidity first. */
export async function pools(mint, page = 1) {
  const { data, src } = await get(
    `/networks/solana/tokens/${mint}/pools?page=${page}&sort=h24_volume_usd_desc`,
    `GeckoTerminal pools ${mint} p${page}`
  );
  const rows = (data?.data || []).map((p) => {
    const a = p.attributes || {};
    return {
      name: a.name,
      dex: a.dex_id || p.relationships?.dex?.data?.id || "unknown",
      address: a.address,
      reserveUsd: Number(a.reserve_in_usd ?? 0),
      volume24hUsd: Number(a.volume_usd?.h24 ?? 0),
      priceUsd: Number(a.base_token_price_usd ?? 0),
      createdAt: a.pool_created_at,
    };
  });
  return { data: rows, src };
}

/** Trending pools on Solana right now (market context). */
export async function trendingPools() {
  return get("/networks/solana/trending_pools?page=1", "GeckoTerminal trending pools (solana)");
}
