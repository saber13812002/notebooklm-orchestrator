#!/usr/bin/env bash
#
# RAG + Bale/Telegram — turnkey bundle example (loopback, mock or live server)
#
# What it does, in order:
#   1. Health check
#   2. Creates a scoped RAG token (assumes NLO_ADMIN_TOKEN in the environment)
#   3. Registers a webhook to a local listener
#   4. POSTs a bundle with the full rag + botGate body
#   5. Polls GET /api/v1/bundles/$ID until terminal
#   6. Calls GET /api/v1/bundles/$ID/relay?type=deep_dive&public=1
#   7. Downloads the artifact with a Range request (shows 206) + sha256 match
#
# Required env:
#   BASE_URL        — NLO base URL (default http://127.0.0.1:4870)
#   NLO_ADMIN_TOKEN — an admin token (bootstrap:admin)
#
# Optional env:
#   RECEIVER_PORT   — local webhook listener port (default 18791)
#   NLO_RELAY_BASE_URL — if set, relay ?public=1 returns {url,sizeBytes,sha256};
#                        otherwise it is ignored and relay returns a 302.
#
# Prereqs: curl, python3 (JSON parsing + sha256 — no node assumed).
#
# Usage:
#   export NLO_ADMIN_TOKEN='nlo_admin_<hex>'
#   export BASE_URL='http://127.0.0.1:4870'
#   bundle-rag-bot.sh
#
# This is a documentation example: it is runnable but assumes a live server with
# auth enabled and a mock (or live) provider. It does NOT clean up the RAG token
# or webhook it creates — revoke them manually after the demo (see below).
#
set -euo pipefail

BASE="${BASE_URL:-http://127.0.0.1:4870}"
ADMIN="${NLO_ADMIN_TOKEN:-}"
RECEIVER_PORT="${RECEIVER_PORT:-18791}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

if [[ -z "$ADMIN" ]]; then
  echo "ERROR: NLO_ADMIN_TOKEN is required" >&2
  echo "Usage: export NLO_ADMIN_TOKEN='nlo_admin_<hex>' ; bundle-rag-bot.sh" >&2
  exit 1
fi

ADMIN_AUTH="Authorization: Bearer $ADMIN"
JSON="Content-Type: application/json"
pass() { echo "  [OK]   $1"; }
fail() { echo "  [FAIL] $1" >&2; exit 1; }

py() { python3 -c "$1" 2>/dev/null; }
json_field() { # $1=json $2=python expr over d
  echo "$1" | py "import sys,json; d=json.load(sys.stdin); $2"
}

echo "================================================================"
echo "RAG + Bale/Telegram — bundle example"
echo "================================================================"
echo "BASE_URL:  $BASE"
echo "RECEIVER:  127.0.0.1:$RECEIVER_PORT"
echo ""

# -----------------------------------------------------------------------
echo "--- 1. Health ---"
HEALTH=$(curl -sS "$BASE/api/health" 2>/dev/null || echo "")
if echo "$HEALTH" | grep -q '"ok":true'; then
  pass "server is healthy"
else
  fail "server is healthy (got: $HEALTH)"
fi

# -----------------------------------------------------------------------
echo "--- 2. Create RAG token (scoped) ---"
TOKEN_RES=$(curl -sS -X POST "$BASE/api/v1/tokens" \
  -H "$ADMIN_AUTH" -H "$JSON" \
  -d '{"name":"rag-service","scopes":["jobs:write","jobs:read","jobs:download"]}')
TOKEN=$(echo "$TOKEN_RES" | json_field "print(d.get('plaintext',''))")
TOKEN_ID=$(echo "$TOKEN_RES" | json_field "print(d.get('token',{}).get('id',''))")
[[ -n "$TOKEN" && "$TOKEN" == nlo_* ]] || fail "RAG token created (got: $TOKEN_RES)"
pass "RAG token created ($TOKEN_ID, ${TOKEN:0:12}...)"
AUTH="Authorization: Bearer $TOKEN"

