#!/usr/bin/env bash
# Fresh-install and readiness check for the local stack (spec §12 milestone 0 exit).
# Starts Twenty (server, worker, Postgres, Redis) with Docker Compose, applies the CTA
# migrations to the same database, starts the CTA ingress and checks both readiness endpoints.
#
# Usage: scripts/check-local-stack.sh [--build] [--keep]
#   --build  build the fork image from packages/twenty-docker/twenty/Dockerfile
#   --keep   leave the stack running afterwards
set -euo pipefail

CTA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "${CTA_DIR}/../.." && pwd)"
PROJECT="cta-local-check"
PG_PORT="${CTA_LOCAL_PG_PORT:-55432}"
INGRESS_PORT="${CTA_INGRESS_PORT:-3010}"
BUILD=false
KEEP=false

for argument in "$@"; do
  case "${argument}" in
    --build) BUILD=true ;;
    --keep) KEEP=true ;;
    *) echo "Unknown argument: ${argument}" >&2; exit 2 ;;
  esac
done

COMPOSE_FILES=(-f "${REPO_DIR}/packages/twenty-docker/docker-compose.yml" -f "${CTA_DIR}/docker-compose.local.yml")
if [[ "${BUILD}" == true ]]; then
  COMPOSE_FILES+=(-f "${CTA_DIR}/docker-compose.build.yml")
fi

# Throwaway values for a local check only; production secrets come from the host's secret store.
export SERVER_URL="http://localhost:3000"
export ENCRYPTION_KEY="${ENCRYPTION_KEY:-$(openssl rand -base64 32)}"
export STORAGE_TYPE="local"
export CTA_LOCAL_PG_PORT="${PG_PORT}"

compose() { docker compose -p "${PROJECT}" "${COMPOSE_FILES[@]}" "$@"; }

INGRESS_PID=""
cleanup() {
  if [[ -n "${INGRESS_PID}" ]]; then kill "${INGRESS_PID}" 2>/dev/null || true; fi
  if [[ "${KEEP}" != true ]]; then compose down -v --remove-orphans >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

wait_for() {
  local name="$1" url="$2" attempts="$3"
  for ((attempt = 1; attempt <= attempts; attempt++)); do
    if curl --silent --fail "${url}" >/dev/null; then
      echo "ok: ${name} ready (${url})"
      return 0
    fi
    sleep 5
  done
  echo "FAIL: ${name} not ready after $((attempts * 5))s (${url})" >&2
  return 1
}

if [[ "${BUILD}" == true ]]; then
  compose build server
fi

# Start the worker only after the server is healthy: a first boot runs migrations and can
# outlast the compose healthcheck window.
compose up -d db redis server
if ! wait_for "Twenty server" "http://localhost:3000/healthz" 60; then
  compose logs --tail 100 server >&2
  exit 1
fi
for ((attempt = 1; attempt <= 12; attempt++)); do
  [[ "$(docker inspect --format '{{.State.Health.Status}}' "$(compose ps -q server)")" == healthy ]] && break
  sleep 5
done
compose up -d worker

export CTA_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:${PG_PORT}/default"
(cd "${CTA_DIR}" && yarn db:migrate)

(cd "${CTA_DIR}" && CTA_INGRESS_PORT="${INGRESS_PORT}" yarn ingress:start >/tmp/cta-ingress-check.log 2>&1) &
INGRESS_PID=$!
wait_for "CTA ingress" "http://localhost:${INGRESS_PORT}/readyz" 12

echo "Local stack check passed."
