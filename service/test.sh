#!/bin/bash
# End-to-end check of the service against a throwaway local database.
# Usage: npm test
set -uo pipefail
cd "$(dirname "$0")"

PORT=8799
BASE="http://127.0.0.1:$PORT"
STATE="$(mktemp -d)"
W="npx --no-install wrangler"
PASS=0; FAIL=0

cleanup() { [ -n "${DEV_PID:-}" ] && kill "$DEV_PID" 2>/dev/null; [ -n "${NTFY_PID:-}" ] && kill "$NTFY_PID" 2>/dev/null; rm -rf "$STATE"; }
trap cleanup EXIT

sql() { $W d1 execute smart-frame --local --persist-to "$STATE" "$@" >/dev/null 2>&1; }
add_token() { # role person-or-NULL -> prints token
  local token hash; token="$(openssl rand -hex 24)"
  hash="$(printf '%s' "$token" | shasum -a 256 | cut -d' ' -f1)"
  sql --command "INSERT INTO tokens (token_hash, role, person_id, created_at) VALUES ('$hash', '$1', $2, '2026-01-01T00:00:00Z')"
  echo "$token"
}

sql --file schema.sql
C1="$(add_token cousin "'c1'")"; C2="$(add_token cousin "'c2'")"; VIEW="$(add_token viewer NULL)"
REVOKED="$(add_token cousin "'c3'")"
sql --command "UPDATE tokens SET revoked_at = '2026-01-02T00:00:00Z' WHERE person_id = 'c3'"

# Stands in for ntfy.sh: each message it receives is appended to $STATE/ntfy.log.
NTFY_PORT=8798
cat >"$STATE/ntfy.mjs" <<'JS'
import http from 'node:http';
import fs from 'node:fs';
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (fs.existsSync(process.argv[2] + '.offline')) {
      res.writeHead(503).end();
      return;
    }
    fs.appendFileSync(process.argv[2], `${req.url} | ${req.headers.title} | ${req.headers.priority} | ${body}\n`);
    res.end('ok');
  });
}).listen(Number(process.argv[3]), '127.0.0.1');
JS
node "$STATE/ntfy.mjs" "$STATE/ntfy.log" "$NTFY_PORT" &
NTFY_PID=$!
: >"$STATE/ntfy.log"

$W dev --port "$PORT" --persist-to "$STATE" --test-scheduled \
  --var NTFY_TOPIC:testtopic --var "NTFY_URL:http://127.0.0.1:$NTFY_PORT" >"$STATE/dev.log" 2>&1 &
DEV_PID=$!
for _ in $(seq 1 60); do curl -s -o /dev/null "$BASE/" && break; perl -e 'select(undef,undef,undef,0.5)'; done

# check <description> <expected status> <expected text in body or ""> <curl args...>
check() {
  local what="$1" want="$2" needle="$3"; shift 3
  local out status body
  out="$(curl -s -w '\n%{http_code}' "$@")"; status="${out##*$'\n'}"; body="${out%$'\n'*}"
  if [ "$status" = "$want" ] && { [ -z "$needle" ] || [[ "$body" == *"$needle"* ]]; }; then
    PASS=$((PASS+1)); echo "ok    $what"
  else
    FAIL=$((FAIL+1)); echo "FAIL  $what (status $status, wanted $want) $body"
  fi
}
post() { curl_args=(-X POST "$BASE/checkin" -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -d "$2"); }

iso_at_offset() {
  node -e 'console.log(new Date(Date.now() + Number(process.argv[1]) * 3600000).toISOString())' -- "$1"
}
NOW="$(iso_at_offset 0)"
EARLIER="$(iso_at_offset -2)"
OLD="$(iso_at_offset -720)"
FUTURE="$(iso_at_offset 2)"

