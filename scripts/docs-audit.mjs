import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve } from "node:path";

import { assertDiscovery } from "./agent-discovery.mjs";
import { TRACKED, VOTERS } from "../supabase/functions/_shared/source-health.ts";

const root = resolve(import.meta.dirname, "..");
// Every current guide is a Markdown file directly in docs/. Read the folder, so
// a new guide cannot miss these checks. Retired documents live in docs/history/.
const guides = readdirSync(resolve(root, "docs")).filter((name) => name.endsWith(".md")).sort().map((name) => `docs/${name}`);
const documentationFiles = ["README.md", ...guides, "public/llms.txt"];

const failures = [];
const contentByFile = new Map();

for (const relativePath of documentationFiles) {
  const absolutePath = resolve(root, relativePath);
  if (!existsSync(absolutePath)) {
    failures.push(`${relativePath}: missing required documentation file`);
    continue;
  }

  const content = readFileSync(absolutePath, "utf8").replaceAll("\r\n", "\n");
  contentByFile.set(relativePath, content);

  if (extname(relativePath) === ".md") {
    const linkPattern = /\[[^\]]+\]\(([^)]+)\)/g;
    for (const match of content.matchAll(linkPattern)) {
      const target = match[1].trim().replace(/^<|>$/g, "").split("#", 1)[0];
      if (!target || /^(?:https?:|mailto:)/i.test(target)) continue;
      const targetPath = resolve(dirname(absolutePath), decodeURIComponent(target));
      if (!existsSync(targetPath)) {
        failures.push(`${relativePath}: broken relative link ${match[1]}`);
      }
    }
  }
}

// A newcomer finds the guides through these two indexes. Each must link to every
// current guide, and to nothing in docs/history/ except the log itself.
const indexes = [
  ["README.md", "## Documentation map"],
  ["docs/DOCUMENTATION_GOVERNANCE.md", "## Document ownership map"],
];
for (const [relativePath, heading] of indexes) {
  const section = (contentByFile.get(relativePath) ?? "").split(`\n${heading}\n`)[1]?.split("\n## ")[0];
  if (section === undefined) {
    failures.push(`${relativePath}: missing "${heading}"`);
    continue;
  }
  const base = dirname(resolve(root, relativePath));
  const linked = new Set([...section.matchAll(/\]\(([^)#\s]+)/g)].filter(([, target]) => !/^[a-z]+:/i.test(target))
    .map(([, target]) => relative(root, resolve(base, target)).replaceAll("\\", "/")));
  for (const guide of guides) {
    if (guide !== relativePath && !linked.has(guide)) failures.push(`${relativePath}: "${heading.slice(3)}" does not link to ${guide}`);
  }
  for (const target of linked) {
    if (target.startsWith("docs/history/") && target !== "docs/history/LOG.md") failures.push(`${relativePath}: "${heading.slice(3)}" links to the retired ${target}`);
  }
}

const staleClaims = [
  [/composite settles weekly/i, "stale weekly-settle claim"],
  [/latest weekly score/i, "stale weekly-score claim"],
  [/react-router-dom`? v6/i, "stale router version"],
  [/supply_score numeric\(5,2\) NOT NULL/i, "stale non-null supply schema"],
  [/US coverage is primary and UK coverage secondary/i, "unsupported UK benchmark claim"],
  [/pulse-daily-redeploy[^\n]*(?:pings|refreshes daily)/i, "unverified production redeploy cron claim"],
];

for (const [relativePath, content] of contentByFile) {
  for (const [pattern, label] of staleClaims) {
    if (pattern.test(content)) failures.push(`${relativePath}: ${label}`);
  }
}

let truth;
try {
  truth = JSON.parse(readFileSync(resolve(root, "public/product-truth.json"), "utf8"));
} catch (error) {
  failures.push(`public/product-truth.json: invalid JSON (${error.message})`);
}

if (truth) {
  const requiredTopLevel = [
    "schema_version",
    "content_version",
    "last_reconciled",
    "product",
    "strategy",
    "coverage",
    "offers",
    "api",
    "live_product",
    "production_snapshot",
    "not_live",
    "commercial_operations",
    "do_not_say",
  ];
  for (const key of requiredTopLevel) {
    if (!(key in truth)) failures.push(`public/product-truth.json: missing ${key}`);
  }

  // The counts are read from the code, so a change of inputs cannot leave the
  // published number behind (it said 20 for eight weeks after the seam).
  const composite = [...VOTERS].sort();
  const tracked = TRACKED.length;
  if (truth.coverage?.tracked_inputs !== tracked) failures.push(`public/product-truth.json: tracked_inputs must be ${tracked}, the tracked source list`);
  if (truth.coverage?.composite_inputs !== composite.length) failures.push(`public/product-truth.json: composite_inputs must be ${composite.length}`);
  if ([...(truth.coverage?.composite_inputs_from_2026_10_26 || [])].sort().join() !== composite.join()) failures.push("public/product-truth.json: the composite input list does not match the method code");
  if (truth.coverage?.roles?.length !== 6) failures.push("public/product-truth.json: exactly six role-demand lanes are supported");
  if (!truth.strategy?.primary_paying_icp) failures.push("public/product-truth.json: primary paying ICP is missing");
  if (truth.offers?.public_instrument?.price !== "£0") failures.push("public/product-truth.json: public instrument price drift");
  if (truth.offers?.founding_benchmark_partner?.price !== "£1,500 for 90 days") failures.push("public/product-truth.json: founding pilot price drift");
  if (!truth.commercial_operations?.agent_requires_separate_authority_for?.includes("sending")) {
    failures.push("public/product-truth.json: autonomous sending boundary is missing");
  }
}

try {
  const plugin = JSON.parse(readFileSync(resolve(root, "public/.well-known/ai-plugin.json"), "utf8"));
  const spec = JSON.parse(readFileSync(resolve(root, "public/openapi.json"), "utf8"));
  assertDiscovery({ manifest: plugin, truth, map: contentByFile.get("public/llms.txt"), spec });
  if (!/\bTen inputs, one vote each\b/.test(plugin.description_for_model)) failures.push("public/.well-known/ai-plugin.json: the number of inputs is out of date");
} catch (error) {
  failures.push(`Public REST discovery failed (${error.message})`);
}

if (failures.length > 0) {
  console.error("Documentation audit failed:\n");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Documentation audit passed: ${documentationFiles.length} files, relative links, both document indexes, machine contracts, and stale-claim guards.`);
