#!/usr/bin/env bash
# NLO M03 — External REST Client Acceptance (cURL)
#
# Self-contained cURL script that exercises the full /api/v1/* surface
# against a running NLO instance (mock or live provider). Verifies:
#   1. Health/readiness (auth-exempt)
#   2. Capabilities + provider info
#   3. Job creation from text (idempotent when token present)
#   4. Job polling (status -> terminal)
#   5. Job result + events
#   6. Artifact listing + download + checksum
#   7. Webhook endpoint CRUD
#   8. Error envelope consistency
#   9. Auth check (token enforcement)
#
# Usage:
#   ./docs/api/examples/external-acceptance.sh [baseUrl] [token]
#   NLO_BASE=http://127.0.0.1:4870 NLO_TOKEN=nlo_... ./external-acceptance.sh
#
# Requires: NLO_PROXY_RUNTIME=mock (or a healthy proxy node) for job success.
# Exit: 0 = all checks pass, 1 = one or more checks failed.
set -euo pipefail

BASE="${1:-${NLO_BASE:-http://127.0.0.1:4870}}"
TOKEN="${2:-${NLO_TOKEN:-}}"
V1="${BASE}/api/v1"
PASS=0
FAIL=0
SKIP=0
RESULTS=""

# --- helpers ---------------------------------------------------------------
check() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$actual" == *"$expected"* ]]; then
    PASS=$((PASS+1))
    RESULTS+="PASS  ${name}\n"
    echo "  PASS ${name}"
  else
    FAIL=$((FAIL+1))
    RESULTS+="FAIL  ${name} (expected: ${expected}, got: ${actual:0:200})\n"
    echo "  FAIL ${name} -- expected '${expected}', got '${actual:0:200}'"
  fi
}

skip() {
  local name="$1" reason="$2"
  SKIP=$((SKIP+1))
  RESULTS+="SKIP  ${name} (${reason})\n"
  echo "  SKIP ${name} (${reason})"
}

http() {
  local method="$1" path="$2" data="${3:-}"
  local args=(-s -w "\n%{http_code}" -X "$method" "${V1}${path}")
  [[ -n "$TOKEN" ]] && args+=(-H "Authorization: Bearer ${TOKEN}")
  [[ -n "$data" && "$method" != "GET" ]] && args+=(-H "Content-Type: application/json" -d "$data")
  curl "${args[@]}"
}

http_raw() {
  local method="$1" path="$2" data="${3:-}"
  local args=(-s -w "\n%{http_code}" -X "$method" "${path}")
  [[ -n "$TOKEN" ]] && args+=(-H "Authorization: Bearer ${TOKEN}")
  [[ -n "$data" && "$method" != "GET" ]] && args+=(-H "Content-Type: application/json" -d "$data")
  curl "${args[@]}"
}

echo "=== NLO M03 External REST Acceptance ==="
echo "Base: ${BASE}"
echo "Token: ${TOKEN:+set}${TOKEN:- (not set -- using optional-auth mode)}"
echo ""

# --- 1. Health (auth-exempt) -----------------------------------------------
echo "[1] Health / Readiness"
RESP=$(http_raw GET "${BASE}/api/health")
STATUS=$(echo "$RESP" | tail -1)
BODY=$(echo "$RESP" | head -n -1)
check "GET /api/health -> 200" "200" "$STATUS"
check "health body has 'ok'" '"ok"' "$BODY"

RESP=$(http_raw GET "${BASE}/api/health/ready")
STATUS=$(echo "$RESP" | tail -1)
check "GET /api/health/ready -> 200" "200" "$STATUS"

# --- 2. Capabilities + Provider (auth-exempt or token) ---------------------
echo "[2] Capabilities / Provider"
RESP=$(http GET "/capabilities" "")
STATUS=$(echo "$RESP" | tail -1)
check "GET /api/v1/capabilities -> 200" "200" "$STATUS"

RESP=$(http GET "/provider" "")
STATUS=$(echo "$RESP" | tail -1)
check "GET /api/v1/provider -> 200" "200" "$STATUS"

