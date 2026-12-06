// Creates owner + API key on the local test instance, prints JSON {apiKey, cookie}.
import fs from 'node:fs';
const B = process.env.N8N_URL || 'http://127.0.0.1:5679';
const STATE = process.env.E2E_DIR || '/tmp/n8n-e2e';
fs.mkdirSync(STATE, { recursive: true });
const owner = { email: 'owner@example.test', firstName: 'Test', lastName: 'Owner', password: 'Test-Owner-12345' };
// /healthz answers before the REST and public API routes are mounted; wait for them.
for (let i = 0; ; i++) {
  const s = await fetch(B + '/api/v1/workflows').then((r) => r.status).catch(() => 0);
  if (s === 401) break;
  if (i > 120) throw new Error('n8n public API did not become ready (last status ' + s + ')');
  await new Promise((r) => setTimeout(r, 1000));
}
async function j(r) { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } }
let r = await fetch(B + '/rest/owner/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(owner) });
console.error('owner/setup', r.status);
r = await fetch(B + '/rest/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ emailOrLdapLoginId: owner.email, email: owner.email, password: owner.password }) });
const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
console.error('login', r.status, cookie ? 'cookie ok' : 'no cookie');
const scopesRes = await fetch(B + '/rest/api-keys/scopes', { headers: { cookie } });
const scopesBody = await j(scopesRes);
const scopes = Array.isArray(scopesBody?.data) ? scopesBody.data : [];
console.error('scopes', scopesRes.status, scopes.length);
r = await fetch(B + '/rest/api-keys', { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ label: 'template-test', expiresAt: null, scopes }) });
const k = await j(r);
console.error('api-keys', r.status, typeof k === 'string' ? k.slice(0, 300) : Object.keys(k.data || k));
const apiKey = k?.data?.rawApiKey || k?.data?.apiKey;
fs.writeFileSync(`${STATE}/session.json`, JSON.stringify({ apiKey, cookie }));
console.log(apiKey ? 'API key ready' : 'NO API KEY');
