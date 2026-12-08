#!/usr/bin/env node
// Long Tail Scout — CLI.
//   node cli.mjs BONK
//   node cli.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --days 30
//   node cli.mjs JUP --json

import fs from "node:fs";
import path from "node:path";
import { diligence } from "./src/agent.mjs";
import { toHtml, toMarkdown } from "./src/render.mjs";

const args = process.argv.slice(2);
if (!args.length || args.includes("-h") || args.includes("--help")) {
  console.log(`Long Tail Scout

Usage:
  node cli.mjs <symbol|name|solana-mint> [--days 30|90|365] [--json] [--out DIR]

Examples:
  node cli.mjs BONK
  node cli.mjs JUP --days 30
  node cli.mjs DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --out reports
`);
  process.exit(0);
}

const query = args[0];
const days = Number((args[args.indexOf("--days") + 1] || 90)) || 90;
const wantJson = args.includes("--json");
const outIdx = args.indexOf("--out");
const outDir = outIdx >= 0 ? args[outIdx + 1] : "reports";

const report = await diligence(query, { days });

if (wantJson) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

if (!report.ok) {
  console.error(`✗ ${report.error}`);
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
const base = `${report.resolved.symbol.toLowerCase()}-${new Date().toISOString().slice(0, 10)}`;
const htmlPath = path.join(outDir, `${base}.html`);
const mdPath = path.join(outDir, `${base}.md`);
const jsonPath = path.join(outDir, `${base}.json`);

fs.writeFileSync(htmlPath, toHtml(report));
fs.writeFileSync(mdPath, toMarkdown(report));
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

const v = report.verdict;
console.log(`\n${report.resolved.symbol} — ${report.resolved.name}`);
console.log(`verdict: ${v.label} (${v.score}/100, ${v.flags} flags)`);
for (const s of report.sections) {
  console.log(`\n[${s.title}]`);
  for (const m of s.metrics || []) console.log(`  ${m.label.padEnd(28)} ${m.formatted}`);
  for (const f of s.flags || []) console.log(`  ! ${f.severity}: ${f.text}`);
}
if (report.warnings.length) console.log(`\nwarnings: ${report.warnings.join(" | ")}`);
console.log(`\nsources: ${report.sources.length} calls`);
console.log(`written: ${htmlPath}\n         ${mdPath}\n         ${jsonPath}`);
