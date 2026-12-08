// Renders a diligence report as a self-contained HTML memo or Markdown.

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function srcIndex(report) {
  const map = new Map();
  report.sources.forEach((s, i) => {
    const key = `${s.label}|${s.url}`;
    if (!map.has(key)) map.set(key, i + 1);
  });
  return map;
}

function cite(report, idx, source) {
  if (!source) return "";
  const key = `${source.label}|${source.url}`;
  const n = idx.get(key);
  if (!n) return "";
  return ` <sup><a href="#src-${n}">[${n}]</a></sup>`;
}

export function toMarkdown(report) {
  const idx = srcIndex(report);
  const lines = [];
  if (!report.ok) {
    lines.push(`# ${report.query}`, "", `**Not found.** ${report.error}`, "");
    return lines.join("\n");
  }
  const r = report.resolved;
  lines.push(`# ${r.symbol} — due diligence`);
  lines.push("");
  lines.push(`*${r.name}${r.mint ? ` · \`${r.mint}\`` : ""}${r.coinId ? ` · coingecko:${r.coinId}` : ""}*`);
  lines.push("");
  lines.push(`**Verdict: ${report.verdict.label}** (score ${report.verdict.score}/100, ${report.verdict.flags} flags)`);
  lines.push("");
  lines.push(`Generated ${report.generatedAt} · window ${report.days}d`);
  lines.push("");

  for (const s of report.sections) {
    lines.push(`## ${s.title}`);
    lines.push("");
    if (s.metrics?.length) {
      lines.push("| Metric | Value | Source |");
      lines.push("|---|---|---|");
      for (const m of s.metrics) {
        lines.push(`| ${m.label} | **${m.formatted}** | ${m.source ? `[${m.source.label}](${m.source.url})` : "—"} |`);
      }
      lines.push("");
    }
    if (s.flags?.length) {
      for (const f of s.flags) lines.push(`- **${f.severity.toUpperCase()}** — ${f.text}`);
      lines.push("");
    }
    if (s.pools?.length) {
      lines.push("| Pool | DEX | Liquidity | 24h volume |");
      lines.push("|---|---|---|---|");
      for (const p of s.pools) lines.push(`| ${p.name} | ${p.dex} | $${p.reserveUsd.toLocaleString()} | $${p.volume24hUsd.toLocaleString()} |`);
      lines.push("");
    }
  }

  if (report.sources.length) {
    lines.push("## Sources");
    lines.push("");
    report.sources.forEach((s, i) => {
      lines.push(`${i + 1}. ${s.label} — ${s.url} (fetched ${s.fetchedAt})`);
    });
  }
  return lines.join("\n");
}

