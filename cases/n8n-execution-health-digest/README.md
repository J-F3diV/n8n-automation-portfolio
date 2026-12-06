# Daily n8n health digest: failed and stuck executions

A template for people who operate an n8n instance. Once a day it asks the n8n public API what went wrong and posts one short message to a chat webhook:

- **Failed executions** inside a lookback window, grouped by workflow, with a link to the latest failed run.
- **Executions stuck in `running`** longer than a threshold. These are typical after a crash, a container restart or an HTTP call that never returns, and they are easy to miss because they never turn red.
- **Quiet days stay quiet.** No message when nothing needs attention (configurable).

Import file: [`workflow.json`](workflow.json). It is exported inactive and contains no credentials.

```
Every day at 08:00 -> Config -> Fetch failed executions -> Fetch running executions
  -> Get workflow names -> Build health digest -> Anything to report?
       true  -> Send digest to chat webhook
       false -> Quiet day, nothing sent
```

## Setup

1. In n8n: **Settings > n8n API > Create an API key**. Then create an **n8n API** credential with that key and the base URL `https://your-n8n-host/api/v1`.
2. Select that credential in **Fetch failed executions**, **Fetch running executions** and **Get workflow names**.
3. Edit **Config**:

| Field | Meaning | Default |
|---|---|---|
| `n8nBaseUrl` | Your instance URL **without** `/api/v1`; used for API calls and execution links | `https://n8n.example.com` |
| `instanceName` | Label in the message header | `Production n8n` |
| `lookbackHours` | Failed executions newer than this are counted | `24` |
| `stuckAfterMinutes` | A `running` execution older than this is reported | `60` |
| `maxListedItems` | Max workflows / executions listed per section | `10` |
| `notifyWebhookUrl` | Incoming webhook of your chat | placeholder |
| `webhookTextField` | JSON field for the text: `text` (Slack, Mattermost, Google Chat) or `content` (Discord) | `text` |
| `onlyNotifyOnIssues` | `false` sends an "all clear" message on quiet days too | `true` |

4. Run the workflow once with **Execute workflow**, check the message, then activate it. Change the schedule in the trigger if 08:00 does not suit you.

Example message (from the local test run below):

```
n8n health digest for Production n8n (last 24 h)
Failed executions: 4 in 2 workflow(s)
- Test: invoice sync (fails): 3 failure(s), latest 2026-12-06T21:25:06.651Z - http://127.0.0.1:5679/workflow/XEqtAFzgVNJKstEx/executions/3
- Test: CRM export (fails): 1 failure(s), latest 2026-12-06T21:25:06.671Z - http://127.0.0.1:5679/workflow/u558yLiyU2AL0Tst/executions/4
Running longer than 0.5 min: 1
- Test: report builder (hangs): running for 1 min - http://127.0.0.1:5679/workflow/3MbqqxJar9xi4GUA/executions/5
```

## How it works

- Both API calls use `GET /api/v1/executions` with cursor pagination (100 per page). The failed-executions call stops as soon as a page reaches executions older than the lookback window, so a busy instance does not download its whole history. Both calls stop after 20 pages.
- `Fetch running executions` and `Get workflow names` run once per workflow run (`executeOnce`), not once per page.
- The digest's own execution is always `running` while it works; it is excluded from the stuck list.
- The webhook call retries 3 times, 5 s apart. If it still fails, the execution ends as **error**, so the next digest will list it.

## Limits

- Counts only executions n8n still stores. If execution pruning removes data sooner than `lookbackHours`, older failures are missing.
- At most 20 pages (2,000 executions) per status per run.
- `waiting` executions (Wait node, forms) are intentionally not treated as stuck.
- No memory between runs: a long-stuck execution is reported every day until someone stops it. That is deliberate for a daily digest.
- The API key can read every workflow its owner can see. Treat it like a password; consider a dedicated user.
- An invalid key stops the workflow at **Fetch failed executions** with "Authorization failed" and nothing is sent. Set an Error Workflow if you want to be told about that too.

## Verification

**Tested end to end on n8n 2.49.8 (self-hosted, SQLite, Node 26) on 2026-12-06.** The exact `workflow.json` was imported with `n8n import:workflow`; only the documented setup was applied (credential selection, Config values), and each run was started through the same endpoint as the editor's **Execute workflow** button. Synthetic fixture workflows produced real failed and hanging executions; a local receiver stood in for the chat webhook.

| Scenario | Result |
|---|---|
| 4 failures in 2 workflows + 1 hanging execution | `success`; digest grouped 3+1 failures, listed the hanging run; one webhook POST with the text above |
| Digest's own execution with a 0.006 s threshold | Not listed; only the real hanging execution reported |
| Quiet window (`lookbackHours` 0.0005, threshold 600 min) | Ended on **Quiet day, nothing sent**; no POST |
| Quiet window + `onlyNotifyOnIssues: false` | "No failed executions..." message posted |
| `webhookTextField: content` | Body contained only `content` |
| Webhook returns HTTP 500 | Execution `error` at **Send digest to chat webhook** |
| 240 failed executions | 3 API pages, 240 counted = API total |
| 5 recent + 235 older failures, short window | Stopped after 1 page, 5 counted |
| Invalid API key | `error` at **Fetch failed executions** ("Authorization failed"), nothing sent |

Not tested: n8n Cloud, Postgres or queue mode, real Slack/Discord/Mattermost endpoints (only the payload shape was checked against a local receiver), and the actual retry count of the webhook node. Five of these scenarios (failures + stuck, quiet, always-notify, Discord field, webhook 500) also run in GitHub Actions against the official n8n Docker image ([`e2e-n8n.yml`](../../.github/workflows/e2e-n8n.yml)). The harness is in [`tests/e2e-n8n`](../../tests/e2e-n8n); fast offline checks of the digest logic run in CI (`tests/health-digest.test.cjs`).
