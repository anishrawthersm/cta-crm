#!/usr/bin/env bash
# One command to open the CTA CRM on this computer with demo data (docs/cta/guides/open-and-verify.md).
# Needs Docker Desktop and Node 26. Nothing is sent anywhere: email, AI and messaging stay off.
set -euo pipefail

CTA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$(cd "${CTA_DIR}/../twenty-apps/internal/cta-crm" && pwd)"
REPO_DIR="$(cd "${CTA_DIR}/../.." && pwd)"
ENV_FILE="${CTA_DIR}/deploy/.env.demo"
COMPOSE=(docker compose --env-file "${ENV_FILE}" -f "${CTA_DIR}/deploy/docker-compose.demo.yml")
YARN=(node "${REPO_DIR}/.yarn/releases/yarn-4.18.1.cjs")
# Seeded dev-admin token of the public twenty-app-dev image (not a secret; also in the app's vitest config).
DEV_TOKEN="$(grep -o "'eyJ[^']*'" "${APP_DIR}/vitest.config.ts" | tr -d "'")"

command -v docker >/dev/null || { echo "Docker Desktop is not installed. Install it, restart, then run this again." >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker is installed but not running. Start Docker Desktop, then run this again." >&2; exit 1; }

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "CTA_INTERNAL_API_TOKEN=$(openssl rand -hex 24)" > "${ENV_FILE}"
fi
grep -q '^TWENTY_DEV_TOKEN=' "${ENV_FILE}" || echo "TWENTY_DEV_TOKEN=${DEV_TOKEN}" >> "${ENV_FILE}"
# Local key for encrypting stored payloads; the engine image refuses to start without one.
grep -q '^CTA_PAYLOAD_ENCRYPTION_KEYS=' "${ENV_FILE}" || echo "CTA_PAYLOAD_ENCRYPTION_KEYS=demo1:$(openssl rand -base64 32)" >> "${ENV_FILE}"
set -a; source "${ENV_FILE}"; set +a

echo "1/5 Starting Twenty and the CTA engine (first run downloads images, ~5-10 minutes)…"
"${COMPOSE[@]}" up -d --build

wait_for() {
  for _ in $(seq 1 120); do curl --silent --fail "$2" >/dev/null && { echo "    ok: $1"; return 0; }; sleep 5; done
  echo "FAIL: $1 did not start ($2). See: docker compose -f deploy/docker-compose.demo.yml logs" >&2; exit 1
}
echo "2/5 Waiting for services…"
wait_for "Twenty" "http://localhost:2021/healthz"
wait_for "CTA engine" "http://localhost:3010/readyz"

echo "3/5 Installing the CTA app into Twenty…"
(cd "${APP_DIR}" && "${YARN[@]}" install >/dev/null && TWENTY_API_URL=http://localhost:2021 TWENTY_API_KEY="${DEV_TOKEN}" npx --yes twenty@2.68.0 app apply --create)

echo "4/5 Loading synthetic demo data…"
(cd "${APP_DIR}" && TWENTY_API_URL=http://localhost:2021 TWENTY_API_KEY="${DEV_TOKEN}" CTA_INTERNAL_API_TOKEN="${CTA_INTERNAL_API_TOKEN}" "${YARN[@]}" seed:demo)

echo "5/5 Opening http://localhost:2021 — choose 'Continue with Email' and use the prefilled demo login."
(command -v xdg-open >/dev/null && xdg-open http://localhost:2021) || (command -v open >/dev/null && open http://localhost:2021) || true
echo "Then press Ctrl+K and pick 'CRM health and demo' or 'Talk to CRM'. Stop everything with: docker compose -f deploy/docker-compose.demo.yml down"
