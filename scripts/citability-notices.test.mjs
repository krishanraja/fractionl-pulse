import assert from 'node:assert/strict';
import { test } from 'node:test';
import { announce, transition } from './citability-notices.cjs';
import { recordedDay } from './citability-log.mjs';

const date = '2026-12-22';
const context = { repo: { owner: 'test', repo: 'local' }, serverUrl: 'https://example.invalid', runId: 9 };
const row = (day, score) => ({ date: day, score, gaps: score === 10 ? [] : ['input missing'] });
const summary = (previous = 10, score = 9.5, target = 30) => {
  const days = new Map([['2026-12-21', row('2026-12-21', previous)], [date, row(date, score)]]);
  return { date, streak_target_days: target, ...recordedDay(days, date), appended: false };
};

function fixture() {
  const threads = [], comments = [], bot = { login: 'github-actions[bot]' };
  const actions = [];
  const state = { fail: '' };
  const after = method => {
    actions.push(method);
    if (state.fail === method) {
      state.fail = '';
      throw new Error('reply lost after write');
    }
  };
  const issues = {
    listForRepo: async ({ labels, state }) => threads.filter(t => t.labels.includes(labels) && (state === 'all' || t.state === state)),
    listComments: async ({ issue_number }) => comments.filter(c => c.issue_number === issue_number),
    createLabel: async () => {},
    create: async detail => {
      const item = { ...detail, number: threads.length + 1, state: 'open', user: bot };
      threads.push(item);
      after(item.labels[0]);
      return { data: item };
    },
    createComment: async detail => {
      comments.push({ ...detail, user: bot });
      after('comment');
    },
  };
  const github = { rest: { issues }, paginate: (method, params) => method(params) };
  return { state, actions, threads, comments, issues, notify: data => announce(github, context, data) };
}

test('only the saved first score determines the event, even after a corrected diagnostic', () => {
  assert.equal(transition({ ...summary(), score: 10, appended: false }).kind, 'reset');
  assert.equal(transition({ ...summary(9.5, 10), score: 9 }).kind, 'start');
  assert.equal(transition(summary(10, 10, 2)).kind, 'target');
  assert.equal(transition(summary(10, 10)), null);
  assert.equal(transition(summary(9.5, 9.5)), null);
  assert.throws(() => transition({ ...summary(), recorded: null }), /Unverified/);
  assert.throws(() => transition({ ...summary(), date: '2026-12-20' }), /Unverified/);
  assert.throws(() => transition({ ...summary(), streak_days_at_10: 7 }), /Unverified/);
});

test('a repeated run only comments once for a new streak or target and skips ordinary days', async () => {
  for (const s of [summary(9.5, 10), summary(10, 10, 2)]) {
    const f = fixture();
    await f.notify(summary(9.5, 9.5));
    assert.deepEqual(f.actions, []);
    await f.notify(s);
    await f.notify({ ...s, appended: true });
    assert.deepEqual(f.actions, ['pulse-status', 'comment']);
    assert.match(f.comments[0].body, /pulse-citability:2026-12-22:(start|target)/);
  }
});

test('fallback first, delayed primary and closed receipts yield a single drop issue and notice', async () => {
  const f = fixture();
  const first = await f.notify({ ...summary(), appended: true });
  assert.equal(first.created, 1);
  f.threads[0].state = f.threads[1].state = 'closed';
  assert.equal((await f.notify(summary())).created, undefined);
  assert.deepEqual(f.actions, ['citability', 'pulse-status', 'comment']);
  assert.match(f.threads[0].body, /input missing/);
  assert.match(f.comments[0].body, /reset.*9\.5\/10/);
});

for (const fail of ['citability', 'pulse-status', 'comment']) {
  test(`recovery after losing the ${fail} response reads back each durable receipt`, async () => {
    const f = fixture();
    f.state.fail = fail;
    await assert.rejects(f.notify(summary()), /reply lost/);
    await f.notify(summary());
    await f.notify(summary());
    assert.deepEqual(f.actions, ['citability', 'pulse-status', 'comment']);
  });
}

test('an unreadable issue list stops the write and a lookalike user comment cannot suppress an alert', async () => {
  const f = fixture();
  const list = f.issues.listForRepo;
  f.issues.listForRepo = async () => { throw new Error('list failed'); };
  await assert.rejects(f.notify(summary()), /list failed/);
  assert.deepEqual(f.actions, []);
  f.issues.listForRepo = list;
  f.threads.push({ number: 4, labels: ['pulse-status'], state: 'open' });
  f.comments.push({ issue_number: 4, user: { login: 'reader' }, body: transition(summary()).marker });
  await f.notify(summary());
  assert.deepEqual(f.actions, ['citability', 'comment']);
});
