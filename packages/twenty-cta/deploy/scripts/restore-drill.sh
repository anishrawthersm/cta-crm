#!/usr/bin/env bash
# Restore drill (spec §11, AC-17): restores a backup into a throwaway Postgres 16 container,
# checks it, and writes an evidence file. Never touches the live database.
#
# Usage: restore-drill.sh <backup.dump.age> <age-identity-file> [evidence-dir]
# Run on a machine that holds the age PRIVATE key (Anish's laptop or an isolated host), not the server.
set -euo pipefail

BACKUP="${1:?backup file (.dump.age) required}"
IDENTITY="${2:?age identity (private key) file required}"
EVIDENCE_DIR="${3:-./restore-evidence}"
CONTAINER="cta-restore-drill-$$"
STARTED="$(date -u +%s)"

[[ -f "${BACKUP}" ]] || { echo "No such backup: ${BACKUP}" >&2; exit 2; }
if [[ -f "${BACKUP}.sha256" ]]; then
  (cd "$(dirname "${BACKUP}")" && sha256sum --check --quiet "$(basename "${BACKUP}").sha256")
  echo "ok: checksum matches"
fi

cleanup() { docker rm -f "${CONTAINER}" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "${CONTAINER}" -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=drill postgres:16 >/dev/null
for _ in $(seq 1 30); do
  docker exec "${CONTAINER}" pg_isready -U postgres -d drill >/dev/null 2>&1 && break
  sleep 2
done

psql_drill() { docker exec -i "${CONTAINER}" psql -U postgres -d drill -v ON_ERROR_STOP=1 -At "$@"; }

# Roles are cluster-wide and not in a pg_dump; the cta policies and grants name them, so create them first.
psql_drill -c "CREATE ROLE cta_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT; CREATE ROLE cta_router NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;" >/dev/null

age --decrypt --identity "${IDENTITY}" "${BACKUP}" | docker exec -i "${CONTAINER}" pg_restore --no-owner --exit-on-error -U postgres -d drill
echo "ok: restored"


MIGRATIONS="$(psql_drill -c "SELECT string_agg(version, ',' ORDER BY version) FROM cta.schema_migration")"
UNFORCED="$(psql_drill -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'cta' AND c.relkind = 'r' AND c.relname <> 'schema_migration' AND NOT (c.relrowsecurity AND c.relforcerowsecurity)")"
CTA_ROWS="$(psql_drill -c "SELECT (SELECT count(*) FROM cta.channel_connection) || ' connections, ' || (SELECT count(*) FROM cta.inbound_receipt) || ' receipts, ' || (SELECT count(*) FROM cta.delivery_attempt) || ' delivery attempts'")"
WORKSPACES="$(psql_drill -c "SELECT count(*) FROM core.workspace" 2>/dev/null || echo 'core.workspace not found')"
SCHEMAS="$(psql_drill -c "SELECT count(*) FROM information_schema.schemata WHERE schema_name LIKE 'workspace_%'")"

[[ "${UNFORCED}" == "0" ]] || { echo "FAIL: ${UNFORCED} cta tables without forced RLS" >&2; exit 1; }

ELAPSED=$(( $(date -u +%s) - STARTED ))
mkdir -p "${EVIDENCE_DIR}"
EVIDENCE="${EVIDENCE_DIR}/restore-drill-$(date -u +%Y%m%dT%H%M%SZ).md"
cat > "${EVIDENCE}" <<REPORT
# Restore drill $(date -u +%Y-%m-%dT%H:%M:%SZ)

| Check | Result |
|---|---|
| Backup | $(basename "${BACKUP}") |
| Restore time (RTO evidence) | ${ELAPSED} s |
| CTA migrations present | ${MIGRATIONS} |
| CTA tables without forced RLS | ${UNFORCED} |
| CTA data | ${CTA_ROWS} |
| Twenty workspaces | ${WORKSPACES} (${SCHEMAS} workspace schemas) |
REPORT
echo "ok: restore drill passed in ${ELAPSED}s; evidence in ${EVIDENCE}"