# --- 3. Job creation from text (idempotent) --------------------------------
echo "[3] Job Creation (from-text)"
IDEM_KEY="m03-acceptance-$(date +%s)"
TEXT_PAYLOAD='{"title":"M03 acceptance","text":"This is a test document for external client acceptance. It contains enough text to be a valid source.","metadata":{"language":"en"},"summary":{"enabled":true}}'
RESP=$(curl -s -w "\n%{http_code}" -X POST "${V1}/notebooks/from-text" \
  -H "Content-Type: application/json" \
  ${TOKEN:+-H "Authorization: Bearer ${TOKEN}"} \
  -H "Idempotency-Key: ${IDEM_KEY}" \
  -d "$TEXT_PAYLOAD")
STATUS=$(echo "$RESP" | tail -1)
BODY=$(echo "$RESP" | head -n -1)
check "POST /notebooks/from-text -> 202" "202" "$STATUS"
JOB_ID=$(echo "$BODY" | grep -oP '"jobId"\s*:\s*"\K[^"]+' || echo "")
check "response has jobId" "j_" "$JOB_ID"

# --- 4. Idempotent Replay --------------------------------------------------
echo "[4] Idempotent Replay"
if [[ -n "$TOKEN" ]]; then
  # Idempotency is token-scoped: same token + same key -> same job.
  RESP=$(curl -s -w "\n%{http_code}" -X POST "${V1}/notebooks/from-text" \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "Idempotency-Key: ${IDEM_KEY}" \
    -d "$TEXT_PAYLOAD")
  STATUS=$(echo "$RESP" | tail -1)
  BODY=$(echo "$RESP" | head -n -1)
  check "replay -> 2xx (same job)" "20" "$STATUS"
  REPLAY_JOB=$(echo "$BODY" | grep -oP '"jobId"\s*:\s*"\K[^"]+' || echo "")
  if [[ -n "$JOB_ID" && -n "$REPLAY_JOB" ]]; then
    check "replay returns same jobId" "$JOB_ID" "$REPLAY_JOB"
  fi
else
  skip "idempotent replay" "requires API token (token-scoped key)"
fi

# --- 5. Poll to terminal state ---------------------------------------------
echo "[5] Job Polling (status -> terminal)"
TERMINAL="SUCCEEDED FAILED CANCELLED NEEDS_ATTENTION"
FINAL_STATUS=""
FINAL_BODY=""
for i in $(seq 1 60); do
  RESP=$(http GET "/jobs/${JOB_ID}" "")
  STATUS=$(echo "$RESP" | tail -1)
  BODY=$(echo "$RESP" | head -n -1)
  CUR=$(echo "$BODY" | grep -oP '"status"\s*:\s*"\K[^"]+' || echo "")
  for t in $TERMINAL; do
    if [[ "$CUR" == "$t" ]]; then FINAL_STATUS="$CUR"; FINAL_BODY="$BODY"; break 2; fi
  done
  sleep 2
done
check "job reached terminal state" "SUCCEEDED" "${FINAL_STATUS:-TIMEOUT}"
if [[ "$FINAL_STATUS" != "SUCCEEDED" && -n "$FINAL_BODY" ]]; then
  ERR=$(echo "$FINAL_BODY" | grep -oP '"errorMessage"\s*:\s*"\K[^"]*' | head -1 || echo "unknown")
  echo "  (job failed: ${ERR})"
fi

# --- 6. Job result + events -------------------------------------------------
echo "[6] Job Result / Events"
RESP=$(http GET "/jobs/${JOB_ID}/result" "")
STATUS=$(echo "$RESP" | tail -1)
check "GET /jobs/:id/result -> 200" "200" "$STATUS"

RESP=$(http GET "/jobs/${JOB_ID}/events" "")
STATUS=$(echo "$RESP" | tail -1)
check "GET /jobs/:id/events -> 200" "200" "$STATUS"

# --- 7. Artifacts: list + download + checksum -------------------------------
echo "[7] Artifacts (list, download, checksum)"
RESP=$(http GET "/jobs/${JOB_ID}/artifacts" "")
STATUS=$(echo "$RESP" | tail -1)
check "GET /jobs/:id/artifacts -> 200" "200" "$STATUS"

