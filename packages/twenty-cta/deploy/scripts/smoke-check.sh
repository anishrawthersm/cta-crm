#!/usr/bin/env bash
# Post-deploy smoke check: Twenty health, CTA readiness through Caddy, internal API hidden, TLS expiry.
set -euo pipefail

DOMAIN="${1:?domain required, e.g. crm.centraltradeagency.co.in}"
fail() { echo "FAIL: $*" >&2; exit 1; }

curl --silent --fail "https://${DOMAIN}/healthz" >/dev/null || fail "Twenty /healthz"
echo "ok: Twenty healthy"

status="$(curl --silent --output /dev/null --write-out '%{http_code}' "https://${DOMAIN}/u/v1/preferences?t=invalid")"
[[ "${status}" == "404" ]] || fail "CTA ingress not reachable through Caddy (got ${status})"
echo "ok: CTA ingress reachable"

status="$(curl --silent --output /dev/null --write-out '%{http_code}' -X POST "https://${DOMAIN}/internal/v1/messages")"
[[ "${status}" == "404" ]] || fail "internal API is exposed publicly (got ${status})"
echo "ok: internal API not public"

expiry="$(echo | openssl s_client -servername "${DOMAIN}" -connect "${DOMAIN}:443" 2>/dev/null | openssl x509 -noout -enddate | cut -d= -f2)"
days=$(( ( $(date -d "${expiry}" +%s) - $(date +%s) ) / 86400 ))
(( days > 14 )) || fail "TLS certificate expires in ${days} days"
echo "ok: TLS valid for ${days} more days"
