// Creates synthetic failing/hanging workflows, triggers them, creates n8nApi credential.
import fs from 'node:fs';
const B = process.env.N8N_URL || 'http://127.0.0.1:5679';
const STATE = process.env.E2E_DIR || '/tmp/n8n-e2e';
fs.mkdirSync(STATE, { recursive: true });
const { apiKey } = JSON.parse(fs.readFileSync(`${STATE}/session.json`, 'utf8'));
const H = { 'content-type': 'application/json', 'X-N8N-API-KEY': apiKey };
async function api(method, path, body) {
  const r = await fetch(B + '/api/v1' + path, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 400)}`);
  return t ? JSON.parse(t) : {};
}
const webhook = (path) => ({ parameters: { httpMethod: 'POST', path, responseMode: 'onReceived', options: {} }, name: 'Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0], webhookId: path });
function wf(name, path, second) {
  return { name, nodes: [webhook(path), { ...second, position: [240, 0] }], connections: { Webhook: { main: [[{ node: second.name, type: 'main', index: 0 }]] } }, settings: { executionOrder: 'v1' } };
}
const fail = { parameters: { jsCode: "throw new Error('Synthetic failure for template test');" }, name: 'Fail on purpose', type: 'n8n-nodes-base.code', typeVersion: 2 };
const hang = { parameters: { url: 'http://127.0.0.1:8799/slow', options: { timeout: 900000 } }, name: 'Call slow endpoint', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2 };

const created = {};
for (const [name, path, node, calls] of [
  ['Test: invoice sync (fails)', 'tpl-fail-a', fail, 3],
  ['Test: CRM export (fails)', 'tpl-fail-b', fail, 1],
  ['Test: report builder (hangs)', 'tpl-hang', hang, 1],
]) {
  const w = await api('POST', '/workflows', wf(name, path, node));
  await api('POST', `/workflows/${w.id}/activate`);
  created[name] = w.id;
  for (let i = 0; i < calls; i++) {
    // A freshly activated webhook can answer 404 for a moment; retry until it is registered.
    let status = 0;
    for (let attempt = 0; attempt < 20 && status !== 200; attempt++) {
      if (attempt) await new Promise((s) => setTimeout(s, 500));
      status = (await fetch(`${B}/webhook/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"synthetic":true}' })).status;
    }
    if (status !== 200) throw new Error(`${path}: webhook never became available (last status ${status})`);
    console.log(name, 'call', i + 1, status);
  }
}
const cred = await api('POST', '/credentials', { name: 'n8n account', type: 'n8nApi', data: { apiKey, baseUrl: `${B}/api/v1` } });
created.credentialId = cred.id;
fs.writeFileSync(`${STATE}/fixtures.json`, JSON.stringify(created, null, 2));
await new Promise((r) => setTimeout(r, 3000));
for (const s of ['error', 'running']) {
  const r = await api('GET', `/executions?status=${s}&limit=50`);
  console.log(s, r.data.length, r.data.map((e) => `${e.id}:${e.workflowId}:${e.status}`).join(' '));
}
console.log(JSON.stringify(created));
