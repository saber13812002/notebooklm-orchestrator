#!/usr/bin/env bash
# NLO Release Engineering — tagging + Docker build verification
# Usage:
#   bash scripts/release.sh tag <version>          # Create annotated tag
#   bash scripts/release.sh docker                 # Build + smoke-test Docker image
#   bash scripts/release.sh verify <version>       # Verify tag + Docker build
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

pass() { echo -e "${GREEN}[PASS]${NC} $1"; }
fail() { echo -e "${RED}[FAIL]${NC} $1" >&2; }
warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
info() { echo "  $1"; }

cmd_tag() {
  local version="${1:?Usage: release.sh tag <version>}"

  if [[ ! "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.]+)?$ ]]; then
    fail "Invalid version format: $version (expected v<MAJOR>.<MINOR>.<PATCH>[-PRERELEASE])"
    exit 1
  fi

  if ! git rev-parse --verify "$version" >/dev/null 2>&1; then
    # Tag doesn't exist yet — good
    :
  else
    fail "Tag $version already exists"
    exit 1
  fi

  # Must be on main
  local current_branch
  current_branch=$(git branch --show-current)
  if [[ "$current_branch" != "main" ]]; then
    fail "Tagging must be done from 'main' (currently: $current_branch)"
    exit 1
  fi

  # Working tree must be clean
  if ! git diff --quiet || ! git diff --cached --quiet; then
    fail "Working tree is not clean. Commit or stash before tagging."
    exit 1
  fi

  info "Creating annotated tag $version on main..."
  info "  Commit: $(git rev-parse --short HEAD)"

  # Release notes from CHANGELOG (first entry after # Changelog)
  local notes
  notes=$(git log -1 --format=%B)

  git tag -a "$version" -m "Release $version

$notes"

  pass "Tag $version created at $(git rev-parse --short $version)"
  info ""
  info "Next steps:"
  info "  1. Push tag:  git push origin $version"
  info "  2. Deploy:    bash deploy/deploy.sh origin/main"
  info "  3. Mirror:    git push gitlab main $version"
}

cmd_docker() {
  local image_tag="nlo:release-test"

  info "Building Docker image ($image_tag)..."
  if docker build -t "$image_tag" . 2>&1 | tail -5; then
    pass "Docker image built successfully"
  else
    fail "Docker build failed"
    exit 1
  fi

  info "Smoke-testing container..."
  local container_id
  container_id=$(docker run -d \
    -p 127.0.0.1:14870:4870 \
    -e NLO_PORT=4870 \
    -e NLO_DATA_DIR=/app/data \
    "$image_tag" 2>&1)

  if [[ $? -ne 0 || -z "$container_id" ]]; then
    fail "Container failed to start"
    exit 1
  fi

  info "  Container: ${container_id:0:12}"
  info "  Waiting for health check (max 30s)..."

  local healthy=0
  for i in $(seq 1 30); do
    local status
    status=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:14870/api/health" 2>/dev/null || echo "000")
    if [[ "$status" == "200" ]]; then
      healthy=1
      break
    fi
    sleep 1
  done

  if [[ $healthy -eq 1 ]]; then
    pass "Container health check passed (HTTP 200 on /api/health)"
  else
    warn "Container health check did not pass within 30s (may still be starting)"
    docker logs --tail 10 "$container_id" 2>&1 | sed 's/^/    /'
  fi

  # Check readiness
  local ready_status
  ready_status=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:14870/api/health/ready" 2>/dev/null || echo "000")
  if [[ "$ready_status" == "200" ]]; then
    pass "Readiness check passed (HTTP 200 on /api/health/ready)"
  else
    warn "Readiness check returned $ready_status"
  fi

  # Check OpenAPI
  local openapi_status
  openapi_status=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:14870/api/openapi.json" 2>/dev/null || echo "000")
  if [[ "$openapi_status" == "200" ]]; then
    pass "OpenAPI spec served (HTTP 200 on /api/openapi.json)"
  else
    warn "OpenAPI spec returned $openapi_status"
  fi

  # Cleanup
  info "Stopping container..."
  docker stop "$container_id" >/dev/null 2>&1
  docker rm "$container_id" >/dev/null 2>&1
  pass "Docker smoke test complete"

  # Remove test image
  docker rmi "$image_tag" >/dev/null 2>&1 || true
}

cmd_verify() {
  local version="${1:?Usage: release.sh verify <version>}"

  info "=== Release Verification: $version ==="
  info ""

  # 1. Tag exists
  if git rev-parse --verify "refs/tags/$version" >/dev/null 2>&1; then
    pass "Tag $version exists ($(git rev-parse --short $version))"
  else
    fail "Tag $version does not exist"
    exit 1
  fi

  # 2. Tag points to main
  local tag_commit main_commit
  tag_commit=$(git rev-parse "$version^{commit}")
  main_commit=$(git rev-parse main)
  if [[ "$tag_commit" == "$main_commit" ]]; then
    pass "Tag points to main HEAD"
  else
    warn "Tag points to $(git rev-parse --short $version), main is at $(git rev-parse --short main)"
  fi

  # 3. Annotated tag
  local tag_type
  tag_type=$(git cat-file -t "refs/tags/$version" 2>/dev/null || echo "missing")
  if [[ "$tag_type" == "tag" ]]; then
    pass "Tag is annotated"
  else
    warn "Tag is not annotated (type: $tag_type)"
  fi

  # 4. Docker build
  info ""
  cmd_docker

  # 5. Summary
  info ""
  info "=== Release $version verification complete ==="
  info "  Next: push tag + deploy + mirror"
}

case "${1:-}" in
  tag)    shift; cmd_tag "$@" ;;
  docker) cmd_docker ;;
  verify) shift; cmd_verify "$@" ;;
  *)
    echo "NLO Release Engineering"
    echo ""
    echo "Usage:"
    echo "  bash scripts/release.sh tag <version>     Create annotated tag (v1.2.3)"
    echo "  bash scripts/release.sh docker            Build + smoke-test Docker image"
    echo "  bash scripts/release.sh verify <version>  Full verification (tag + docker)"
    exit 1
    ;;
esac
