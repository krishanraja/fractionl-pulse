// Which edge functions a set of changed files means must be deployed.
//
//   git diff --name-only BASE HEAD | node scripts/changed-functions.mjs
//
// A function is deployed when its own directory changed, or when it reaches a
// changed file under supabase/functions/_shared/ through any chain of imports.
// The earlier shell version looked for the changed file only in the function
// folders, so a change to outlier.ts deployed ingest-signals, which imports it,
// and left collect-trials, which reaches it through promoted.ts, on the old guard.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHARED = '_shared';
const IMPORT = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g;

/** Every local file reached from `entry`, entry included. `read` returns text, or null when absent. */
export function reach(entry, read) {
  const seen = new Set();
  const queue = [normalize(entry)];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    const text = read(file);
    if (text == null) continue;
    seen.add(file);
    for (const m of text.matchAll(IMPORT)) queue.push(normalize(join(dirname(file), m[1])));
  }
  return seen;
}

/** @param {string[]} changed paths relative to supabase/functions */
export function functionsToDeploy(changed, functions, read) {
  const files = changed.map((f) => normalize(f));
  return functions.filter((fn) => {
    if (files.some((f) => f.startsWith(`${fn}/`))) return true;
    const reached = reach(`${fn}/index.ts`, read);
    return files.some((f) => f.startsWith(`${SHARED}/`) && reached.has(f));
  }).sort();
}

export function repository(root) {
  return {
    functions: readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== SHARED).map((d) => d.name),
    read: (f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : null),
  };
}

if (process.argv[1] && basename(process.argv[1]) === 'changed-functions.mjs') {
  const { functions, read } = repository(join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'functions'));
  const changed = readFileSync(0, 'utf8').split('\n').map((l) => l.trim())
    .filter((l) => l.startsWith('supabase/functions/')).map((l) => l.slice('supabase/functions/'.length));
  console.log(functionsToDeploy(changed, functions, read).join(' '));
}
