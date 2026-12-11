# CTA CRM deployment plan (M3 / B7)

Status: proposed, waiting on Anish's approval. The agent creates no cloud account, DNS record or paid service; every step marked **Anish** is his.

## 1. Recommendation

One VM in Mumbai (ap-south-1) running Docker Compose (`packages/twenty-cta/deploy/docker-compose.prod.yml`): Caddy for HTTPS, Twenty server and worker, Postgres 16, Redis, CTA ingress, CTA worker and a one-shot CTA migrator. This matches INSTRUCTIONS §3: a single VM in an Indian region for phase 1, with managed containers only when the user count justifies it.

| Option | Fit | Notes |
|---|---|---|
| **AWS Lightsail, Mumbai, 8 GB / 2 vCPU / 160 GB SSD** (recommended) | Simple flat price, snapshots, object storage in the same region | Lightsail and SES sit in the same AWS account if SES is chosen as the ESP |
| AWS EC2 t3.large + 100 GB gp3, ap-south-1 | More control (security groups, IAM roles, backups to S3 with an instance role) | Usually costs more than Lightsail for the same size; move here when we need autoscaling or private networking |
| An Indian provider (e.g. E2E Networks) | Data stays with an Indian company | Fine technically; check backups, snapshots and support before choosing |

Twenty's own guidance for a small team is 2 vCPU and 4–8 GB RAM. 8 GB leaves headroom for Postgres, Redis and the two CTA processes.

## 2. Monthly cost estimate (INR)

Approximate figures at ₹85 = US$1 (7 December 2026). **Check each price on the provider's page for ap-south-1 before buying**; the agent has not looked up live prices.

| Item | Estimate |
|---|---|
| Lightsail 8 GB instance (about US$40) | ₹3,400 |
| Lightsail automatic daily snapshots, ~160 GB (about US$0.05/GB) | ₹700 |
| Off-site encrypted backups in S3 or Lightsail object storage, ~50 GB | ₹100–450 |
| Static IP (free while attached), data transfer within the plan allowance | ₹0 |
| Domain (already owned) and Let's Encrypt certificates | ₹0 |
| **Platform total** | **about ₹4,200–4,600 a month** |
| Anthropic API (enquiry parsing, summaries) | capped by `CTA_AI_DEFAULT_MONTHLY_BUDGET_USD`, which Anish sets |
| ESP: SES (about US$0.10 per 1,000 emails) or ZeptoMail (prepaid credits) | a few hundred rupees at CTA's volume; confirm with the chosen ESP |

## 3. What Anish does (in order)

1. **Account:** create the AWS account (or the chosen provider) with MFA on the root user, and a separate IAM user or role for day-to-day work.
2. **Instance:** create the Lightsail instance in Mumbai (Ubuntu 24.04 LTS), attach a static IP, and open ports 80 and 443 only. SSH is reachable from his IP only, using his own key.
3. **DNS:** add an `A` record `crm.centraltradeagency.co.in → <static IP>` at the DNS host for centraltradeagency.co.in. Caddy obtains the certificate on first start.
4. **Backups:** create an S3 bucket (or Lightsail bucket) in ap-south-1 with versioning, give the server write-only credentials for it, and generate an `age` key pair on his laptop. Only the public key goes on the server.
5. **Secrets:** on the server, fill `/etc/cta-crm/prod.env` from `deploy/prod.env.example` (`chmod 600`), generating each secret with `openssl rand`. Nothing goes into git or chat.
6. **First login:** create the Twenty workspace and his user, invite the team, then set `IS_SIGN_UP_DISABLED=true` and restart. Install the CTA app (`twenty app apply` from `packages/twenty-apps/internal/cta-crm`). Create a Twenty API key for the CTA worker and put it and the workspace ID in `prod.env`.
7. **Turn things on one at a time:** Zoho IMAP password for mail@ (read-only), then AI (key, prices, budget, `CTA_AI_ENABLED=true`), then a send sender (SMTP app password or ESP) with `CTA_OUTBOUND_EMAIL_ENABLED=true` and the test-recipient allowlist kept on internal domains until the first sends are checked.