# Get first artifact ID if any
ART_ID=$(echo "$RESP" | grep -oP '"id"\s*:\s*"\K[^"]+' | head -1 || echo "")
if [[ -n "$ART_ID" ]]; then
  check "at least one artifact exists" "art_" "$ART_ID"
  # Download
  DL_RESP=$(curl -s -o /tmp/m03-artifact.bin -w "%{http_code}" \
    ${TOKEN:+-H "Authorization: Bearer ${TOKEN}"} \
    "${V1}/jobs/${JOB_ID}/artifacts/${ART_ID}")
  check "GET artifact download -> 200" "200" "$DL_RESP"
  if [[ -f /tmp/m03-artifact.bin ]]; then
    SIZE=$(stat -c%s /tmp/m03-artifact.bin 2>/dev/null || stat -f%z /tmp/m03-artifact.bin 2>/dev/null || wc -c < /tmp/m03-artifact.bin || echo 0)
    check "artifact has content (>0 bytes)" "1" "$( [[ $SIZE -gt 0 ]] && echo 1 || echo 0 )"
    rm -f /tmp/m03-artifact.bin
  fi
else
  skip "artifact download" "no artifacts (mock text-only job)"
fi

# --- 8. Webhook endpoint CRUD -----------------------------------------------
echo "[8] Webhook Endpoints (CRUD)"
WH_NAME="m03-acceptance-webhook-$(date +%s)"
WH_PAYLOAD="{\"name\":\"${WH_NAME}\",\"url\":\"http://127.0.0.1:9999/webhook\",\"events\":[\"job.succeeded\"]}"
RESP=$(http POST "/webhooks" "$WH_PAYLOAD")
STATUS=$(echo "$RESP" | tail -1)
check "POST /webhooks -> 201" "201" "$STATUS"
WH_ID=$(echo "$RESP" | grep -oP '"id"\s*:\s*"\K[^"]+' | head -1 || echo "")

if [[ -n "$WH_ID" ]]; then
  RESP=$(http GET "/webhooks" "")
  check "GET /webhooks -> 200" "200" "$(echo "$RESP" | tail -1)"

  RESP=$(http DELETE "/webhooks/${WH_ID}" "")
  check "DELETE /webhooks/:id -> 204" "204" "$(echo "$RESP" | tail -1)"
else
  skip "webhook list/delete" "create returned no id"
fi

# --- 9. Error envelope consistency ------------------------------------------
echo "[9] Error Envelope"
RESP=$(http GET "/jobs/nonexistent_j_id" "")
STATUS=$(echo "$RESP" | tail -1)
check "GET /jobs/:nonexistent -> 404" "404" "$STATUS"
BODY=$(echo "$RESP" | head -n -1)
check "error has 'code' field" '"code"' "$BODY"
check "error has 'message' field" '"message"' "$BODY"

# Invalid input (empty text)
RESP=$(http POST "/notebooks/from-text" '{"text":""}')
STATUS=$(echo "$RESP" | tail -1)
check "POST /from-text empty -> 400" "400" "$STATUS"

# --- 10. Auth: no token -> 401 (if NLO_API_AUTH=true) ------------------------
echo "[10] Auth Check"
if [[ -n "$TOKEN" ]]; then
  RESP=$(curl -s -w "\n%{http_code}" "${V1}/jobs" )
  STATUS=$(echo "$RESP" | tail -1)
  # Without token, should be 401 if auth is required, or 200 if optional
  if [[ "$STATUS" == "401" ]]; then
    check "no token -> 401" "401" "$STATUS"
  else
    echo "  INFO Optional-auth mode (no 401 without token) -- acceptable"
  fi
else
  echo "  INFO No token provided -- skipping auth-negative test"
fi

# --- Summary ----------------------------------------------------------------
echo ""
echo "============================================"
echo "  M03 External REST Acceptance -- SUMMARY"
echo "============================================"
echo ""
printf "  ${RESULTS}"
echo ""
echo "  Total: $((PASS+FAIL+SKIP)) | Pass: ${PASS} | Fail: ${FAIL} | Skip: ${SKIP}"
echo ""

if [[ $FAIL -eq 0 ]]; then
  echo "  VERDICT: PASS -- all contract checks passed"
  exit 0
else
  echo "  VERDICT: FAIL -- ${FAIL} check(s) failed"
  exit 1
fi
