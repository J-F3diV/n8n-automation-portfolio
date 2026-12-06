#!/usr/bin/env bash
# Full E2E run against an n8n that is already listening on $N8N_URL with the mock on 127.0.0.1:8799.
# Used by .github/workflows/e2e-n8n.yml; also works locally (see README).
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
export E2E_DIR=${E2E_DIR:-/tmp/n8n-e2e}
mkdir -p "$E2E_DIR/run"
MOCK=http://127.0.0.1:8799

node "$H/setup.mjs"
node "$H/fixtures.mjs"
sleep 5   # let the hanging execution age past the 0.05 min threshold used below

run() { "$H/run_case.sh" "$@" >/dev/null; }
hooks() { curl -fsS "$MOCK/hooks"; }
check() { # case, node expression that must be true; $d = run summary, $h = hook bodies
  node -e '
    const fs = require("fs");
    const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const h = JSON.parse(process.argv[2]);
    const ok = eval(process.argv[3]);
    console.log((ok ? "PASS " : "FAIL ") + process.argv[4] + " | status=" + d.status + " last=" + d.lastNodeExecuted + " failed=" + d.digest?.failedCount + " stuck=" + d.digest?.stuckCount + " hooks=" + h.length);
    if (!ok) { console.log(JSON.stringify(d, null, 2)); process.exit(1); }
  ' "$E2E_DIR/run/$1.out" "$(hooks)" "$2" "$1"
}

curl -fsS "$MOCK/reset" >/dev/null
run issues  ciHealthDigest01 "{'stuckAfterMinutes': 0.05}"
check issues 'd.status==="success" && d.digest.failedCount===4 && d.digest.failingWorkflows.length===2 && d.digest.failingWorkflows[0].failures===3 && d.digest.stuckCount===1 && h.length===1 && /Failed executions: 4 in 2 workflow/.test(h[0].text)'

curl -fsS "$MOCK/reset" >/dev/null
run quiet   ciHealthDigest02 "{'lookbackHours': 0.0001, 'stuckAfterMinutes': 600}"
check quiet 'd.status==="success" && d.lastNodeExecuted==="Quiet day, nothing sent" && d.digest.shouldNotify===false && h.length===0'

curl -fsS "$MOCK/reset" >/dev/null
run always  ciHealthDigest03 "{'lookbackHours': 0.0001, 'stuckAfterMinutes': 600, 'onlyNotifyOnIssues': False}"
check always 'd.status==="success" && h.length===1 && /No failed executions/.test(h[0].text)'

curl -fsS "$MOCK/reset" >/dev/null
run discord ciHealthDigest04 "{'webhookTextField': 'content'}"
check discord 'd.status==="success" && h.length===1 && Object.keys(h[0]).join()==="content"'

curl -fsS "$MOCK/reset" >/dev/null; curl -fsS "$MOCK/fail-on" >/dev/null
run hookfail ciHealthDigest05 "{}"
check hookfail 'd.status==="error" && d.error.node==="Send digest to chat webhook"'
curl -fsS "$MOCK/reset" >/dev/null

echo "All E2E scenarios passed"