## 4. Install and update (agent-written, Anish runs)

```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 age awscli git
git clone https://github.com/anishrawthersm/cta-crm.git /opt/cta-crm && cd /opt/cta-crm/packages/twenty-cta/deploy
sudo docker compose --env-file /etc/cta-crm/prod.env -f docker-compose.prod.yml build cta-migrate
sudo docker compose --env-file /etc/cta-crm/prod.env -f docker-compose.prod.yml up -d
./scripts/smoke-check.sh crm.centraltradeagency.co.in
```

Updates: `git pull` on the release tag, take a backup (`scripts/backup.sh`), `build`, `up -d`, then the smoke check. The CTA migrator runs before the ingress and worker start; Twenty runs its own migrations at server start. Roll back by checking out the previous tag. Migrations are additive (expand and contract), so the previous version still runs on the newer schema; restore from backup only when a migration itself has to be undone.

## 5. Backups and restore

- `deploy/scripts/backup.sh` runs every 4 hours from a systemd timer (or cron). It streams `pg_dump --format=custom` of the whole database (Twenty workspaces and the `cta` schema) through `age` to `/var/backups/cta-crm`, writes a checksum, copies both to the bucket, and keeps 30 days.
- Lightsail daily snapshots cover the disk itself, including Twenty's local file storage.
- **Restore drill** every month and before every major upgrade: `deploy/scripts/restore-drill.sh <backup> <age-identity>` on Anish's laptop. It restores into a throwaway Postgres 16 container, checks migrations, forced RLS on every CTA table, CTA row counts and Twenty workspaces, and writes an evidence file with the restore time.
- **After a real restore** (not the drill): run `yarn data:replay-erasures --log <erasure log>` in the CTA container before the worker starts, so anyone erased after the backup was taken is erased again. The erasure log is kept outside the database and outside the backup bucket (guide: `docs/cta/guides/erasure-and-keys.md`).
- **Deviation from spec §11:** RPO is up to 4 hours (dump interval), not 15 minutes. Getting to 15 minutes needs continuous WAL archiving (e.g. WAL-G to the same bucket). That is a small add-on once Anish accepts the extra storage cost. The RTO target of 4 hours is met by the restore drill (minutes for CTA's data size) plus provisioning a new instance from a snapshot.

## 6. Security

- Only Caddy is published (80/443). Postgres, Redis, the Twenty server and the CTA processes are on the private Compose network. `/internal/*` is refused at Caddy and is reachable only from containers.
- HTTPS with HSTS; certificates are renewed automatically by Caddy.
- `NODE_ENV=production` makes the CTA processes refuse to start without `CTA_PAYLOAD_ENCRYPTION_KEYS`; stored provider payloads and unsubscribe tokens are encrypted with AES-256-GCM.
- Every live action is off by default (outbound email, AI, messaging sends); see `prod.env.example`.
- Secrets live only in `/etc/cta-crm/prod.env` on the server; rotate by prepending a new key (payload keys) or using Twenty's `FALLBACK_ENCRYPTION_KEY`.
- OS updates: `unattended-upgrades` for security patches; Docker images updated with each release.

## 7. Monitoring (phase 1)

- Lightsail metric alarms for CPU, disk and status checks, sent to Anish's email.
- An uptime check on `https://crm.centraltradeagency.co.in/healthz` (Lightsail or a free external monitor).
- A daily check that the newest backup is under 5 hours old (the backup script's log; WAL-G adds its own status).
- The CTA worker logs JSON with secrets redacted; `docker compose logs` on the host.

## 8. Release registry

Provider rows stay in `docs/cta/release-registry.md`. Deployment rows (environment, release tag, date, migrations, smoke check, restore drill evidence) are added there at each release, starting with the first install.

## 9. Open decisions for Anish

1. Host: Lightsail Mumbai (recommended), EC2, or an Indian provider.
2. Backup bucket: S3 or Lightsail object storage; whether to add WAL-G for a 15-minute RPO.
3. Whether the CRM stays internal-only (it does under this plan; AGPL publication duties apply only if outsiders use it over the network).
