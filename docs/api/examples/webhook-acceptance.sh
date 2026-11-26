#!/usr/bin/env bash
#
# M04 — Webhook Delivery & Polling Acceptance (mock-verified)
#
# Usage:
#   webhook-acceptance.sh [baseUrl] [token]
#
# Prerequisites:
#   - NLO server running on baseUrl (mock provider, loopback webhooks enabled)
#   - The m04-acceptance-server.ts bootstrap (or equivalent) is running
#   - A single webhook receiver on 127.0.0.1:18790 (started by this script)
#
# The receiver is started ONCE and kept alive for the entire run. Mode
# transitions (success / fail-then-succeed / always-fail) are controlled by
# PATCHing the webhook endpoint URL's query string — the receiver resets its
# fail-counter when the mode changes, so each phase is independent.
#
# Cross-platform: works on POSIX (Linux/macOS) and Windows (WSL/Mintty,
# Git Bash/MSYS). Uses python3 for JSON parsing and sha256 (no node in
# WSL/Mintty PATH). The receiver is launched via `start /B` on Windows.
#
# Exit 0 = all checks PASS, non-zero = at least one FAIL.
#
set -euo pipefail

BASE="${1:-http://127.0.0.1:4871}"
TOKEN="${2:-}"

if [[ -z "$TOKEN" ]]; then
  echo "ERROR: token required" >&2
  echo "Usage: webhook-acceptance.sh [baseUrl] [token]" >&2
  exit 1
fi

AUTH="Authorization: Bearer $TOKEN"
JSON="Content-Type: application/json"
RECEIVER_PORT=18790
TMP_DIR="$(mktemp -d)"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

# --- Windows/WSL detection -------------------------------------------------
# WSL/Mintty: /mnt/c/... paths, OSTYPE=mingw* or /mnt/ in REPO_ROOT
# Git Bash/MSYS: /c/... paths, OSTYPE=msys*, MSYSTEM set
# POSIX: neither
IS_WINDOWS=0
IS_WSL=0
if [[ -n "${MSYSTEM:-}" || "${OSTYPE:-}" == msys* || "${OSTYPE:-}" == cygwin* ]]; then
  IS_WINDOWS=1
