// The agent. Takes a query (symbol, name, or a Solana mint address) and produces a
// due-diligence memo where every figure carries the source that produced it.

import * as cg from "./coingecko.mjs";
import * as gt from "./onchain.mjs";
import * as sol from "./solana.mjs";

const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function fmtUsd(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(2)}K`;
  if (abs >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(4)}`;
}
export function fmtPct(n, digits = 1) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const s = n.toFixed(digits);
  return `${n > 0 ? "+" : ""}${s}%`;
}

function stddev(xs) {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

/** Daily closes -> drawdown + realised vol over the window. */
function seriesStats(prices) {
  if (!prices || prices.length < 3) return null;
  const closes = prices.map((p) => p[1]);
  let peak = closes[0];
  let maxDd = 0;
  for (const c of closes) {
    peak = Math.max(peak, c);
    maxDd = Math.min(maxDd, (c / peak - 1) * 100);
  }
  const rets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0) rets.push((closes[i] / closes[i - 1] - 1) * 100);
  }
  return {
    points: closes.length,
    first: closes[0],
    last: closes[closes.length - 1],
    changePct: (closes[closes.length - 1] / closes[0] - 1) * 100,
    maxDrawdownPct: maxDd,
    dailyVolPct: stddev(rets),
    high: Math.max(...closes),
    low: Math.min(...closes),
  };
}

function metric(label, value, formatted, src, note) {
  return { label, value, formatted, source: src, note };
}

/**
 * Run the full diligence pass.
 * @param {string} query symbol, name, or Solana mint address
 * @param {{days?:number, maxCandidates?:number}} opts
 */
