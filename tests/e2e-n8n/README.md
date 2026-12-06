# End-to-end harness: n8n health digest on a real n8n

This is how `cases/n8n-execution-health-digest` was verified on **n8n 2.49.8** (2026-12-06). It runs against a throwaway local n8n, never against a real instance. It runs automatically in GitHub Actions (`.github/workflows/e2e-n8n.yml`, official `n8nio/n8n` image) on changes to the template or harness, weekly, and on demand. The steps below reproduce it locally.

## 1. Start a disposable n8n and the local receiver

```sh
mkdir -p /tmp/n8n-e2e/app && cd /tmp/n8n-e2e/app
npm init -y && npm install n8n@2.49.8 --omit=dev --ignore-scripts   # Kafka native build is not needed
npm rebuild sqlite3 isolated-vm
export N8N_BIN=$PWD/node_modules/.bin/n8n N8N_USER_FOLDER=/tmp/n8n-e2e/data
N8N_PORT=5679 N8N_RUNNERS_BROKER_PORT=5691 N8N_LISTEN_ADDRESS=127.0.0.1 N8N_SECURE_COOKIE=false \
  N8N_DIAGNOSTICS_ENABLED=false "$N8N_BIN" start &
node <repo>/tests/e2e-n8n/mock.cjs &     # 127.0.0.1:8799: /hook receiver, /slow never answers in time
```

Use a separate task-runner broker port (5691): the broker defaults to 5679.

## 2. Owner, API key, fixtures

From the repository root:

```sh
node tests/e2e-n8n/setup.mjs      # owner@example.test + API key -> /tmp/n8n-e2e/session.json
node tests/e2e-n8n/fixtures.mjs   # 2 failing + 1 hanging synthetic workflows, n8nApi credential
```

`setup.mjs` waits until the public API is mounted (`/healthz` answers earlier); `fixtures.mjs` retries webhook calls until freshly activated workflows are registered. Use a fresh `N8N_USER_FOLDER` per run: `setup.mjs` creates the owner once.

## 3. Run scenarios

All CI scenarios with assertions in one go:

```sh
N8N_URL=http://127.0.0.1:5679 bash tests/e2e-n8n/ci.sh
```

Or single cases:

```sh
tests/e2e-n8n/run_case.sh issues tplCase001 "{'stuckAfterMinutes': 0.5}"
tests/e2e-n8n/run_case.sh quiet  tplCase002 "{'lookbackHours': 0.0005, 'stuckAfterMinutes': 600}"
curl -s 127.0.0.1:8799/hooks     # what the "chat" received; /reset clears, /fail-on makes /hook return 500
```

`run_case.sh` copies the exact `workflow.json`, applies only the documented setup (credential selection and Config values), imports it with `n8n import:workflow` and starts it through `POST /rest/workflows/:id/run`, the endpoint behind the editor's **Execute workflow** button. `run.mjs` waits for the execution and prints status, executed nodes, API page counts and the digest. Workflow IDs must be 16 characters and unique per run.

The scenario table and results are in the case README.