export function toHtml(report) {
  const idx = srcIndex(report);
  const r = report.resolved || {};
  const tone = report.verdict?.tone || "ok";
  const toneColor = { good: "#0f7b3f", ok: "#7a5c00", warn: "#a35400", bad: "#a01b1b" }[tone] || "#333";

  const sectionHtml = (report.sections || [])
    .map((s) => {
      const metrics = (s.metrics || [])
        .map(
          (m) => `<tr>
            <th>${esc(m.label)}${m.note ? `<span class="note">${esc(m.note)}</span>` : ""}</th>
            <td class="v">${esc(m.formatted)}</td>
            <td class="s">${m.source ? `<a href="${esc(m.source.url)}" title="${esc(m.source.url)}">${esc(m.source.label)}</a>` : "—"}</td>
          </tr>`
        )
        .join("");
      const flags = (s.flags || [])
        .map((f) => `<li class="flag ${esc(f.severity)}"><b>${esc(f.severity)}</b> ${esc(f.text)}${cite(report, idx, f.source)}</li>`)
        .join("");
      const pools = (s.pools || [])
        .map(
          (p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.dex)}</td><td class="v">$${p.reserveUsd.toLocaleString()}</td><td class="v">$${p.volume24hUsd.toLocaleString()}</td></tr>`
        )
        .join("");
      return `<section>
        <h2>${esc(s.title)}</h2>
        ${metrics ? `<table>${metrics}</table>` : ""}
        ${flags ? `<ul class="flags">${flags}</ul>` : ""}
        ${pools ? `<table class="pools"><thead><tr><th>Pool</th><th>DEX</th><th>Liquidity</th><th>24h volume</th></tr></thead><tbody>${pools}</tbody></table>` : ""}
      </section>`;
    })
    .join("");

  const sourcesHtml = (report.sources || [])
    .map((s, i) => `<li id="src-${i + 1}"><a href="${esc(s.url)}">${esc(s.label)}</a><span class="meta">${esc(s.url)} · ${esc(s.fetchedAt)}</span></li>`)
    .join("");

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<title>${esc(r.symbol || report.query)} — due diligence</title>
<style>
  :root{--ink:#101418;--muted:#5b6570;--line:#e3e7ec;--bg:#fbfcfd}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial}
  .wrap{max-width:900px;margin:0 auto;padding:40px 24px 80px}
  header{display:flex;gap:18px;align-items:center;margin-bottom:8px}
  img.logo{width:56px;height:56px;border-radius:12px;object-fit:cover;background:#eef1f4}
  h1{font-size:26px;margin:0;letter-spacing:-.02em}
  .sub{color:var(--muted);font-size:13px;margin-top:2px}
  .verdict{display:inline-block;margin:18px 0 8px;padding:10px 16px;border-radius:10px;border:1px solid ${toneColor}33;background:${toneColor}0d;color:${toneColor};font-weight:600}
  .verdict small{font-weight:400;color:var(--muted);margin-left:10px}
  section{margin-top:32px}
  h2{font-size:15px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);border-bottom:1px solid var(--line);padding-bottom:8px;margin:0 0 12px}
  table{width:100%;border-collapse:collapse}
  th,td{text-align:left;padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:top}
  th{font-weight:500;color:var(--ink);width:46%}
  th .note{display:block;font-weight:400;color:var(--muted);font-size:12px;margin-top:2px}
  td.v{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
  td.s a, .meta a{color:#2563eb;text-decoration:none;font-size:12px}
  td.s{width:26%}
  .flags{list-style:none;padding:0;margin:0}
  .flag{padding:10px 12px;border-radius:8px;margin-bottom:8px;background:#fff;border:1px solid var(--line)}
  .flag.high{border-left:3px solid #a01b1b}
  .flag.medium{border-left:3px solid #a35400}
  .flag.low{border-left:3px solid #7a5c00}
  .flag b{text-transform:uppercase;font-size:11px;letter-spacing:.08em;margin-right:6px}
  .pools{margin-top:14px;font-size:13px}
  .pools thead th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
  ol.sources{padding-left:20px;font-size:13px}
  ol.sources li{margin-bottom:6px}
  .meta{display:block;color:var(--muted);font-size:11px;word-break:break-all}
  footer{margin-top:48px;color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:16px}
  sup a{color:#2563eb;text-decoration:none;font-size:10px}
</style></head>
<body><div class="wrap">
  <header>
    ${r.imageUrl ? `<img class="logo" src="${esc(r.imageUrl)}" alt=""/>` : ""}
    <div>
      <h1>${esc(r.symbol || report.query)} — due diligence</h1>
      <div class="sub">${esc(r.name || "")}${r.mint ? ` · ${esc(r.mint)}` : ""}${r.coinId ? ` · coingecko:${esc(r.coinId)}` : ""}</div>
    </div>
  </header>
  <div class="verdict">${esc(report.verdict?.label || "")} <small>score ${report.verdict?.score ?? "—"}/100 · ${report.verdict?.flags ?? 0} flags · ${report.days}d window</small></div>
  <div class="sub">Generated ${esc(report.generatedAt)} · every figure below links to the call that produced it.</div>
  ${sectionHtml}
  <section>
    <h2>Sources</h2>
    <ol class="sources">${sourcesHtml}</ol>
  </section>
  <footer>Long Tail Scout — Coingecko + GeckoTerminal + Solana RPC. Not financial advice; it is a reading of the data at ${esc(report.generatedAt)}.</footer>
</div></body></html>`;
}
