// Runs an imported workflow exactly like the editor's "Execute workflow" button, then reports the result.
import fs from 'node:fs';
const [wfId] = process.argv.slice(2);
const B = process.env.N8N_URL || 'http://127.0.0.1:5679';
const STATE = process.env.E2E_DIR || '/tmp/n8n-e2e';
fs.mkdirSync(STATE, { recursive: true });
const { apiKey, cookie } = JSON.parse(fs.readFileSync(`${STATE}/session.json`, 'utf8'));
let r = await fetch(`${B}/rest/workflows/${wfId}/run`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ triggerToStartFrom: { name: 'Every day at 08:00' } }) });
const started = await r.json();
const executionId = started?.data?.executionId;
if (!executionId) { console.log('RUN FAILED', r.status, JSON.stringify(started).slice(0, 500)); process.exit(1); }
let ex;
for (let i = 0; i < 60; i++) {
  await new Promise((s) => setTimeout(s, 1000));
  ex = await (await fetch(`${B}/api/v1/executions/${executionId}?includeData=true`, { headers: { 'X-N8N-API-KEY': apiKey } })).json();
  if (ex.finished || ['success', 'error', 'crashed', 'canceled'].includes(ex.status)) break;
}
const rd = ex.data?.resultData || {};
const run = rd.runData || {};
const out = (name) => run[name]?.[0]?.data?.main?.flat().filter(Boolean).map((i) => i.json) ?? null;
const summary = {
  executionId, status: ex.status, lastNodeExecuted: rd.lastNodeExecuted,
  error: rd.error ? { message: rd.error.message, node: rd.error.node?.name } : null,
  nodesRun: Object.keys(run),
  pages: { failed: out('Fetch failed executions')?.length, running: out('Fetch running executions')?.length, workflows: out('Get workflow names')?.length },
  digest: out('Build health digest')?.[0] ?? null,
  sendTries: run['Send digest to chat webhook']?.length ?? 0,
};
console.log(JSON.stringify(summary, null, 2));
