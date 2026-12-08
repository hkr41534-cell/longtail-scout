# Long Tail Scout

Due diligence on any long-tail Solana token, with **every number traceable to the call that produced it**.

Paste a ticker or a mint address. The agent pulls market data, 90-day history, on-chain supply and
issuer controls, DEX pool depth, holder distribution and category context, then writes a memo where
each figure links to the exact request behind it — plus a short list of risk flags.

Built for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail) (Coingecko × Superteam).

---

## Run it

Requires Node 20+. No dependencies, no build step.

```bash
# CLI — writes reports/<symbol>-<date>.{html,md,json}
node cli.mjs BONK
node cli.mjs JUP --days 30
node cli.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --out reports

# Web UI — http://127.0.0.1:7777
node server.mjs
```

If your network needs a proxy, export it first:

```bash
export HTTPS_PROXY=http://127.0.0.1:7890
export NODE_USE_ENV_PROXY=1      # Node 24: makes global fetch honour the proxy
```

Optional environment:

| var | default | meaning |
|---|---|---|
| `COINGECKO_API_KEY` | *(none)* | Analyst/Demo key. Sent as `x-cg-pro-api-key`. Without it the public tier is used (~30 calls/min). |
| `CG_MIN_GAP_MS` | `1500` | minimum spacing between Coingecko calls |
| `CG_CACHE_TTL_MS` | `600000` | on-disk response cache |
| `SOLANA_RPC` | public endpoints | Solana JSON-RPC endpoint |

## What it reads

| Source | What it is used for |
|---|---|
| **Coingecko REST** (`api.coingecko.com/api/v3`) | search, price/mcap/FDV/volume, 90-day history, categories, coin detail |
| **GeckoTerminal** (`api.geckoterminal.com/api/v2`) | per-pool liquidity and 24h DEX volume, holder distribution, issuer controls, honeypot flag |
| **Solana mainnet RPC** | mint account: decimals, supply, mint authority, freeze authority |

Nothing is invented. If a source fails, the memo says so in `warnings` and the affected section is
omitted rather than filled with a guess.

## What it computes

| Metric | How |
|---|---|
| 90-day change / max drawdown / realised vol | from the daily close series returned by `market_chart` |
| Pool depth (lower bound) | sum of reserves across the pools GeckoTerminal tracks, busiest first — labelled as a floor, not the whole book |
| Depth cover | tracked depth ÷ yesterday's DEX volume. Under 0.25× is a hard warning: orders move price |
| Holder concentration | GeckoTerminal holder buckets (top 10 / 11–20 / 21–40 / rest) |
| Turnover | 24h volume ÷ market cap |
| Risk score | 100 minus the weight of each triggered flag (mint authority 30, honeypot 40, concentration 25/10, depth 20/8, dev holding 12, drawdown 6) |

## Output

- `reports/<symbol>-<date>.html` — the memo, self-contained, opens in any browser
- `reports/<symbol>-<date>.md` — same content as Markdown
- `reports/<symbol>-<date>.json` — full structured report, including a `sources[]` array of every
  request made (URL, status, timestamp, duration)

## Layout

```
cli.mjs              command line entry
server.mjs           web UI + JSON endpoint (/api/report?q=BONK)
src/agent.mjs        the pipeline: resolve → market → history → supply → liquidity → holders → context → flags
src/coingecko.mjs    Coingecko client (paced, cached, 429-aware)
src/onchain.mjs      GeckoTerminal client
src/solana.mjs       Solana JSON-RPC client (endpoint failover)
src/render.mjs       HTML and Markdown rendering with source citations
```

## Notes on honesty

- Every metric row carries its `source` object; the HTML links it, the Markdown lists it, the JSON
  exposes the raw URL.
- Values that could not be fetched render as `—`, never as a plausible-looking default.
- The verdict is a reading of the data at scan time, not a price prediction and not financial advice.
