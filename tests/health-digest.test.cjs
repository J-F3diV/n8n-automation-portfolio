// Offline checks for cases/n8n-execution-health-digest. Runs the exported Code in node:vm with
// small mocks of $() and $execution. End-to-end evidence on a real n8n lives in tests/e2e-n8n.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '..', 'cases/n8n-execution-health-digest/workflow.json');
const raw = fs.readFileSync(file, 'utf8');
const wf = JSON.parse(raw);
const byName = (name) => wf.nodes.find((n) => n.name === name);

const NOW = Date.parse('2026-12-06T08:00:00Z');
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const baseConfig = { n8nBaseUrl: 'https://n8n.example.test/', instanceName: 'Demo', lookbackHours: 24, stuckAfterMinutes: 60, maxListedItems: 10, onlyNotifyOnIssues: true };

function digest({ config = {}, failedPages = [[]], runningPages = [[]], workflows = [], executionId = 'self' } = {}) {
  const code = byName('Build health digest').parameters.jsCode;
  const items = {
    Config: [{ json: { ...baseConfig, ...config } }],
    'Fetch failed executions': failedPages.map((data) => ({ json: { data, nextCursor: null } })),
    'Fetch running executions': runningPages.map((data) => ({ json: { data, nextCursor: null } })),
    'Get workflow names': workflows.map((w) => ({ json: w })),
  };
  const RealDate = Date;
  class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } }
  const out = vm.runInNewContext(`(function(){${code}\n})()`, {
    $: (name) => { assert.ok(items[name], `unexpected node reference ${name}`); return { all: () => structuredClone(items[name]), first: () => structuredClone(items[name][0]) }; },
    $execution: { id: executionId },
    Date: FixedDate,
  }, { timeout: 1000 });
  return JSON.parse(JSON.stringify(out[0].json));
}

const ex = (id, workflowId, minAgo) => ({ id, workflowId, startedAt: ago(minAgo), status: 'error' });

test('groups failures per workflow inside the window and links the latest run', () => {
  const d = digest({
    failedPages: [[ex('3', 'wA', 10), ex('2', 'wA', 20), ex('9', 'wB', 5)], [ex('1', 'wA', 30), ex('0', 'wA', 60 * 25)]],
    workflows: [{ id: 'wA', name: 'Invoice sync' }, { id: 'wB', name: 'CRM export' }],
  });
  assert.equal(d.failedCount, 4, 'the 25 h old failure is outside the window');
  assert.deepEqual(d.failingWorkflows.map((g) => [g.name, g.failures, g.latestExecutionId]), [['Invoice sync', 3, '3'], ['CRM export', 1, '9']]);
  assert.match(d.text, /Invoice sync: 3 failure\(s\).*https:\/\/n8n\.example\.test\/workflow\/wA\/executions\/3/);
  assert.equal(d.shouldNotify, true);
});

test('duplicate items across pages are counted once', () => {
  const d = digest({ failedPages: [[ex('5', 'wA', 1)], [ex('5', 'wA', 1)]] });
  assert.equal(d.failedCount, 1);
});

test('stuck list uses the threshold, sorts oldest first and never includes the digest itself', () => {
  const d = digest({
    runningPages: [[{ id: 'self', workflowId: 'wD', startedAt: ago(500) }, { id: 'r1', workflowId: 'wC', startedAt: ago(61) }, { id: 'r2', workflowId: 'wC', startedAt: ago(300) }, { id: 'r3', workflowId: 'wC', startedAt: ago(59) }]],
    workflows: [{ id: 'wC', name: 'Report builder' }],
    executionId: 'self',
  });
  assert.deepEqual(d.stuckExecutions.map((e) => e.executionId), ['r2', 'r1']);
  assert.equal(d.stuckExecutions[0].runningMinutes, 300);
  assert.match(d.text, /Running longer than 60 min: 2/);
});

test('quiet day: nothing to send unless onlyNotifyOnIssues is false', () => {
  assert.equal(digest().shouldNotify, false);
  const always = digest({ config: { onlyNotifyOnIssues: false } });
  assert.equal(always.shouldNotify, true);
  assert.match(always.text, /No failed executions/);
});

test('long lists are truncated to maxListedItems with a remainder line', () => {
  const failed = Array.from({ length: 15 }, (_, i) => ex(String(i), `w${i}`, i + 1));
  const d = digest({ config: { maxListedItems: 3 }, failedPages: [failed] });
  assert.equal(d.text.split('\n').filter((l) => /^- Workflow w\d+:/.test(l)).length, 3);
  assert.match(d.text, /\.\.\.and 12 more workflow\(s\)/);
  assert.equal(d.failingWorkflows.length, 15, 'structured output keeps everything');
});

test('unknown workflow names fall back to the id; invalid config fails loudly', () => {
  assert.match(digest({ failedPages: [[ex('1', 'zz', 1)]] }).text, /Workflow zz: 1 failure/);
  assert.throws(() => digest({ config: { lookbackHours: 0 } }), /lookbackHours/);
  assert.throws(() => digest({ config: { stuckAfterMinutes: 'abc' } }), /stuckAfterMinutes/);
});

test('template hygiene: inactive, no credentials or secrets, required notes, readable graph', () => {
  assert.equal(wf.active, false);
  assert.deepEqual(wf.pinData, {});
  assert.ok(wf.nodes.every((n) => !n.credentials), 'credentials are selected by the user after import');
  assert.doesNotMatch(raw, /X-N8N-API-KEY|n8n_api_[a-z0-9]{8}|Bearer\s+[A-Za-z0-9]/i);
  assert.doesNotMatch(raw, /@(?!example\.)[a-z0-9-]+\.[a-z]{2,}/i, 'no real e-mail addresses');

  const notes = wf.nodes.filter((n) => n.type === 'n8n-nodes-base.stickyNote');
  const overview = notes.find((n) => n.name === 'Overview').parameters.content;
  for (const h of ['### How it works', '### Setup', '### Customization']) assert.ok(overview.includes(h), h);
  const words = overview.split(/\s+/).length;
  assert.ok(words >= 100 && words <= 300, `overview has ${words} words`);
  assert.ok(notes.filter((n) => n.parameters.color === 7).length >= 3, 'section notes');
  for (const n of notes.filter((n) => n.parameters.color === 7)) assert.ok(n.parameters.content.split(/\s+/).length < 50, n.name);

  const order = ['Every day at 08:00', 'Config', 'Fetch failed executions', 'Fetch running executions', 'Get workflow names', 'Build health digest', 'Anything to report?'];
  for (let i = 0; i < order.length - 1; i++) assert.equal(wf.connections[order[i]].main[0][0].node, order[i + 1]);
  assert.equal(wf.connections['Anything to report?'].main[0][0].node, 'Send digest to chat webhook');
  assert.equal(wf.connections['Anything to report?'].main[1][0].node, 'Quiet day, nothing sent');
  for (const name of ['Fetch running executions', 'Get workflow names']) assert.equal(byName(name).executeOnce, true, name);
  for (const name of ['Fetch failed executions', 'Fetch running executions']) {
    const p = byName(name).parameters;
    assert.equal(p.nodeCredentialType, 'n8nApi');
    assert.equal(p.options.pagination.pagination.maxRequests, 20);
  }
});