# -----------------------------------------------------------------------
echo "--- 3. Register webhook to local listener ---"
WEBHOOK_SECRET="rag-demo-secret-$(date +%s)"
WEBHOOK_URL="http://127.0.0.1:$RECEIVER_PORT/hooks/nlo"
# Note: loopback delivery requires NLO_WEBHOOK_ALLOW_LOOPBACK=true on the server,
# otherwise the test delivery is dead-lettered as ssrf_blocked (still 202 here).
WH_RES=$(curl -sS -X POST "$BASE/api/v1/webhooks" \
  -H "$ADMIN_AUTH" -H "$JSON" \
  -d "{\"name\":\"rag-demo\",\"url\":\"$WEBHOOK_URL\",\"secret\":\"$WEBHOOK_SECRET\",\"events\":[\"job.succeeded\",\"job.failed\"]}")
WH_ID=$(echo "$WH_RES" | json_field "print(d.get('id',''))")
[[ -n "$WH_ID" && "$WH_ID" == whk_* ]] || fail "webhook registered (got: $WH_RES)"
pass "webhook registered ($WH_ID)"

# Optional: enqueue a manual test delivery to confirm the receiver + HMAC path.
# (Only meaningful if a listener is actually bound to $RECEIVER_PORT.)
curl -sS -X POST "$BASE/api/v1/webhooks/$WH_ID/test" -H "$ADMIN_AUTH" -o /dev/null 2>/dev/null || true

# -----------------------------------------------------------------------
echo "--- 4. Create bundle (full rag + botGate body) ---"
BUNDLE_RES=$(curl -sS -X POST "$BASE/api/v1/bundles" \
  -H "$AUTH" -H "$JSON" \
  -d '{
    "content": "رگر (RAG) روشی برای پاسخ‌دهی به سؤالات با استفاده از اسناد خارجی است که در زمان اجرا بازیابی می‌شوند.",
    "language": "fa",
    "title": "RAG در مقابل fine-tuning",
    "items": ["deep_dive", "audio_summary", "text_summary", "blog_post", "short_video"],
    "rag": {
      "source": "rag.ai.ismc.ir",
      "query": "تفاوت RAG و fine-tuning چیست؟",
      "answer": "رگر اسناد را در زمان اجرا بازیابی می‌کند و پاسخ را به آن‌ها نسبت می‌دهد.",
      "citations": ["doc-7f3a", "doc-9c11"],
      "userId": "u-1042",
      "notebookPublicUrl": "https://notebooklm.google.com/notebook/abc123",
      "radioTab": { "channel": "ایس‌ام‌سی", "program": "پادکست هفتگی", "linked": true }
    },
    "botGate": {
      "bot": "telegram",
      "freeItems": 3,
      "requiresLogin": true,
      "loginPrompt": "برای دریافت مابقی محتوا، ربات تلگرام/بله را استارت کنید و وارد شوید.",
      "botUrl": "https://t.me/nlo_rag_bot"
    },
    "webhookUrl": "https://rag.ai.ismc.ir/hooks/nlo"
  }')
BUNDLE_ID=$(echo "$BUNDLE_RES" | json_field "print(d.get('bundleId',''))")
[[ -n "$BUNDLE_ID" && "$BUNDLE_ID" == b_* ]] || fail "bundle created (got: $BUNDLE_RES)"
ITEM_COUNT=$(echo "$BUNDLE_RES" | json_field "print(len(d.get('items',[])))")
pass "bundle created ($BUNDLE_ID, $ITEM_COUNT items queued)"

# -----------------------------------------------------------------------
echo "--- 5. Poll bundle until terminal ---"
BUNDLE_STATUS=""
for i in $(seq 1 120); do
  sleep 1
  BUNDLE_STATUS=$(curl -sS "$BASE/api/v1/bundles/$BUNDLE_ID" -H "$AUTH" \
    | json_field "print(d.get('status',''))")
  if [[ "$BUNDLE_STATUS" == "completed" || "$BUNDLE_STATUS" == "partial" || "$BUNDLE_STATUS" == "failed" ]]; then
    break
  fi
done
case "$BUNDLE_STATUS" in
  completed|partial|failed) pass "bundle reached terminal status: $BUNDLE_STATUS" ;;
  *) fail "bundle did not reach terminal status within 120s (last: '$BUNDLE_STATUS')" ;;
esac