check "browser preflight allows the authorization header without a token" 204 "Authorization, Content-Type" -i -X OPTIONS "$BASE/grid"   -H 'Origin: https://preview.example' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: Authorization'
check "viewer cannot clear a check-in" 403 "" -X DELETE "$BASE/checkin" -H "Authorization: Bearer $VIEW"
check "grid rejects writes" 405 "" -X POST "$BASE/grid" -H "Authorization: Bearer $VIEW"
check "no token is rejected"              401 "" "$BASE/grid"
check "unknown token is rejected"         401 "" "$BASE/grid" -H "Authorization: Bearer $(openssl rand -hex 24)"
check "revoked token is rejected"         401 "" -X POST "$BASE/checkin" -H "Authorization: Bearer $REVOKED" -d '{"town":"X","country":"Y"}'
check "participant token cannot read the grid" 403 "" "$BASE/grid" -H "Authorization: Bearer $C1"
check "viewer token cannot check in"      403 "" -X POST "$BASE/checkin" -H "Authorization: Bearer $VIEW" -d '{"town":"X","country":"Y"}'
check "unknown path is 404"               404 "" "$BASE/other" -H "Authorization: Bearer $VIEW"
check "empty grid"                        200 '"checkins":{}' "$BASE/grid" -H "Authorization: Bearer $VIEW"

post "$C1" "{\"town\":\"  Cork \",\"country\":\"Ireland\",\"at\":\"$NOW\"}"
check "check-in is stored, text trimmed"  200 '"stored":true,"town":"Cork"' "${curl_args[@]}"
post "$C1" "{\"town\":\"Dublin\",\"country\":\"Ireland\",\"at\":\"$EARLIER\"}"
check "older retry does not overwrite"    200 '"stored":false' "${curl_args[@]}"
check "grid still shows the newer one"    200 '"c1":{"town":"Cork","country":"Ireland"' "$BASE/grid" -H "Authorization: Bearer $VIEW"
post "$C2" '{"town":"Lisbon","country":"Portugal"}'
check "check-in without a time uses now"  200 '"stored":true' "${curl_args[@]}"
check "second person has own tile"        200 '"c2":{"town":"Lisbon"' "$BASE/grid" -H "Authorization: Bearer $VIEW"
post "$C2" '{"town":"Lisbon"}'
check "missing country is rejected"       400 "" "${curl_args[@]}"
post "$C2" "{\"town\":\"$(printf 'x%.0s' $(seq 1 81))\",\"country\":\"Y\"}"
check "over-long town is rejected"        400 "" "${curl_args[@]}"
post "$C2" "{\"town\":\"A\",\"country\":\"B\",\"at\":\"$FUTURE\"}"
check "future time is rejected"           400 "" "${curl_args[@]}"
post "$C2" "{\"town\":\"A\",\"country\":\"B\",\"at\":\"$OLD\"}"
check "very old time is rejected"         400 "" "${curl_args[@]}"
post "$C2" 'not json'
check "non-JSON body is rejected"         400 "" "${curl_args[@]}"
check "participant can clear own check-in"     200 '"cleared":true' -X DELETE "$BASE/checkin" -H "Authorization: Bearer $C2"
check "cleared person is gone from grid"  200 '' "$BASE/grid" -H "Authorization: Bearer $VIEW"
GRID="$(curl -s "$BASE/grid" -H "Authorization: Bearer $VIEW")"
if [[ "$GRID" == *'"c2"'* ]]; then FAIL=$((FAIL+1)); echo "FAIL  c2 still present: $GRID"; else PASS=$((PASS+1)); echo "ok    c2 absent, c1 kept"; fi