export async function diligence(query, opts = {}) {
  const days = opts.days ?? 90;
  const sources = [];
  const push = (s) => {
    if (s && s.src) sources.push(s.src);
    else if (s && s.url) sources.push(s);
    return s;
  };
  const warnings = [];
  const startedAt = new Date().toISOString();

  const isMint = SOLANA_MINT_RE.test(query.trim());
  let resolved = null;
  let coinId = null;

  // ── 1. Resolve identity ────────────────────────────────────────────────
  if (isMint) {
    const info = push(await gt.tokenInfo(query.trim()));
    resolved = {
      by: "mint-address",
      mint: info.data.address,
      symbol: info.data.symbol,
      name: info.data.name,
      imageUrl: info.data.imageUrl,
      decimals: info.data.decimals,
    };
    // Look the same token up on Coingecko by symbol so we can get market history.
    const s = push(await cg.searchToken(resolved.symbol));
    const best = cg.pickBestCandidate(
      (s.data.coins || []).filter((c) => c.id && !c.id.includes("/")),
      resolved.symbol
    );
    if (best) coinId = best.id;
  } else {
    const s = push(await cg.searchToken(query));
    const candidates = (s.data.coins || []).filter((c) => c.id && !c.id.includes("/"));
    const best = cg.pickBestCandidate(candidates, query);
    if (!best) {
      return {
        ok: false,
        query,
        error: `No Coingecko coin matched "${query}".`,
        candidates: [],
        sources,
      };
    }
    resolved = {
      by: "symbol",
      coinId: best.id,
      symbol: best.symbol,
      name: best.name,
      rank: best.market_cap_rank,
      imageUrl: best.thumb,
      candidates: candidates.slice(0, 8).map((c) => ({ id: c.id, symbol: c.symbol, name: c.name, rank: c.market_cap_rank })),
    };
    coinId = best.id;
  }

  const sections = [];
  const marketMetrics = [];

  // ── 1b. Coin detail: gives us the Solana contract address for a symbol lookup ──
  let detailData = null;
  if (coinId) {
    try {
      const d = push(await cg.coinDetail(coinId));
      detailData = d.data;
      const solAddr = detailData?.platforms?.solana;
      if (solAddr && !resolved.mint) {
        resolved.mint = solAddr;
        resolved.mintFrom = "coingecko platforms.solana";
      }
    } catch (e) {
      warnings.push(`coin detail: ${e.message}`);
    }
  }

  // ── 2. Market data ─────────────────────────────────────────────────────
  let marketRow = null;
  if (coinId) {
    try {
      const m = push(await cg.markets([coinId]));
      marketRow = (m.data || [])[0] || null;
      if (marketRow) {
        marketMetrics.push(metric("Price", marketRow.current_price, fmtUsd(marketRow.current_price), m.src));
        marketMetrics.push(metric("Market cap", marketRow.market_cap, fmtUsd(marketRow.market_cap), m.src));
        marketMetrics.push(metric("FDV", marketRow.fully_diluted_valuation, fmtUsd(marketRow.fully_diluted_valuation), m.src));
        marketMetrics.push(metric("24h volume", marketRow.total_volume, fmtUsd(marketRow.total_volume), m.src));
        marketMetrics.push(metric("24h change", marketRow.price_change_percentage_24h, fmtPct(marketRow.price_change_percentage_24h), m.src));
        marketMetrics.push(metric("30d change", marketRow.price_change_percentage_30d_in_currency, fmtPct(marketRow.price_change_percentage_30d_in_currency), m.src));
        marketMetrics.push(metric("From all-time high", marketRow.ath_change_percentage, fmtPct(marketRow.ath_change_percentage), m.src));
        marketMetrics.push(metric("Market cap rank", marketRow.market_cap_rank, marketRow.market_cap_rank ? `#${marketRow.market_cap_rank}` : "unranked", m.src));
      }
    } catch (e) {
      warnings.push(`market data: ${e.message}`);
    }
  }
  if (marketMetrics.length) sections.push({ id: "market", title: "Market", metrics: marketMetrics });

  // ── 3. Price history ───────────────────────────────────────────────────
  let hist = null;
  let histSrc = null;
  if (coinId) {
    try {
      const h = push(await cg.marketChart(coinId, days));
      histSrc = h.src;
      hist = seriesStats(h.data.prices);
      if (hist) {
        sections.push({
          id: "history",
          title: `${days}-day price history`,
          metrics: [
            metric("Change over window", hist.changePct, fmtPct(hist.changePct), histSrc),
            metric("Max drawdown in window", hist.maxDrawdownPct, fmtPct(hist.maxDrawdownPct), histSrc),
            metric("Daily realised volatility", hist.dailyVolPct, `${hist.dailyVolPct.toFixed(2)}%`, histSrc),
            metric("Window high / low", null, `${fmtUsd(hist.high)} / ${fmtUsd(hist.low)}`, histSrc),
          ],
        });
      }
    } catch (e) {
      warnings.push(`history: ${e.message}`);
    }
  }

  // ── 4. Onchain: authorities + supply (Solana) ──────────────────────────
  let mint = null;
  if (resolved.mint) {
    try {
      const mi = push(await sol.mintInfo(resolved.mint));
      if (mi) {
        mint = mi.data;
        sections.push({
          id: "supply",
          title: "Onchain supply & authorities",
          metrics: [
            metric("Mint authority", mint.mintAuthority, mint.mintAuthority ?? "renounced", mi.src,
              mint.mintAuthority ? "Still live — supply can be inflated by the holder of this key." : "Renounced — supply is fixed."),
            metric("Freeze authority", mint.freezeAuthority, mint.freezeAuthority ?? "renounced", mi.src,
              mint.freezeAuthority ? "Live — this key can freeze any holder's token account." : "Renounced — accounts cannot be frozen."),
            metric("Onchain supply", mint.supply, mint.supply.toLocaleString(undefined, { maximumFractionDigits: 0 }), mi.src),
          ],
        });
      }
    } catch (e) {
      warnings.push(`solana mint: ${e.message}`);
    }
  }

  // ── 5. Liquidity (GeckoTerminal pools) ─────────────────────────────────
  let poolRows = [];
  let poolSrc = null;
  let tokenInfo = null;
  let tokenInfoSrc = null;
  if (resolved.mint) {
    try {
      const ti = push(await gt.tokenInfo(resolved.mint));
      tokenInfo = ti.data;
      tokenInfoSrc = ti.src;
    } catch (e) {
      warnings.push(`geckoterminal token info: ${e.message}`);
    }
    try {
      const p1 = push(await gt.pools(resolved.mint, 1));
      poolSrc = p1.src;
      let merged = p1.data;
      try {
        const p2 = push(await gt.pools(resolved.mint, 2));
        merged = merged.concat(p2.data);
      } catch {
        /* page 2 is best-effort */
      }
      const seen = new Set();
      poolRows = merged.filter((r) => r.reserveUsd > 0 && !seen.has(r.address) && seen.add(r.address));
      const poolSum = poolRows.reduce((a, r) => a + r.reserveUsd, 0);
      const totalReserve = tokenInfo?.liquidityUsd || poolSum;
      const totalVol = tokenInfo?.volume24hUsd || poolRows.reduce((a, r) => a + r.volume24hUsd, 0);
      if (poolRows.length) {
        sections.push({
          id: "liquidity",
          title: "Liquidity across DEX pools",
          metrics: [
            metric("Pools tracked", poolRows.length, String(poolRows.length), poolSrc),
            metric("Pool depth (lower bound)", totalReserve, fmtUsd(totalReserve), poolSrc,
              "Summed reserves of the pools GeckoTerminal tracks for this token, busiest first. Treat as a floor, not the whole book."),
            metric("24h DEX volume", totalVol, fmtUsd(totalVol), poolSrc),
            metric("Deepest pool", poolRows[0].reserveUsd, `${fmtUsd(poolRows[0].reserveUsd)} on ${poolRows[0].dex}`, poolSrc,
              poolRows[0].name),
          ],
          pools: poolRows,
        });
      }
    } catch (e) {
      warnings.push(`geckoterminal pools: ${e.message}`);
    }
  }

  // ── 6. Holder concentration (GeckoTerminal holder distribution) ────────
  let concentration = null;
  if (resolved.mint) {
    try {
      const ti = tokenInfo || (await gt.tokenInfo(resolved.mint)).data;
      if (ti.top10Pct !== null) {
        concentration = {
          top10: ti.top10Pct,
          buckets: [
            ["Top 10 accounts", ti.top10Pct],
            ["Accounts 11–20", ti.next10Pct],
            ["Accounts 21–40", ti.next20Pct],
            ["Everyone else", ti.restPct],
          ].filter(([, v]) => v !== null && v !== undefined),
          holders: ti.holdersCount,
          asOf: ti.holdersUpdatedAt,
        };
        sections.push({
          id: "concentration",
          title: "Holder distribution",
          metrics: [
            metric("Holders", ti.holdersCount, ti.holdersCount ? ti.holdersCount.toLocaleString() : "—", tokenInfoSrc,
              `as of ${ti.holdersUpdatedAt || "latest snapshot"}`),
            ...concentration.buckets.map(([label, v]) => metric(label, v, `${v.toFixed(2)}% of supply`, tokenInfoSrc)),
          ],
        });
      }
    } catch (e) {
      warnings.push(`holder distribution: ${e.message}`);
    }
  }

  // ── 7. Category context ────────────────────────────────────────────────
  if (coinId) {
    try {
      const cats0 = detailData?.categories || [];
      const cat = cats0.find((c) => !/ecosystem|^Ethereum|^Solana Ecosystem|Chain$/i.test(c)) || cats0[0];
      if (cat) {
        const cats = push(await cg.categories());
        const row = (cats.data || []).find((x) => x.name.toLowerCase() === String(cat).toLowerCase());
        if (row) {
          sections.push({
            id: "context",
            title: "Category context",
            metrics: [
              metric("Category", cat, cat, cats.src),
              metric("Category 24h change", row.market_cap_change_24h, fmtPct(row.market_cap_change_24h), cats.src,
                "How the whole category moved — separates token-specific news from a sector move."),
            ],
          });
        }
      }
    } catch (e) {
      warnings.push(`category context: ${e.message}`);
    }
  }

  // ── 8. Risk flags + verdict ────────────────────────────────────────────
  const flags = [];
  const add = (severity, code, text, src, weight) => flags.push({ severity, code, text, source: src, weight });

  if (mint?.mintAuthority) add("high", "mint-authority", "Mint authority is still live: the key holder can mint new supply at will.", sections.find(s=>s.id==="supply")?.metrics[0]?.source, 30);
  if (mint?.freezeAuthority) add("medium", "freeze-authority", "Freeze authority is live: accounts can be frozen by the key holder.", sections.find(s=>s.id==="supply")?.metrics[1]?.source, 12);
  if (tokenInfo?.isHoneypot === true) add("high", "honeypot", "Flagged as a honeypot: holders can buy but the contract is reported to block selling.", tokenInfoSrc, 40);
  if (typeof tokenInfo?.developerHoldingPct === "number" && tokenInfo.developerHoldingPct > 10) {
    add("medium", "dev-holding", `The deployer still holds ${tokenInfo.developerHoldingPct.toFixed(2)}% of supply.`, tokenInfoSrc, 12);
  }
  if (concentration && concentration.top10 > 60) add("high", "concentration", `Top 10 accounts hold ${concentration.top10.toFixed(1)}% of supply.`, sections.find(s=>s.id==="concentration")?.metrics[0]?.source, 25);
  else if (concentration && concentration.top10 > 35) add("medium", "concentration", `Top 10 accounts hold ${concentration.top10.toFixed(1)}% of supply.`, sections.find(s=>s.id==="concentration")?.metrics[0]?.source, 10);

  const liq = sections.find((s) => s.id === "liquidity");
  const depth = liq ? liq.metrics[1].value : null;
  const dexVol = liq ? liq.metrics[2].value : null;
  if (depth && dexVol > 0) {
    const cover = depth / dexVol;
    if (cover < 0.25)
      add("high", "liquidity-thin", `Tracked pool depth (${fmtUsd(depth)}) is only ${cover.toFixed(2)}x yesterday's DEX volume (${fmtUsd(dexVol)}) — size moves price hard.`, liq.metrics[1].source, 20);
    else if (cover < 0.75)
      add("medium", "liquidity-thin", `Tracked pool depth is ${cover.toFixed(2)}x yesterday's DEX volume — thin for anything but small size.`, liq.metrics[1].source, 8);
  }
  const mcap = marketRow?.market_cap ?? tokenInfo?.fdvUsd ?? null;
  const vol = marketRow?.total_volume ?? tokenInfo?.volume24hUsd ?? null;
  if (vol && mcap && mcap > 0) {
    const turnover = (vol / mcap) * 100;
    if (turnover < 0.5) add("medium", "low-turnover", `24h volume is ${turnover.toFixed(2)}% of market cap — very little trading.`, marketRow ? marketMetrics[3]?.source : null, 10);
  }
  if (hist && hist.maxDrawdownPct < -70) add("medium", "drawdown", `Drew down ${hist.maxDrawdownPct.toFixed(0)}% from its window peak.`, histSrc, 6);
  if (!poolRows.length) add("medium", "no-pools", "No DEX pool with liquidity was found for this mint.", null, 15);

  const score = Math.max(0, 100 - flags.reduce((a, f) => a + f.weight, 0));
  const verdict =
    score >= 80 ? { label: "Cleaner than most", tone: "good" }
    : score >= 60 ? { label: "Understandable risks", tone: "ok" }
    : score >= 40 ? { label: "Elevated risk", tone: "warn" }
    : { label: "High risk", tone: "bad" };

  if (flags.length) sections.push({ id: "risk", title: "Risk flags", flags, metrics: [] });

  return {
    ok: true,
    query,
    generatedAt: startedAt,
    finishedAt: new Date().toISOString(),
    days,
    resolved,
    tokenInfo,
    verdict: { score, ...verdict, flags: flags.length },
    sections,
    warnings,
    sources: sources.map((s) => ({ label: s.label, url: s.url, status: s.status, fetchedAt: s.fetchedAt, ms: s.ms, payload: s.payload })),
  };
}
