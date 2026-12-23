// actions/github-script runs under its own Node version. Keep this adapter
// dependency-free. Only retry reads. A write may have reached GitHub even
// when its response did not reach us.
const { setTimeout: delay } = require('node:timers/promises');

const bot = item => item?.user?.login === 'github-actions[bot]';
const marked = (item, marker) => bot(item) && item.body?.includes(marker);
const tagged = (issue, label) => issue?.labels?.some(l => l.name === label);
const options = () => ({ request: { signal: AbortSignal.timeout(12000) } });
const issueId = value => Number.isSafeInteger(value) && value > 0;

function issueBook({ github, context, core, wait = delay }) {
  const { owner, repo } = context.repo;
  const api = github.rest.issues;
  const scope = { owner, repo };
  let remaining = 45000;

  async function read(operation) {
    for (const pause of [1000, 3000, 9000, null]) {
      try { return await operation(); }
      catch (e) {
        const status = e.status ?? e.response?.status;
        const retry = e.response?.headers?.['retry-after'];
        const transient = [408, 429, 500, 502, 503, 504].includes(status) ||
          (!status && (['AbortError', 'TimeoutError'].includes(e.name) ||
            ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'].includes(e.code ?? e.cause?.code)));
        const ms = retry == null ? pause : Math.max(pause, Number(retry) * 1000);
        if (!transient || !pause || !Number.isFinite(ms) || ms > 15000 || ms > remaining) throw e;
        remaining -= ms;
        core.warning(`GitHub read ${status || 'interrupted'}. Checking again in ${ms / 1000}s.`);
        await wait(ms);
      }
    }
  }

  async function pages(method, params) {
    const result = await read(() => github.paginate(method, { ...scope, ...params, per_page: 100, ...options() }));
    if (!Array.isArray(result)) throw new Error('Missing GitHub list');
    return result;
  }
  async function list(label) {
    const rows = await pages(api.listForRepo, { labels: label, state: 'open' });
    if (rows.some(i => !issueId(i?.number) || !i.user?.login || typeof i.title !== 'string' ||
        i.state !== 'open' || !tagged(i, label))) throw new Error(`Unverified issue list for ${label}`);
    return rows.filter(i => !i.pull_request);
  }
  async function get(number, label) {
    const { data: i } = await read(() => api.get({ ...scope, issue_number: number, ...options() }));
    if (!bot(i) || !tagged(i, label) || i.number !== number || i.pull_request) throw new Error(`Unverified issue #${number}`);
    return i;
  }

  // A second POST is never the way to find out if the first one succeeded.
  async function write(send, receipt) {
    let sent, failure;
    try { sent = await send(); }
    catch (e) { failure = e; }
    const verified = await receipt(sent?.data);
    if (!verified) throw new Error(`GitHub did not confirm a write (${failure?.status || 'check the issue'}).`);
    if (failure) core.warning('GitHub write response lost. Verified the result by reading it back.');
    return verified;
  }
  async function ensureLabel(name, color) {
    const found = async () => {
      try { return (await read(() => api.getLabel({ ...scope, name, ...options() }))).data?.name === name; }
      catch (e) { if (e.status === 404) return false; throw e; }
    };
    if (!await found()) await write(() => api.createLabel({ ...scope, name, color, ...options() }), found);
  }
  async function create(label, color, title, body) {
    await ensureLabel(label, color);
    return write(() => api.create({ ...scope, labels: [label], assignees: ['krishanraja'], title, body, ...options() }),
      async sent => {
        let number = sent?.number;
        if (!issueId(number)) {
          const matches = (await list(label)).filter(i => bot(i) && i.title === title && i.body === body);
          if (matches.length !== 1) return false;
          number = matches[0].number;
        }
        const i = await get(number, label);
        return i.state === 'open' && i.title === title && i.body === body &&
          i.assignees?.some(a => a.login === 'krishanraja') && i;
      });
  }
  async function update(label, issue, change) {
    const { number } = issue;
    const current = await get(number, label);
    const matches = item => Object.entries(change).every(([k, v]) => item[k] === v);
    if (matches(current) && current.state === (change.state || 'open')) return current;
    if (current.state !== 'open' || current.title !== issue.title || current.body !== issue.body) {
      throw new Error(`Issue #${number} changed during the check`);
    }
    return write(() => api.update({ ...scope, issue_number: number, ...change, ...options() }), async () => {
      const i = await get(number, label);
      return matches(i) && i.state === (change.state || 'open') && i;
    });
  }
  async function comment(issue, date, marker, text) {
    const params = { issue_number: issue.number };
    const exists = async () => (await pages(api.listComments, { ...params, since: date + 'T00:00:00Z' }))
      .some(c => marked(c, marker));
    if (marked(issue, marker) || await exists()) return;
    await write(() => api.createComment({ ...scope, ...params, body: marker + '\n' + text, ...options() }), exists);
  }
  async function pin(issue) {
    const pinned = async () => {
      const data = await read(() => github.graphql(`query($owner: String!, $repo: String!) {
        repository(owner: $owner, name: $repo) { pinnedIssues(first: 3) { nodes { issue { number } } } }
      }`, { ...scope, ...options() }));
      const pins = data?.repository?.pinnedIssues?.nodes;
      if (!Array.isArray(pins)) throw new Error('Unable to verify pinned issues');
      return pins.some(p => p?.issue?.number === issue.number);
    };
    if (!await pinned()) {
      await write(() => github.graphql('mutation($id: ID!) { pinIssue(input: { issueId: $id }) { issue { number } } }',
        { id: issue.node_id, ...options() }), pinned);
    }
  }
  return { list, create, update, comment, pin };
}

module.exports = { bot, issueBook };
