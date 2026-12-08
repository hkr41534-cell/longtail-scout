#!/usr/bin/env node
// Minimal web UI: type a token, get the memo. No build step, no dependencies.
import http from "node:http";
import { diligence } from "./src/agent.mjs";
import { toHtml } from "./src/render.mjs";

const PORT = Number(process.env.PORT || 7777);

const INDEX = `<!doctype html><html><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Long Tail Scout</title>
<style>
 body{margin:0;font:16px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial;background:#fbfcfd;color:#101418}
 .wrap{max-width:680px;margin:0 auto;padding:90px 24px}
 h1{font-size:32px;letter-spacing:-.03em;margin:0 0 8px}
 p.sub{color:#5b6570;margin:0 0 32px}
 form{display:flex;gap:10px}
 input{flex:1;padding:14px 16px;border:1px solid #d8dee6;border-radius:10px;font-size:16px;outline:none}
 input:focus{border-color:#2563eb;box-shadow:0 0 0 3px #2563eb1a}
 button{padding:14px 22px;border:0;border-radius:10px;background:#101418;color:#fff;font-size:16px;font-weight:600;cursor:pointer}
 .examples{margin-top:18px;color:#5b6570;font-size:14px}
 .examples a{color:#2563eb;text-decoration:none;margin-right:12px}
 .note{margin-top:60px;color:#5b6570;font-size:13px;border-top:1px solid #e3e7ec;padding-top:16px}
</style></head><body><div class="wrap">
<h1>Long Tail Scout</h1>
<p class="sub">Due diligence on any Solana token. Every number in the memo links to the API call that produced it.</p>
<form method="POST" action="/analyze">
  <input name="q" placeholder="BONK, JUP, or a Solana mint address" autofocus required/>
  <button type="submit">Scan</button>
</form>
<div class="examples">try:
  <a href="/analyze?q=BONK">BONK</a>
  <a href="/analyze?q=JUP">JUP</a>
  <a href="/analyze?q=WIF">WIF</a>
</div>
<div class="note">Data: Coingecko REST · GeckoTerminal (onchain) · Solana mainnet RPC. Read at request time — results are not cached beyond 10 minutes.</div>
</div></body></html>`;

function send(res, code, body, type = "text/html; charset=utf-8") {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, INDEX);

    if (url.pathname === "/analyze") {
      let q = url.searchParams.get("q");
      if (req.method === "POST") {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        q = new URLSearchParams(Buffer.concat(chunks).toString()).get("q");
      }
      if (!q) return send(res, 400, "missing ?q=", "text/plain");
      const report = await diligence(q.trim(), { days: 90 });
      if (!report.ok) return send(res, 404, `<pre>${report.error}</pre>`);
      return send(res, 200, toHtml(report));
    }

    if (url.pathname === "/api/report") {
      const q = url.searchParams.get("q");
      if (!q) return send(res, 400, '{"error":"missing q"}', "application/json");
      const report = await diligence(q.trim(), { days: Number(url.searchParams.get("days") || 90) });
      return send(res, report.ok ? 200 : 404, JSON.stringify(report, null, 2), "application/json");
    }

    send(res, 404, "not found", "text/plain");
  } catch (e) {
    send(res, 500, `<pre>${String(e.stack || e.message)}</pre>`);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Long Tail Scout → http://127.0.0.1:${PORT}`);
});
