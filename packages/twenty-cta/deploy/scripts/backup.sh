#!/usr/bin/env bash
# Encrypted Postgres backup for the CTA CRM VM (Twenty and the cta schema share one database).
# Run from cron or a systemd timer every 4 hours (DEPLOYMENT_PLAN.md §5). Needs: docker, age,
# and the aws CLI only when BACKUP_S3_URI is set. The server holds the age PUBLIC key only.
set -euo pipefail

ENV_FILE="${ENV_FILE:-/etc/cta-crm/prod.env}"
COMPOSE_FILE="${COMPOSE_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/docker-compose.prod.yml}"
# shellcheck disable=SC1090
set -a; source "${ENV_FILE}"; set +a

: "${BACKUP_DIR:?BACKUP_DIR is required}"
: "${BACKUP_AGE_RECIPIENT:?BACKUP_AGE_RECIPIENT (age public key) is required}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="${BACKUP_DIR}/cta-crm-${STAMP}.dump.age"

mkdir -p "${BACKUP_DIR}"
umask 077

# Custom format so pg_restore can restore selectively; streamed straight into age, never written in clear.
docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" exec -T db \
  pg_dump --format=custom --no-owner --username "${PG_DATABASE_USER}" "${PG_DATABASE_NAME}" \
  | age --recipient "${BACKUP_AGE_RECIPIENT}" --output "${TARGET}.partial"
mv "${TARGET}.partial" "${TARGET}"
sha256sum "${TARGET}" > "${TARGET}.sha256"

if [[ -n "${BACKUP_S3_URI:-}" ]]; then
  aws s3 cp --only-show-errors "${TARGET}" "${BACKUP_S3_URI%/}/"
  aws s3 cp --only-show-errors "${TARGET}.sha256" "${BACKUP_S3_URI%/}/"
fi

find "${BACKUP_DIR}" -name 'cta-crm-*.dump.age*' -mtime +"${RETENTION_DAYS}" -delete
echo "backup ok: ${TARGET} ($(du -h "${TARGET}" | cut -f1))"
