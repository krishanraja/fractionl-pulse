// Run manually with Node 24. Always regenerates a closed simulation locally.
// No arguments, partner files, databases, prompts, network or production flag.
import { scenario, policy, selections } from './fixtures.mjs';
import { evaluate, reviewSession } from './compare.mjs';
import { pathToFileURL } from 'node:url';

export const cases = ['current', 'corrected', 'stale', 'missing', 'withdrawn', 'empty', 'offline'];
export async function project(name) {
  const session = reviewSession(policy);
  await session.load(() => {
    if (name === 'offline') throw new Error('Simulated outage');
    return scenario(name);
  });
  return Object.fromEntries(Object.keys(selections).map(key => [key, session.read(key)]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 2) throw new Error('Only the built-in synthetic exercise is supported');
  const sequence = [];
  for (const name of cases) {
    const output = await project(name);
    sequence.push({
      sample: name,
      internal: name === 'offline' ? { status: 'unavailable' } : evaluate(scenario(name), policy).audit,
      reports: output,
    });
  }
  console.log(JSON.stringify({ synthetic: true, eligibleForRelease: false, sequence }, null, 2));
}