# Capture the deep_dive job + first audio artifact id (for the Range download).
DEEP_JOB=$(curl -sS "$BASE/api/v1/bundles/$BUNDLE_ID" -H "$AUTH" | py "
import sys,json
d=json.load(sys.stdin)
for it in d.get('items',[]):
    if it.get('type')=='deep_dive':
        arts=it.get('artifacts') or []
        audio=[a for a in arts if (a.get('mediaType') or '').startswith('audio/')]
        a=(audio or arts)[0] if (audio or arts) else None
        print(it.get('jobId','') if a is None else it.get('jobId','')+'|'+a.get('id',''))
        break
")
DEEP_JOB_ID="${DEEP_JOB%%|*}"
DEEP_ART_ID="${DEEP_JOB##*|}"
DEEP_SHA=$(curl -sS "$BASE/api/v1/bundles/$BUNDLE_ID" -H "$AUTH" | py "
import sys,json
d=json.load(sys.stdin)
for it in d.get('items',[]):
    if it.get('type')=='deep_dive':
        arts=it.get('artifacts') or []
        audio=[a for a in arts if (a.get('mediaType') or '').startswith('audio/')]
        a=(audio or arts)[0] if (audio or arts) else None
        print(a.get('sha256','') if a else '')
        break
")
echo "  deep_dive job=$DEEP_JOB_ID artifact=$DEEP_ART_ID sha256=${DEEP_SHA:0:12}..."

# -----------------------------------------------------------------------
echo "--- 6. Relay public URL (type=deep_dive&public=1) ---"
RELAY_RES=$(curl -sS "$BASE/api/v1/bundles/$BUNDLE_ID/relay?type=deep_dive&public=1" -H "$AUTH")
RELAY_URL=$(echo "$RELAY_RES" | json_field "print(d.get('url',''))")
if [[ -n "$RELAY_URL" ]]; then
  pass "relay returned public URL: $RELAY_URL"
  RELAY_SHA=$(echo "$RELAY_RES" | json_field "print(d.get('sha256',''))")
  echo "  sizeBytes=$(echo "$RELAY_RES" | json_field "print(d.get('sizeBytes',''))") sha256=${RELAY_SHA:0:12}..."
else
  # No NLO_RELAY_BASE_URL configured → 302 redirect instead of 200 JSON.
  echo "  (no NLO_RELAY_BASE_URL set; relay returned a 302, not JSON)"
  pass "relay responded (302 mode; set NLO_RELAY_BASE_URL for {url,sizeBytes,sha256})"
fi

# -----------------------------------------------------------------------
echo "--- 7. Range download (206) + sha256 match ---"
if [[ -n "$DEEP_ART_ID" ]]; then
  # First 1024 bytes → expect 206 Partial Content.
  RANGE_HTTP=$(curl -sS -o "$TMP_DIR/chunk.bin" -w "%{http_code}" \
    -H "$AUTH" -H "Range: bytes=0-1023" \
    "$BASE/api/v1/jobs/$DEEP_JOB_ID/artifacts/$DEEP_ART_ID/stream")
  if [[ "$RANGE_HTTP" == "206" ]]; then
    pass "Range request returned 206 Partial Content"
  else
    fail "Range request expected 206 (got $RANGE_HTTP)"
  fi

  # Full download → verify sha256 against the bundle artifact.
  curl -sS -o "$TMP_DIR/podcast.mp3" -H "$AUTH" \
    "$BASE/api/v1/jobs/$DEEP_JOB_ID/artifacts/$DEEP_ART_ID/stream"
  LOCAL_SHA=$(python3 -c "import hashlib,sys;print(hashlib.sha256(open(sys.argv[1],'rb').read()).hexdigest())" "$TMP_DIR/podcast.mp3" 2>/dev/null || echo "")
  if [[ -n "$DEEP_SHA" && "$LOCAL_SHA" == "$DEEP_SHA" ]]; then
    pass "artifact sha256 matches (${LOCAL_SHA:0:12}...)"
  else
    fail "artifact sha256 mismatch (api=${DEEP_SHA:0:12}... local=${LOCAL_SHA:0:12}...)"
  fi
else
  echo "  (no deep_dive audio artifact available in this run — skipping Range/sha256)"
fi

# -----------------------------------------------------------------------
echo ""
echo "================================================================"
echo "Done. Remember to clean up the demo credentials:"
echo "  curl -X DELETE $BASE/api/v1/tokens/$TOKEN_ID -H '$ADMIN_AUTH'"
echo "  curl -X DELETE $BASE/api/v1/webhooks/$WH_ID -H '$ADMIN_AUTH'"
echo "================================================================"