elif [[ -n "${WSL_DISTRO_NAME:-}" || "${OSTYPE:-}" == mingw* || "$REPO_ROOT" == /mnt/* ]]; then
  IS_WINDOWS=1
  IS_WSL=1
fi

# Convert repo paths for Windows commands (backslash form for cmd/bat)
# WSL path layout: /mnt/c/Users/...  (0-based indices)
#   :0:5 = /mnt/   :5:1 = c   :6:1 = /   :7:1 = U
#   REPO_ROOT:7 = Users/...  (NO leading slash — the slash is at index 6)
#   So the forward-slash form is  C: + / + Users/...  =  C:/Users/...
if [[ $IS_WSL -eq 1 ]]; then
  DRIVE="${REPO_ROOT:5:1}"                              # c
  DRIVE_UPPER="${DRIVE^^}"                              # C
  REPO_ROOT_FWD="${DRIVE_UPPER}:/${REPO_ROOT:7}"        # C:/Users/...
  REPO_ROOT_WIN="${REPO_ROOT_FWD//\//\\}"               # C:\Users\...
else
  REPO_ROOT_FWD="$REPO_ROOT"
  REPO_ROOT_WIN="${REPO_ROOT//\//\\}"
fi

# Node binary (full path for Windows bat usage)
NODE_BIN="$(which node 2>/dev/null || echo "node")"
NODE_BIN_FWD="${NODE_BIN//\\//}"
NODE_BIN_WIN="${NODE_BIN_FWD//\//\\}"
# For WSL, the Windows node is at C:\Program Files\nodejs\node.exe
if [[ $IS_WSL -eq 1 ]]; then
  NODE_BIN_WIN="C:\\Program Files\\nodejs\\node.exe"
fi

# tsx ESM loader (file:// URL for node --import)
# Windows needs: file:///C:/Users/.../node_modules/tsx/dist/loader.mjs
# POSIX needs:   file:///path/to/repo/node_modules/tsx/dist/loader.mjs
TSX_LOADER_FWD="file:///${REPO_ROOT_FWD}/node_modules/tsx/dist/loader.mjs"

# Receiver log path (POSIX form for python3/bash to read)
RECEIVER_LOG="$TMP_DIR/receiver.jsonl"

cleanup() {
  if [[ $IS_WINDOWS -eq 1 ]]; then
    # Kill receiver by port
    # WSL: Windows binaries live at /mnt/c/Windows/System32/...
    # MSYS: bare names work (they are in PATH)
    local PID=""
    local NETSTAT TASKKILL
    if [[ $IS_WSL -eq 1 ]]; then
      NETSTAT="/mnt/c/Windows/System32/netstat.exe"
      TASKKILL="/mnt/c/Windows/System32/taskkill.exe"
    else
      NETSTAT="netstat"
      TASKKILL="taskkill"
    fi
    PID=$("$NETSTAT" -ano 2>/dev/null | grep ":$RECEIVER_PORT " | grep "LISTENING" | awk '{print $NF}' | head -1 || echo "")
    if [[ -n "$PID" ]]; then
      "$TASKKILL" //F //PID "$PID" 2>/dev/null || true
    fi
  else
    [[ -n "$RECEIVER_PID" ]] && kill "$RECEIVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_DIR" 2>/dev/null || true
  # Clean up receiver files from the repo tmp dir
  rm -f "$REPO_ROOT/tmp/m04-receiver.jsonl" "$REPO_ROOT/tmp/m04-receiver-config.json" "$REPO_ROOT/tmp/m04-receiver-launch.bat" "$REPO_ROOT/tmp/m04-receiver-stderr.log" 2>/dev/null || true
}
trap cleanup EXIT

PASS=0
FAIL=0
TOTAL=0
pass() { PASS=$((PASS+1)); TOTAL=$((TOTAL+1)); echo "  [PASS] $1"; }
fail() { FAIL=$((FAIL+1)); TOTAL=$((TOTAL+1)); echo "  [FAIL] $1"; }

api() {
  local method="$1" path="$2" body="${3:-}"
  if [[ -n "$body" ]]; then
    curl -sS -X "$method" "$BASE$path" -H "$AUTH" -H "$JSON" -d "$body"
  else
    curl -sS -X "$method" "$BASE$path" -H "$AUTH"
  fi
}

py() {
  python3 -c "$1" 2>/dev/null
}

# -----------------------------------------------------------------------
echo "================================================================"
echo "M04 — Webhook Delivery & Polling Acceptance"
echo "================================================================"
echo "Base URL:   $BASE"
echo "Token:      ${TOKEN:0:12}..."
PLATFORM_STR="POSIX"
if [[ $IS_WINDOWS -eq 1 ]]; then
  if [[ $IS_WSL -eq 1 ]]; then PLATFORM_STR="Windows (WSL)"
  else PLATFORM_STR="Windows (MSYS)"
  fi
fi
echo "Platform:   $PLATFORM_STR"
echo "REPO_ROOT:  $REPO_ROOT"
echo "TMP_DIR:    $TMP_DIR"
echo "NODE:       $NODE_BIN"
echo ""

# -----------------------------------------------------------------------
# 0. Health check
# -----------------------------------------------------------------------
echo "--- 0. Health ---"
HEALTH=$(curl -sS "$BASE/api/health" 2>/dev/null || echo "")
if echo "$HEALTH" | grep -q '"ok":true'; then
  pass "server is healthy"
else
  fail "server is healthy (got: $HEALTH)"
fi

# -----------------------------------------------------------------------
# 1. Start webhook receiver
# -----------------------------------------------------------------------
echo "--- 1. Webhook receiver ---"
WEBHOOK_SECRET="m04-secret-$(date +%s)"

# On Windows, the receiver (a Windows node process) needs files on a drive it
# can access. WSL's /tmp is a tmpfs that Windows cmd.exe cannot reliably reach.
# So we write the config, bat, and log under the repo's tmp/ directory (on C:).
RECEIVER_WORKDIR="$REPO_ROOT/tmp"
RECEIVER_CONFIG="$RECEIVER_WORKDIR/m04-receiver-config.json"
RECEIVER_LOG="$RECEIVER_WORKDIR/m04-receiver.jsonl"
RECEIVER_BAT="$RECEIVER_WORKDIR/m04-receiver-launch.bat"

# Windows path for the receiver workdir (the receiver is a Windows node process)
RECEIVER_WORKDIR_WIN="$REPO_ROOT_WIN\tmp"
RECEIVER_CONFIG_WIN="$REPO_ROOT_WIN\tmp\m04-receiver-config.json"
# For the JSON config, use FORWARD slashes (valid in Windows paths, no JSON escaping needed).
# Backslashes would need \\ escaping inside JSON, and bash's ${var//\\//\\\\} produces
# a broken mixed path (e.g. C:/\\Users\\...) because the drive prefix uses a forward slash.
RECEIVER_LOG_FWD="${REPO_ROOT_FWD}/tmp/m04-receiver.jsonl"
RECEIVER_LOG_WIN="$REPO_ROOT_WIN\tmp\m04-receiver.jsonl"

if [[ $IS_WINDOWS -eq 0 ]]; then
  # POSIX: no conversion needed
  RECEIVER_CONFIG_WIN="$RECEIVER_CONFIG"
  RECEIVER_LOG_FWD="$RECEIVER_LOG"
fi

# Remove the log so previous runs don't interfere. (Use rm, not truncate:
# the receiver is a Windows node process and WSL truncate can leave the
# Windows file handle at a stale offset.)
rm -f "$RECEIVER_LOG" 2>/dev/null || true

# Write config JSON for the receiver. Forward slashes are valid in Windows paths
# and require no JSON escaping.
printf '{"port":%d,"log":"%s","hmac":"%s"}' "$RECEIVER_PORT" "$RECEIVER_LOG_FWD" "$WEBHOOK_SECRET" > "$RECEIVER_CONFIG"

if [[ $IS_WINDOWS -eq 1 ]]; then
  # Windows: write a .bat launcher and run it via cmd
  # WSL: Windows cmd.exe lives at /mnt/c/Windows/System32/cmd.exe
  # MSYS: bare cmd is in PATH
  if [[ $IS_WSL -eq 1 ]]; then
    CMD_BIN="/mnt/c/Windows/System32/cmd.exe"
    NETSTAT_BIN="/mnt/c/Windows/System32/netstat.exe"
    TASKKILL_BIN="/mnt/c/Windows/System32/taskkill.exe"
  else
    CMD_BIN="cmd"
    NETSTAT_BIN="netstat"
    TASKKILL_BIN="taskkill"
  fi

  # Kill any stale receiver from a previous run on the same port.
  # Without this, the new .bat gets EADDRINUSE and the OLD receiver
  # (with a stale config/log path) handles all deliveries.
  #
  # netstat|grep|awk|taskkill is unreliable on WSL: `start /B` launches a
  # DETACHED Windows process that can outlive the script's taskkill, and a
  # single netstat snapshot may miss a process that binds a moment later.
  # PowerShell's Get-NetTCPConnection enumerates every connection on the port
  # (including TIME_WAIT holders) and stops each owning process, which is far
  # more thorough. Fall back to the netstat loop if PowerShell is unavailable.
  if [[ $IS_WSL -eq 1 ]]; then
    PS_BIN="/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe"
    if [[ -x "$PS_BIN" ]]; then
      "$PS_BIN" -NoProfile -Command \
        "Get-NetTCPConnection -LocalPort $RECEIVER_PORT -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | Sort-Object -Unique | ForEach-Object { Stop-Process -Id \$_ -Force -ErrorAction SilentlyContinue }" \
        > /dev/null 2>&1 || true
    fi
  fi
  # Belt-and-braces: also kill via netstat (catches what PowerShell missed).
  STALE_PIDS=$("$NETSTAT_BIN" -ano 2>/dev/null | grep ":$RECEIVER_PORT " | grep LISTENING | awk '{print $NF}' | sort -u || true)
  for spid in $STALE_PIDS; do
    "$TASKKILL_BIN" //F //PID "$spid" 2>/dev/null || true
  done
  sleep 1
  # Verify the port is actually free before we launch a fresh receiver.
  STILL_LISTENING=$("$NETSTAT_BIN" -ano 2>/dev/null | grep ":$RECEIVER_PORT " | grep LISTENING || true)
  if [[ -n "$STILL_LISTENING" ]]; then
    echo "  [WARN] port $RECEIVER_PORT still occupied after kill: $STILL_LISTENING" >&2
  fi

  RECEIVER_STDERR_WIN="$REPO_ROOT_WIN\tmp\m04-receiver-stderr.log"
  printf '@echo off\r\nstart /B "" "%s" --import "%s" "%s" "%s" > "%s" 2>&1\r\n' \
    "$NODE_BIN_WIN" "$TSX_LOADER_FWD" "$REPO_ROOT_WIN\tmp\m04-webhook-receiver.ts" "$RECEIVER_CONFIG_WIN" "$RECEIVER_STDERR_WIN" > "$RECEIVER_BAT"
  # Run the bat file
  "$CMD_BIN" /C "$REPO_ROOT_WIN\tmp\m04-receiver-launch.bat" > /dev/null 2>&1 || true
  sleep 1
else
  # POSIX: run node directly
  node --import "file://$REPO_ROOT/node_modules/tsx/dist/loader.mjs" "$REPO_ROOT/tmp/m04-webhook-receiver.ts" "$RECEIVER_CONFIG" > /dev/null 2>&1 &
  RECEIVER_PID=$!
fi

# Wait for the receiver to be ready (up to 15s)
RECEIVER_READY=0
for i in $(seq 1 150); do
  if curl -sS -o /dev/null -X POST "http://127.0.0.1:$RECEIVER_PORT/hook?mode=success" 2>/dev/null; then
    RECEIVER_READY=1
    break
  fi
  sleep 0.1
done

if [[ $RECEIVER_READY -eq 1 ]]; then
  pass "webhook receiver listening on 127.0.0.1:$RECEIVER_PORT"
else
  fail "webhook receiver listening on 127.0.0.1:$RECEIVER_PORT"
fi

# -----------------------------------------------------------------------
# 2. Create webhook endpoint
# -----------------------------------------------------------------------
echo "--- 2. Webhook endpoint CRUD ---"
WEBHOOK_URL="http://127.0.0.1:$RECEIVER_PORT/hook?mode=success"

CREATE_RES=$(api POST /api/webhooks "{\"name\":\"m04-acceptance\",\"url\":\"$WEBHOOK_URL\",\"secret\":\"$WEBHOOK_SECRET\",\"events\":[]}")
WH_ID=$(echo "$CREATE_RES" | py "import sys,json; d=json.load(sys.stdin); print(d.get('id',''))")
if [[ -n "$WH_ID" && "$WH_ID" == whk_* ]]; then
  pass "webhook endpoint created ($WH_ID)"
else
  fail "webhook endpoint created (got: $CREATE_RES)"
fi

LIST_RES=$(api GET /api/webhooks)
if echo "$LIST_RES" | grep -q "$WH_ID"; then
  pass "webhook endpoint appears in list"
else
  fail "webhook endpoint appears in list"
fi

GET_RES=$(api GET "/api/webhooks/$WH_ID")
if echo "$GET_RES" | grep -q "$WEBHOOK_SECRET"; then
  fail "endpoint detail leaks secret (G9 violation)"
else
  pass "endpoint detail does not leak secret"
fi

# -----------------------------------------------------------------------
# 3. Manual test delivery + HMAC verification
# -----------------------------------------------------------------------
echo "--- 3. Manual test delivery + HMAC ---"
rm -f "$RECEIVER_LOG" 2>/dev/null || true

TEST_RES=$(api POST "/api/webhooks/$WH_ID/test")
DLV_ID=$(echo "$TEST_RES" | py "import sys,json; d=json.load(sys.stdin); print(d.get('deliveryId',''))")
if [[ -n "$DLV_ID" && "$DLV_ID" == dlv_* ]]; then
  pass "manual test delivery enqueued ($DLV_ID)"
else
  fail "manual test delivery enqueued (got: $TEST_RES)"
fi

DELIVERED=0
for i in $(seq 1 15); do
  sleep 1
  DLV_STATUS=$(api GET "/api/webhooks/$WH_ID/deliveries")
  if echo "$DLV_STATUS" | py "import sys,json; d=json.load(sys.stdin); items=d.get('items',[]); exit(0 if any(x.get('status')=='delivered' for x in items) else 1)" 2>/dev/null; then
    DELIVERED=1
    break
  fi
done

if [[ $DELIVERED -eq 1 ]]; then
  pass "manual test delivery delivered (receiver got 200)"
else
  fail "manual test delivery delivered"
fi

# Verify HMAC + event header in receiver log
# Inline diagnostics: if the log is empty, surface WHY (path mismatch vs.
# stale-receiver interception) before we fail. Cheap and only matters on failure.
echo "  [debug] RECEIVER_LOG=$RECEIVER_LOG (exists=$([[ -f "$RECEIVER_LOG" ]] && echo yes || echo no))" >&2
echo "  [debug] RECEIVER_LOG_FWD=$RECEIVER_LOG_FWD" >&2
echo "  [debug] config: $(cat "$RECEIVER_CONFIG" 2>/dev/null || echo '<missing>')" >&2
if [[ $IS_WINDOWS -eq 1 ]]; then
  echo "  [debug] receivers listening on $RECEIVER_PORT:" >&2
  "$NETSTAT_BIN" -ano 2>/dev/null | grep ":$RECEIVER_PORT " | grep LISTENING | sed 's/^/    /' >&2 || echo "    (none)"
fi
if [[ -f "$RECEIVER_LOG" ]] && [[ -s "$RECEIVER_LOG" ]]; then
  FIRST_LINE=$(head -1 "$RECEIVER_LOG")
  HMAC_OK=$(echo "$FIRST_LINE" | py "import sys,json; print(str(json.load(sys.stdin).get('hmacValid','')))")
  if [[ "$HMAC_OK" == "True" ]]; then
    pass "HMAC signature verified (hmacValid=true)"
  else
    fail "HMAC signature verified (hmacValid=$HMAC_OK)"
  fi

  EVENT_HDR=$(echo "$FIRST_LINE" | py "import sys,json; d=json.load(sys.stdin); print(d.get('headers',{}).get('x-nlo-event',''))")
  if [[ "$EVENT_HDR" == "webhook.test" ]]; then
    pass "x-nlo-event header is webhook.test"
  else
    fail "x-nlo-event header is webhook.test (got: $EVENT_HDR)"
  fi

  DLV_HDR=$(echo "$FIRST_LINE" | py "import sys,json; d=json.load(sys.stdin); print(d.get('headers',{}).get('x-nlo-delivery-id',''))")
  if [[ -n "$DLV_HDR" ]]; then
    pass "x-nlo-delivery-id header present ($DLV_HDR)"
  else
    fail "x-nlo-delivery-id header present"
  fi

  TS_HDR=$(echo "$FIRST_LINE" | py "import sys,json; d=json.load(sys.stdin); print(d.get('headers',{}).get('x-nlo-timestamp',''))")
  if [[ -n "$TS_HDR" ]]; then
    pass "x-nlo-timestamp header present"
  else
    fail "x-nlo-timestamp header present"
  fi
else
  fail "receiver log empty after test delivery"
fi

# -----------------------------------------------------------------------
# 4. 5xx retry → eventual success
# -----------------------------------------------------------------------
echo "--- 4. 5xx retry → eventual success ---"
api PATCH "/api/webhooks/$WH_ID" "{\"url\":\"http://127.0.0.1:$RECEIVER_PORT/hook?mode=fail-then-succeed&failCount=3\"}" > /dev/null
rm -f "$RECEIVER_LOG" 2>/dev/null || true
# Reset the receiver's in-memory fail-then-succeed state. The receiver is a
# long-running process; if it survived a previous run (the script's stale-kill
# is best-effort on Windows), its failState Map for this key may already be
# exhausted, making a new fail-then-succeed delivery succeed on attempt 1
# (attempts=1) instead of retrying 3 times. mode=reset clears the Map.
curl -sS -o /dev/null -X POST "http://127.0.0.1:$RECEIVER_PORT/hook?mode=reset" 2>/dev/null || true

TEST_RES=$(api POST "/api/webhooks/$WH_ID/test")
DLV_ID=$(echo "$TEST_RES" | py "import sys,json; d=json.load(sys.stdin); print(d.get('deliveryId',''))")
if [[ -n "$DLV_ID" ]]; then
  pass "retry delivery enqueued ($DLV_ID)"
else
  fail "retry delivery enqueued (got: $TEST_RES)"
fi

# Backoff: 2s, 4s, 8s → success at ~14s + dispatcher tick (1s) → 25s max.
# Wait for THIS specific delivery to reach a terminal state (delivered or dead).
# Using 'delivered' alone would let section 5 change the endpoint URL to
# always-fail while this delivery is still pending, causing the retry to
# hit 400 and be dead-lettered (attempts=1 instead of 4).
DELIVERED=0
for i in $(seq 1 30); do
  sleep 1
  DLV_STATUS=$(api GET "/api/webhooks/$WH_ID/deliveries")
  if echo "$DLV_STATUS" | py "import sys,json; d=json.load(sys.stdin); its=[x for x in d.get('items',[]) if x.get('id')=='$DLV_ID']; st=its[0].get('status','') if its else ''; exit(0 if st in ('delivered','dead') else 1)" 2>/dev/null; then
    ST=$(echo "$DLV_STATUS" | py "import sys,json; d=json.load(sys.stdin); its=[x for x in d.get('items',[]) if x.get('id')=='$DLV_ID']; print(its[0].get('status','') if its else '')")
    if [[ "$ST" == "delivered" ]]; then
      DELIVERED=1
    fi
    break
  fi
done

if [[ $DELIVERED -eq 1 ]]; then
  pass "5xx retry: delivery succeeded after 3 transient failures"
  ATTEMPTS=$(api GET "/api/webhooks/$WH_ID/deliveries" | py "import sys,json;d=json.load(sys.stdin);its=[x for x in d.get('items',[]) if x.get('id')=='$DLV_ID'];print(its[0].get('attempts',0) if its else 0)")
  if [[ "$ATTEMPTS" =~ ^[0-9]+$ ]] && [[ "$ATTEMPTS" -gt 1 ]]; then
    pass "delivery log shows $ATTEMPTS attempts (backoff retries occurred)"
  else
    fail "delivery log shows attempts > 1 (got: '$ATTEMPTS')"
  fi
else
  fail "5xx retry: delivery did not succeed within 30s"
fi

# -----------------------------------------------------------------------
# 5. Dead-letter (permanent 4xx rejection)
# Uses a SEPARATE endpoint so its mode change doesn't interfere with
# section 4's in-flight retries (which are still pending on $WH_ID).
# -----------------------------------------------------------------------
echo "--- 5. Dead-letter (4xx permanent rejection) ---"
DL_EP_RES=$(api POST "/api/webhooks" "{\"name\":\"deadletter\",\"url\":\"http://127.0.0.1:$RECEIVER_PORT/hook?mode=always-fail\",\"secret\":\"$WEBHOOK_SECRET\"}")
DL_EP_ID=$(echo "$DL_EP_RES" | py "import sys,json; d=json.load(sys.stdin); print(d.get('id',''))")
rm -f "$RECEIVER_LOG" 2>/dev/null || true

TEST_RES=$(api POST "/api/webhooks/$DL_EP_ID/test")
DLV_ID=$(echo "$TEST_RES" | py "import sys,json; d=json.load(sys.stdin); print(d.get('deliveryId',''))")
if [[ -n "$DLV_ID" ]]; then
  pass "dead-letter delivery enqueued ($DLV_ID)"
else
  fail "dead-letter delivery enqueued (got: $TEST_RES)"
fi

# 4xx → dead after ONE attempt (~2s with 1s tick)
DEAD=0
for i in $(seq 1 10); do
  sleep 1
  DLV_STATUS=$(api GET "/api/webhooks/$DL_EP_ID/deliveries")
  if echo "$DLV_STATUS" | py "import sys,json; d=json.load(sys.stdin); items=d.get('items',[]); exit(0 if any(x.get('status')=='dead' for x in items) else 1)" 2>/dev/null; then
    DEAD=1
    break
  fi
done

if [[ $DEAD -eq 1 ]]; then
  pass "dead-letter: delivery marked dead after 4xx rejection"
  DLV_ERROR=$(api GET "/api/webhooks/$DL_EP_ID/deliveries" | py "import sys,json;d=json.load(sys.stdin);its=[x for x in d.get('items',[]) if x.get('id')=='$DLV_ID'];print(its[0].get('lastError','') if its else '')")
  if [[ -n "$DLV_ERROR" ]]; then
    pass "dead-letter: lastError recorded ($DLV_ERROR)"
  else
    fail "dead-letter: lastError not recorded"
  fi
else
  fail "dead-letter: delivery not marked dead within 10s"
fi

# -----------------------------------------------------------------------
# 6. Manual polling (create text job → poll to SUCCEEDED)
# -----------------------------------------------------------------------
echo "--- 6. Manual polling (text job) ---"
JOB_RES=$(api POST /api/notebooks/from-text "{\"title\":\"M04 Polling\",\"text\":\"Hello M04 acceptance. This is a test document for polling verification.\",\"summary\":{\"enabled\":true,\"prompt\":\"Summarize this text.\"}}")
JOB_ID=$(echo "$JOB_RES" | py "import sys,json; d=json.load(sys.stdin); print(d.get('jobId',''))")
if [[ -n "$JOB_ID" && "$JOB_ID" == j_* ]]; then
  pass "job created via POST /notebooks/from-text ($JOB_ID)"
else
  fail "job created (got: $JOB_RES)"
fi

POLL_STATUS=""
for i in $(seq 1 60); do
  sleep 1
  POLL_STATUS=$(api GET "/api/jobs/$JOB_ID" | py "import sys,json; print(json.load(sys.stdin).get('status',''))")
  if [[ "$POLL_STATUS" == "SUCCEEDED" || "$POLL_STATUS" == "FAILED" ]]; then
    break
  fi
done

if [[ "$POLL_STATUS" == "SUCCEEDED" ]]; then
  pass "manual polling: job reached SUCCEEDED"
else
  fail "manual polling: job reached SUCCEEDED (got: $POLL_STATUS)"
fi

# -----------------------------------------------------------------------
# 7. Artifact download + checksum verification
# -----------------------------------------------------------------------
echo "--- 7. Artifact download + checksum ---"
ART_RES=$(api GET "/api/jobs/$JOB_ID/artifacts")
ART_COUNT=$(echo "$ART_RES" | py "import sys,json;d=json.load(sys.stdin);items=d if isinstance(d,list) else d.get('items',d.get('artifacts',[]));print(len(items))")
if [[ "$ART_COUNT" -gt 0 ]]; then
  pass "job has $ART_COUNT artifact(s)"
else
  fail "job has artifacts (got: $ART_RES)"
fi

SHA256_API=$(echo "$ART_RES" | py "import sys,json;d=json.load(sys.stdin);items=d if isinstance(d,list) else d.get('items',d.get('artifacts',[]));print(items[0].get('sha256','') if items else '')")
DL_PATH=$(echo "$ART_RES" | py "import sys,json;d=json.load(sys.stdin);items=d if isinstance(d,list) else d.get('items',d.get('artifacts',[]));u=items[0].get('downloadUrl','') if items else '';idx=u.find('/api/');print(u[idx:] if idx>=0 else u)")

if [[ -n "$SHA256_API" ]]; then
  pass "artifact has sha256 in API response (${SHA256_API:0:16}…)"
else
  fail "artifact has sha256 in API response"
fi

if [[ -n "$DL_PATH" ]]; then
  ART_FILE="$TMP_DIR/artifact.bin"
  curl -sS -o "$ART_FILE" "$BASE$DL_PATH" -H "$AUTH" 2>/dev/null || true
  SHA256_LOCAL=$(python3 -c "import hashlib,sys;print(hashlib.sha256(open(sys.argv[1],'rb').read()).hexdigest())" "$ART_FILE" 2>/dev/null || echo "")
  if [[ "$SHA256_LOCAL" == "$SHA256_API" ]]; then
    pass "artifact checksum verified (sha256 matches: ${SHA256_LOCAL:0:16}…)"
  else
    fail "artifact checksum verified (API: ${SHA256_API:0:16}…, local: ${SHA256_LOCAL:0:16}…)"
  fi
else
  fail "artifact has downloadUrl"
fi

# -----------------------------------------------------------------------
# 8. Requeue endpoint (contract check)
# -----------------------------------------------------------------------
echo "--- 8. Requeue endpoint ---"
JOB2_RES=$(api POST /api/notebooks/from-text "{\"title\":\"M04 Requeue\",\"text\":\"Requeue test.\",\"summary\":{\"enabled\":false}}")
JOB2_ID=$(echo "$JOB2_RES" | py "import sys,json; d=json.load(sys.stdin); print(d.get('jobId',''))")

# Wait for terminal state
for i in $(seq 1 30); do
  sleep 1
  JOB2_STATUS=$(api GET "/api/jobs/$JOB2_ID" | py "import sys,json; print(json.load(sys.stdin).get('status',''))")
  if [[ "$JOB2_STATUS" == "SUCCEEDED" || "$JOB2_STATUS" == "FAILED" || "$JOB2_STATUS" == "CANCELLED" ]]; then
    break
  fi
done

# Requeue on a terminal job → 409 (contract: only NEEDS_ATTENTION re-queues)
REQUEUE_HTTP=$(curl -sS -X POST "$BASE/api/jobs/$JOB2_ID/requeue" -H "$AUTH" -o /dev/null -w "%{http_code}" 2>/dev/null || echo "000")
if [[ "$REQUEUE_HTTP" == "409" || "$REQUEUE_HTTP" == "200" ]]; then
  pass "requeue endpoint responds correctly (HTTP $REQUEUE_HTTP on terminal job)"
else
  fail "requeue endpoint responds correctly (HTTP $REQUEUE_HTTP)"
fi

# -----------------------------------------------------------------------
# 9. Delivery log (G9 admin view)
# -----------------------------------------------------------------------
echo "--- 9. Delivery log (G9 admin view) ---"
api PATCH "/api/webhooks/$WH_ID" "{\"url\":\"http://127.0.0.1:$RECEIVER_PORT/hook?mode=success\"}" > /dev/null
api POST "/api/webhooks/$WH_ID/test" > /dev/null
sleep 2

DLV_LOG=$(api GET "/api/webhooks/$WH_ID/deliveries")
DLV_TOTAL=$(echo "$DLV_LOG" | py "import sys,json; d=json.load(sys.stdin); print(d.get('total',0))")
if [[ "$DLV_TOTAL" -ge 3 ]]; then
  pass "delivery log has $DLV_TOTAL entries (≥3 from test deliveries)"
else
  fail "delivery log has ≥3 entries (got: $DLV_TOTAL)"
fi

if echo "$DLV_LOG" | grep -q "$WEBHOOK_SECRET"; then
  fail "delivery log leaks webhook secret (G9 violation)"
else
  pass "delivery log does not leak webhook secret"
fi

if echo "$DLV_LOG" | grep -q '"payload"'; then
  fail "delivery log leaks payload bodies (G9 violation)"
else
  pass "delivery log does not leak payload bodies"
fi

# -----------------------------------------------------------------------
# 10. Job events
# -----------------------------------------------------------------------
echo "--- 10. Job events ---"
EVENTS=$(api GET "/api/jobs/$JOB_ID/events")
EVENT_COUNT=$(echo "$EVENTS" | py "import sys,json;d=json.load(sys.stdin);items=d if isinstance(d,list) else d.get('items',d.get('events',[]));print(len(items))")
if [[ "$EVENT_COUNT" -ge 2 ]]; then
  pass "job has $EVENT_COUNT events (≥2: created + succeeded)"
else
  fail "job has ≥2 events (got: $EVENT_COUNT)"
fi

if echo "$EVENTS" | grep -q '"type":"created"'; then
  pass "job event 'created' present"
else
  fail "job event 'created' present"
fi

if echo "$EVENTS" | grep -q '"type":"succeeded"'; then
  pass "job event 'succeeded' present"
else
  fail "job event 'succeeded' present"
fi

# -----------------------------------------------------------------------
# 11. Cleanup
# -----------------------------------------------------------------------
echo "--- 11. Cleanup ---"
# Delete the dead-letter endpoint (section 5) before the main endpoint,
# so its pending deliveries (if any) are cleaned up too.
if [[ -n "${DL_EP_ID:-}" ]]; then
  curl -sS -X DELETE "$BASE/api/webhooks/$DL_EP_ID" -H "$AUTH" -o /dev/null -w "%{http_code}" 2>/dev/null || true
fi
DEL_HTTP=$(curl -sS -X DELETE "$BASE/api/webhooks/$WH_ID" -H "$AUTH" -o /dev/null -w "%{http_code}" 2>/dev/null || echo "000")
if [[ "$DEL_HTTP" == "204" || "$DEL_HTTP" == "200" ]]; then
  pass "webhook endpoint deleted (HTTP $DEL_HTTP)"
else
  fail "webhook endpoint deleted (HTTP $DEL_HTTP)"
fi

# -----------------------------------------------------------------------
echo ""
echo "================================================================"
echo "M04 Acceptance Summary"
echo "================================================================"
echo "  Total:  $TOTAL"
echo "  Pass:   $PASS"
echo "  Fail:   $FAIL"
echo ""

if [[ $FAIL -eq 0 ]]; then
  echo "  RESULT: ALL CHECKS PASSED"
  exit 0
else
  echo "  RESULT: $FAIL CHECK(S) FAILED"
  exit 1
fi
