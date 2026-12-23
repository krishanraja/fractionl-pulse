import assert from 'node:assert/strict';
const bot = { login: 'github-actions[bot]' };
const stateLabel = 'pulse-status';

export const http = (status, retry) => Object.assign(new Error('fixture'), {
  status, response: { headers: retry ? { 'retry-after': retry } : {} },
});

// In-memory Issues and GraphQL host. Responses are copies. A simulated
// write can succeed on the server and then lose its acknowledgement.
export function host() {
  const threads = [], comments = [], pinned = new Set(), labels = new Set();
  const writes = [], reads = [], errors = [], waits = [], outputs = [], failed = [];
  const faults = { before() {}, after() {} };
  const receive = (kind, tag) => {
    reads.push({ kind, tag });
    faults.before(kind, tag);
  };
  const sent = (kind, tag, row) => {
    writes.push({ kind, tag });
    faults.after(kind, tag);
    return { data: structuredClone(row) };
  };
  const byNumber = n => threads.find(t => t.number === n);
  const tag = n => byNumber(n).labels[0].name;
  const add = (label, title, body, extra = {}) => {
    const number = threads.length + 1;
    labels.add(label);
    const row = { number, node_id: 'node' + number, state: 'open', user: bot, labels: [{ name: label }],
      title, body, assignees: [{ login: 'krishanraja' }], ...extra };
    threads.push(row);
    return row;
  };
  const all = label => threads.filter(t => t.labels.some(l => l.name === label));
  const issues = {
    listForRepo() {}, listComments() {},
    async get({ issue_number: n }) { receive('get', tag(n)); return { data: structuredClone(byNumber(n)) }; },
    async getLabel({ name }) { receive('label', name); if (!labels.has(name)) throw http(404); return { data: { name } }; },
    async createLabel({ name }) { labels.add(name); return sent('label', name, { name }); },
    async create({ labels: [label], title, body }) { return sent('create', label, add(label, title, body)); },
    async update({ issue_number: n, request, owner, repo, ...change }) {
      const row = byNumber(n);
      Object.assign(row, change);
      return sent(change.state ? 'close' : 'edit', tag(n), row);
    },
    async createComment({ issue_number: n, body }) {
      const row = { issue_number: n, body, user: bot };
      comments.push(row);
      return sent('comment', tag(n), row);
    },
  };
  const github = {
    rest: { issues },
    async paginate(method, params) {
      assert.equal(params.per_page, 100);
      if (method === issues.listComments) {
        receive('comments', tag(params.issue_number));
        return structuredClone(comments.filter(c => c.issue_number === params.issue_number));
      }
      assert.equal(method, issues.listForRepo);
      receive('list', params.labels);
      return structuredClone(all(params.labels).filter(t => t.state === params.state));
    },
    async graphql(query, { id }) {
      if (query.startsWith('query')) {
        receive('pin');
        return { repository: { pinnedIssues: { nodes: [...pinned].map(number => ({ issue: { number } })) } } };
      }
      const row = threads.find(i => i.node_id === id);
      pinned.add(row.number);
      return sent('pin', stateLabel, row);
    },
  };
  const context = { repo: { owner: 'test', repo: 'pulse' }, serverUrl: 'https://example.invalid', runId: 18 };
  const core = { info() {}, error: s => errors.push(s), warning() {}, setOutput: (k, v) => outputs.push([k, v]), setFailed: s => failed.push(s) };
  const API = { context, core, github, wait: async ms => waits.push(ms) };
  return { API, add, all, comments, threads, reads, writes, waits, outputs, failed, errors, faults, pinned };
}