STALE="$(iso_at_offset -96)"
post "$C2" "{\"town\":\"Porto\",\"country\":\"Portugal\",\"at\":\"$STALE\"}"
check "4-day-old check-in is accepted"    200 '"stored":true' "${curl_args[@]}"
GRID="$(curl -s "$BASE/grid" -H "Authorization: Bearer $VIEW")"
if [[ "$GRID" == *'"c1"'* && "$GRID" != *'"c2"'* ]]; then PASS=$((PASS+1)); echo "ok    check-in over 3 days old is not served"; else FAIL=$((FAIL+1)); echo "FAIL  stale check-in: $GRID"; fi
post "$C1" '{"town":"London","country":"1 Example Street\nLondon\nEngland\nAB1 2CD\nUnited Kingdom"}'
check "an address keeps only the country" 200 '"country":"United Kingdom"' "${curl_args[@]}"
post "$C1" '{"town":"London","country":"1 Example Street London AB1 2CD United Kingdom"}'
check "a one-line address is rejected"    400 "" "${curl_args[@]}"
check "plain HTTP from outside is refused" 403 'Use https' "$BASE/grid" -H 'Host: example.com' -H "Authorization: Bearer $VIEW"

# --- Heartbeat ---
beat() { curl_args=(-X POST "$BASE/heartbeat" -H "Authorization: Bearer $1" -H 'Content-Type: application/json' -d "$2"); }
send_beat() { beat "$@"; curl -s -o /dev/null "${curl_args[@]}"; }
beat "$VIEW" "{\"temp_c\":48.5,\"app_version\":\"0.1\",\"last_grid_at\":\"$NOW\"}"
check "heartbeat is stored"               200 '"ok":true' "${curl_args[@]}"
beat "$VIEW" '{"temp_c":50}'
check "heartbeat overwrites, only temp"   200 '"ok":true' "${curl_args[@]}"
ROWS="$($W d1 execute smart-frame --local --persist-to "$STATE" --json --command 'SELECT COUNT(*) AS n, MAX(temp_c) AS t, MAX(app_version) AS v FROM heartbeat' 2>/dev/null)"
if [[ "$ROWS" == *'"n": 1'* && "$ROWS" == *'"t": 50'* && "$ROWS" == *'"v": null'* ]]; then PASS=$((PASS+1)); echo "ok    still one heartbeat row, replaced"; else FAIL=$((FAIL+1)); echo "FAIL  heartbeat rows: $ROWS"; fi
check "heartbeat needs a token"           401 "" -X POST "$BASE/heartbeat" -d '{}'
beat "$C1" '{"temp_c":50}'
check "participant token cannot send one"      403 "" "${curl_args[@]}"
check "heartbeat must be POST"            405 "" "$BASE/heartbeat" -H "Authorization: Bearer $VIEW"
beat "$VIEW" 'not json'
check "heartbeat non-JSON is rejected"    400 "" "${curl_args[@]}"
beat "$VIEW" '{"temp_c":"hot"}'
check "text temperature is rejected"      400 "" "${curl_args[@]}"
beat "$VIEW" '{"temp_c":900}'
check "absurd temperature is rejected"    400 "" "${curl_args[@]}"
beat "$VIEW" "{\"app_version\":\"$(printf 'v%.0s' $(seq 1 40))\"}"
check "over-long version is rejected"     400 "" "${curl_args[@]}"
beat "$VIEW" '{"last_grid_at":"yesterday"}'
check "bad grid time is rejected"         400 "" "${curl_args[@]}"
beat "$VIEW" "{\"last_grid_at\":\"$FUTURE\"}"
check "future grid time is rejected"      400 "" "${curl_args[@]}"

# --- Scheduled health check (messages go to the stand-in for ntfy) ---
cron() { curl -s -o /dev/null "$BASE/cdn-cgi/handler/scheduled"; }
expect_ntfy() { # description, expected line count, text that must be in the log ("" for none)
  local n; n="$(grep -c . "$STATE/ntfy.log")"
  if [ "$n" = "$2" ] && { [ -z "$3" ] || grep -q -- "$3" "$STATE/ntfy.log"; }; then PASS=$((PASS+1)); echo "ok    $1"; else FAIL=$((FAIL+1)); echo "FAIL  $1 ($n messages) $(cat "$STATE/ntfy.log")"; fi
}
send_beat "$VIEW" "{\"temp_c\":50,\"app_version\":\"0.1\",\"last_grid_at\":\"$NOW\"}"
cron; expect_ntfy "healthy frame sends nothing" 0 ""

