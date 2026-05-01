#!/usr/bin/env bash
set -euo pipefail

TIMEOUT_TEST=120
TIMEOUT_LINT=60

has_head() {
  git rev-parse --verify HEAD >/dev/null 2>&1
}

case "${1:-}" in
  pytest)
    timeout "$TIMEOUT_TEST" python -m pytest -x 2>&1 || true
    ;;
  npm_test)
    timeout "$TIMEOUT_TEST" npm test 2>&1 || true
    ;;
  node_check)
    timeout "$TIMEOUT_LINT" node --check 2>&1 || true
    ;;
  npm_lint)
    timeout "$TIMEOUT_LINT" npm run lint 2>&1 || true
    ;;
  eslint)
    shift
    timeout "$TIMEOUT_LINT" npx eslint "$@" 2>&1 || true
    ;;
  *)
    echo "SAFE_RUNNER_REJECTED: unknown command '$1'"
    exit 2
    ;;
esac
