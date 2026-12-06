#!/bin/zsh
# usage: run_case.sh <caseName> <wfId> <python-dict-of-config-overrides>
set -u
CASE=$1; WFID=$2; OVR=$3
H=$(cd "$(dirname "$0")" && pwd); STATE=${E2E_DIR:-/tmp/n8n-e2e}; mkdir -p $STATE/run
: ${N8N_BIN:?set N8N_BIN to the n8n executable}
: ${N8N_USER_FOLDER:?set N8N_USER_FOLDER to the test instance data folder}
STATE=$STATE TEMPLATE=$H/../../cases/n8n-execution-health-digest/workflow.json python3 - "$CASE" "$WFID" "$OVR" <<'EOF'
import json, sys, ast, os
ST = os.environ['STATE']
case, wfid, ovr = sys.argv[1], sys.argv[2], ast.literal_eval(sys.argv[3])
fx = json.load(open(ST + '/fixtures.json'))
wf = json.load(open(os.environ['TEMPLATE']))   # exact template file under test
wf['id'] = wfid
wf['name'] = wf['name'] + ' [' + case + ']'
defaults = {'n8nBaseUrl': os.environ.get('N8N_URL', 'http://127.0.0.1:5679'), 'notifyWebhookUrl': 'http://127.0.0.1:8799/hook'}
defaults.update(ovr)
for n in wf['nodes']:
    if n['name'] in ('Fetch failed executions', 'Fetch running executions', 'Get workflow names'):
        n['credentials'] = {'n8nApi': {'id': fx['credentialId'], 'name': 'n8n account'}}  # setup step 2
    if n['name'] == 'Config':                   # setup step 3: fill Config
        for a in n['parameters']['assignments']['assignments']:
            if a['name'] in defaults: a['value'] = defaults[a['name']]
json.dump([wf], open(f'{ST}/run/{case}.json', 'w'), indent=1)
EOF
export N8N_RUNNERS_BROKER_PORT=5692 N8N_DIAGNOSTICS_ENABLED=false GENERIC_TIMEZONE=Europe/Berlin N8N_LOG_LEVEL=warn
"$N8N_BIN" import:workflow --input=$STATE/run/$CASE.json 2>&1 | grep -viE "migration|deprecat" | tail -2
node "$H/run.mjs" $WFID > $STATE/run/$CASE.out 2> $STATE/run/$CASE.err
echo "result: $STATE/run/$CASE.out"
echo "exit=$?"
