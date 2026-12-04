#!/usr/bin/env bash
# =============================================================================
# NLO — unit test for the web-build trigger logic in deploy/deploy.sh
#
# Self-contained: creates a throwaway fake git repo, extracts the decision
# block from deploy.sh (kept in sync by line markers), and asserts the
# NEED_WEB_BUILD / MANIFEST_CHANGED outcomes for the key scenarios. Does
# NOT touch the real repo, the production host, or any service.
#
# Usage:  bash deploy/test/deploy-web-build.test.sh
# Exit:   0 = all assertions pass, 1 = failure
# =============================================================================
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$SCRIPT_DIR/../.." && pwd)"
DEPLOY_SH="$REPO/deploy/deploy.sh"
[ -f "$DEPLOY_SH" ] || { echo "FAIL: $DEPLOY_SH not found"; exit 1; }

PASS=0
FAIL=0
assert_eq() { # <label> <expected> <actual>
  if [ "$2" = "$3" ]; then
    PASS=$((PASS + 1)); printf '  ok   - %s\n' "$1"
  else
    FAIL=$((FAIL + 1)); printf '  FAIL - %s (expected %q, got %q)\n' "$1" "$2" "$3"
  fi
}
assert_reason_prefix() { # <label> <prefix> <reason>
  case "$3" in
    "$2"*) PASS=$((PASS + 1)); printf '  ok   - %s (%s)\n' "$1" "$3" ;;
    *) FAIL=$((FAIL + 1)); printf '  FAIL - %s (reason: %s)\n' "$1" "$3" ;;
  esac
}

# Extract the web-build decision block from deploy.sh: from the
# "MANIFEST_CHANGED=0" line to the THIRD standalone "fi" — the first closes
# the if/elif/elif chain, the second the FIRST_DEPLOY guard, the third the
# final "if FIRST_DEPLOY=1" that sets NEED_WEB_BUILD.
DECISION_BLOCK=$(awk '
  /^MANIFEST_CHANGED=0$/ { grab = 1 }
  grab {
    print
    if ($0 == "fi") { fi_count++; if (fi_count >= 3) exit }
  }
' "$DEPLOY_SH")
[ -n "$DECISION_BLOCK" ] || { echo "FAIL: could not extract decision block from deploy.sh"; exit 1; }
# Sanity: the extracted block must reference the variables we stub.
case "$DECISION_BLOCK" in
  *NEED_WEB_BUILD*) ;;
  *) echo "FAIL: extracted block missing NEED_WEB_BUILD"; exit 1 ;;
esac
case "$DECISION_BLOCK" in
  *PREV_DEPLOYED*) ;;
  *) echo "FAIL: extracted block missing PREV_DEPLOYED (first-deploy guard)"; exit 1 ;;
esac

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
FAKE="$TMP/fake-repo"
mkdir -p "$FAKE"
cd "$FAKE"
git init -q .
git config user.email t@t
git config user.name t

commit_file() { # <path> <content>
  mkdir -p "$(dirname "$1")"
  printf '%s\n' "$2" > "$1"
  git add -A
  git commit -qm "add $1"
}

run_decision() { # <OLD_SHA> <DEPLOY_SHA> <PREV_DEPLOYED>
  # Provide the git-diff surface the decision block uses.
  OLD_SHA="$1"
  DEPLOY_SHA="$2"
  PREV_DEPLOYED="$3"
  CHANGED=$(git diff --name-only "$OLD_SHA" "$DEPLOY_SHA" -- package.json package-lock.json apps/server/python-requirements.txt 2>/dev/null || true)
  # shellcheck disable=SC1090
  eval "$DECISION_BLOCK"
}

# --------------------------------------------------------------- scenario 1
# Web source changed between old and new commit -> build required,
# full (dev) npm ci required.
commit_file package.json '{}'
commit_file apps/server/src/main.ts 'old'
SHA_A=$(git rev-parse HEAD)
commit_file apps/web/src/App.tsx 'new'
SHA_B=$(git rev-parse HEAD)

run_decision "$SHA_A" "$SHA_B" "none"
assert_eq "S1 web change detected -> NEED_WEB_BUILD=1" "1" "$NEED_WEB_BUILD"
assert_eq "S1 MANIFEST_CHANGED=0 (only web changed)" "0" "$MANIFEST_CHANGED"
assert_reason_prefix "S1 reason" "web sources changed" "$WEB_REASON"

# --------------------------------------------------------------- scenario 2
# Only a server file changed -> NO web build (dist present).
# The dist artifact is committed in its own commit so S2's range
# (SHA_B -> SHA_C) contains ONLY the server file change.
commit_file apps/web/dist/index.html '<html></html>'
SHA_B2=$(git rev-parse HEAD)
commit_file apps/server/src/api.ts 'new'
SHA_C=$(git rev-parse HEAD)
run_decision "$SHA_B2" "$SHA_C" "abc1234"
assert_eq "S2 server-only change -> NEED_WEB_BUILD=0" "0" "$NEED_WEB_BUILD"
assert_eq "S2 MANIFEST_CHANGED=0" "0" "$MANIFEST_CHANGED"

# --------------------------------------------------------------- scenario 3
# Root manifest changed but web sources did not -> manifest install,
# and web build still required (package.json is in the web-change set).
commit_file package.json '{"changed":true}'
SHA_D=$(git rev-parse HEAD)
run_decision "$SHA_C" "$SHA_D" "abc1234"
assert_eq "S3 manifest change -> NEED_WEB_BUILD=1" "1" "$NEED_WEB_BUILD"
assert_eq "S3 MANIFEST_CHANGED=1" "1" "$MANIFEST_CHANGED"

# --------------------------------------------------------------- scenario 4
# dist missing (no index.html) -> build required even without diff changes.
rm -f apps/web/dist/index.html
run_decision "$SHA_C" "$SHA_C" "abc1234"
assert_eq "S4 dist missing -> NEED_WEB_BUILD=1" "1" "$NEED_WEB_BUILD"
assert_reason_prefix "S4 reason" "apps/web/dist missing" "$WEB_REASON"
# Restore the on-disk dist for the scenarios that assume it is present.
echo '<html></html>' > apps/web/dist/index.html

# --------------------------------------------------------------- scenario 5
# First deploy (HEAD == target, no recorded previous commit, no web files
# in the diff) -> build. Use a true no-op range (same sha on both sides).
run_decision "$SHA_C" "$SHA_C" "none"
assert_eq "S5 first deploy -> NEED_WEB_BUILD=1" "1" "$NEED_WEB_BUILD"

# --------------------------------------------------------------- scenario 6
# Re-deploy no-op with a recorded previous commit and dist present -> no build.
# (Uses the S2 range: no web files in the diff, dist present on disk.)
run_decision "$SHA_B2" "$SHA_C" "abc1234"
assert_eq "S6 no-op re-deploy, dist present -> NEED_WEB_BUILD=0" "0" "$NEED_WEB_BUILD"

# --------------------------------------------------------------- scenario 7
# package-lock.json change -> full manifest change (and lock is in the
# web-change set, so a build is triggered too).
commit_file package-lock.json '{"lockfileVersion":3}'
SHA_E=$(git rev-parse HEAD)
run_decision "$SHA_D" "$SHA_E" "abc1234"
assert_eq "S7 lock change -> MANIFEST_CHANGED=1" "1" "$MANIFEST_CHANGED"
assert_eq "S7 lock change -> NEED_WEB_BUILD=1 (lock is in web set)" "1" "$NEED_WEB_BUILD"

echo
echo "deploy-web-build.test: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