sql --command "UPDATE heartbeat SET received_at = strftime('%Y-%m-%dT%H:%M:%SZ','now','-3 hours')"
touch "$STATE/ntfy.log.offline"
cron; expect_ntfy "failed notification is not recorded" 0 ""
rm "$STATE/ntfy.log.offline"
cron; expect_ntfy "silent frame is reported" 1 "/testtopic | Frame is silent | 4 | Frame has been silent since"
cron; expect_ntfy "silent alert is not repeated" 1 ""
send_beat "$VIEW" "{\"temp_c\":50,\"last_grid_at\":\"$NOW\"}"
touch "$STATE/ntfy.log.offline"
cron; expect_ntfy "failed recovery is not recorded" 1 ""
rm "$STATE/ntfy.log.offline"
cron; expect_ntfy "recovery is reported" 2 "Frame is back"
cron; expect_ntfy "recovery is not repeated" 2 ""

: >"$STATE/ntfy.log"
send_beat "$VIEW" "{\"temp_c\":71.2,\"last_grid_at\":\"$NOW\"}"
cron; cron; expect_ntfy "hot frame is reported once" 1 "Frame temperature is 71.2 C"
send_beat "$VIEW" "{\"temp_c\":67,\"last_grid_at\":\"$NOW\"}"
cron; expect_ntfy "still warm does not repeat it" 1 ""
send_beat "$VIEW" "{\"temp_c\":50,\"last_grid_at\":\"$NOW\"}"
cron
send_beat "$VIEW" "{\"temp_c\":72,\"last_grid_at\":\"$NOW\"}"
cron; expect_ntfy "hot again after cooling is reported" 2 ""

: >"$STATE/ntfy.log"
send_beat "$VIEW" "{\"temp_c\":50,\"last_grid_at\":\"$EARLIER\"}"
cron; expect_ntfy "grid 2 hours old is fine" 0 ""
sql --command "UPDATE heartbeat SET last_grid_at = strftime('%Y-%m-%dT%H:%M:%SZ','now','-4 hours')"
cron; cron; expect_ntfy "stale grid with live heartbeat is reported once" 1 "Frame is not updating"

: >"$STATE/ntfy.log"
sql --command "UPDATE heartbeat SET last_grid_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')"
sql --command "UPDATE checkins SET observed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now','-8 days') WHERE person_id = 'c1'"
cron; cron; expect_ntfy "person quiet for 8 days is reported once" 1 "C1 hasn't checked in for 8 days"
sql --command "INSERT INTO tokens (token_hash, role, person_id, created_at) VALUES ('h-alex', 'cousin', 'alex', strftime('%Y-%m-%dT%H:%M:%SZ','now','-9 days'))"
sql --command "INSERT INTO tokens (token_hash, role, person_id, created_at) VALUES ('h-new', 'cousin', 'sage', strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 days'))"
cron; expect_ntfy "person with a code but no check-in is reported" 2 "Alex has never checked in (code issued 9 days ago)"
if grep -qi "sage" "$STATE/ntfy.log"; then FAIL=$((FAIL+1)); echo "FAIL  new participant was reported"; else PASS=$((PASS+1)); echo "ok    person with a new code is not reported"; fi
sql --command "UPDATE checkins SET observed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE person_id = 'c1'"
cron
sql --command "UPDATE checkins SET observed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now','-9 days') WHERE person_id = 'c1'"
cron; expect_ntfy "participant alert fires again after a new check-in" 3 "C1 hasn't checked in for 9 days"
if grep -E "Cork|Ireland|Portugal|$C1|$VIEW" "$STATE/ntfy.log" >/dev/null; then FAIL=$((FAIL+1)); echo "FAIL  a place or token leaked into a message"; else PASS=$((PASS+1)); echo "ok    messages hold no place or token"; fi

echo; echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
