# Deploying JobFill

Written for the first production deploy and every one after it. Ordering
matters in three places and each is called out.

---

## 1. Environment

The app validates its whole environment at startup and refuses to boot with a
named list of what is wrong. It never starts half-configured.

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | `postgresql://…` in production. The Prisma provider is switched from this automatically. |
| `APP_URL` | yes | Public origin, no trailing slash. **Also decides the `Secure` cookie flag** — see §7. |
| `JWT_SECRET` | yes | ≥32 chars. Sessions only. Rotatable at any time (§6). |
| `AUDIT_SEAL_SECRET` | yes | ≥32 chars. HMAC key for audit row seals. **Rotating this needs `audit:reseal`** (§6). |
| `AUDIT_SEAL_SECRET_PREVIOUS` | no | Verify-only, during a seal-key rotation. |
| `AUDIT_SEAL_SECRET_LEGACY_JWT` | no | Verify-only, for the one-time migration off `JWT_SECRET`. |
| `ENCRYPTION_KEY` | yes | Exactly 32 bytes, base64. Encrypts each user's Anthropic key. |
| `STORAGE_DIR` | yes | Uploaded documents. A mounted volume in Docker. |
| `TRUST_PROXY` | no | `none` (default) or `nginx`. See §7. |
| `PROXY_TOKEN` | if `nginx` | ≥16 chars, shared with the nginx config. |
| `CSP_MODE` | no | `report-only` (default) or `enforce`. **Build-time** — see §7. |
| `MAIL_DRIVER` | no | `console` (default) or `smtp`. |
| `SMTP_HOST` / `_PORT` / `_SECURE` / `_USER` / `_PASS` / `MAIL_FROM` | if smtp | |
| `AI_DECIDE_MODEL` / `AI_DRAFT_MODEL` | no | Model ids live in config, never in code. |

Generate the secrets:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"   # AUDIT_SEAL_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"      # ENCRYPTION_KEY
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"         # PROXY_TOKEN
```

---

## 2. Docker

```bash
cp deploy/env.compose.example .env      # repo root, NOT web/.env
# fill in POSTGRES_PASSWORD, APP_URL, the three secrets, PROXY_TOKEN
docker compose up -d --build
```

That is the whole first deploy. The app container's entrypoint runs
`prisma migrate deploy` and then `db-invariants`, and **`set -e` means it does
not serve traffic if either fails** — a schema mismatch presents as a failed
deploy, not as a scatter of 500s.

Notes worth knowing before you need them:

- **`debian-slim`, not alpine.** Prisma's query engine wants OpenSSL and the
  musl builds are a recurring source of "engine not found for this platform" at
  runtime rather than at build time.
- **Named volume for storage, not a bind mount.** The container runs as uid
  10001; a bind mount takes the host directory's ownership and the app then
  cannot write its own uploads. The named volume initialises from the image,
  where `/data` is already owned correctly.
- **The app publishes on `127.0.0.1:3000` only.** nginx is the sole intended
  route in, and the proxy-token check in §7 assumes that.
- **Postgres is not published at all.** The app reaches it over the compose
  network.

### Release

```bash
git pull
docker compose up -d --build
docker compose logs -f app        # watch the entrypoint gate
```

Migrations are applied by the entrypoint. There is no separate release step and
no window in which the app is up against the old schema.

---

## 3. Database and migrations

**Production uses migrations. Never `db push`, never `migrate reset`.**

```
prisma/migrations/
  0_init                       all 16 tables
  1_audit_log_immutable        AuditLog append-only triggers
  2_audit_seal_key             sealKeyId / sealVersion / auditResealedAt
  3_audit_log_seal_rewrite     narrows UPDATE to seal-rewrite only
```

`migration_lock.toml` pins the directory to `postgresql` deliberately:
development runs SQLite via `db push`, and the lock makes Prisma refuse to apply
Postgres-only DDL to a SQLite URL instead of failing halfway through.

**Numbering:** Prisma sorts lexicographically, so `10_` would sort before `2_`.
Zero-pad once you pass 9.

### Baselining an existing database

If the tables already exist (created with `db push` before migrations existed):

```bash
npx prisma migrate resolve --applied 0_init --schema web/prisma/schema.prisma
npx prisma migrate resolve --applied 1_audit_log_immutable --schema web/prisma/schema.prisma
# …and so on for each migration already reflected in the schema
```

Then run `db:invariants --force-apply` once, because `resolve` marks migrations
applied without executing them and the triggers would otherwise be absent.

### Proving there is no drift

```bash
npx prisma migrate diff \
  --from-migrations prisma/migrations \
  --to-schema-datamodel prisma/schema.prisma \
  --shadow-database-url "$SHADOW_URL" --exit-code
```

Exit 0 means the migrations reproduce the schema exactly. This is part of the
release checklist, not a one-off.

---

## 4. First admin

There is no bootstrap password and no way to create an admin from the UI.

```bash
# 1. Register ADMIN_EMAIL through the normal signup flow and verify the code.
# 2. Then, in the running container:
docker compose exec -e ADMIN_EMAIL=you@example.com app node web/scripts/seed-admin.mjs
```

`exec` on the running `app` service, not `run` on a bare one-off container —
the script writes a sealed audit row and needs the same `AUDIT_SEAL_SECRET` the
app has. A container without it would either refuse to run (it checks first) or
write a row that reads as tampered forever.

The script refuses to promote an account that does not exist, has not verified
its email, or is disabled. Every admin after the first is promoted through the
console, where the action is audit-logged.

---

## 5. Scheduled jobs

```cron
# Retention sweep, 03:20 daily. DRY RUN unless --apply is passed.
20 3 * * *  cd /srv/jobfill && docker compose exec -T app node web/scripts/sweep.mjs --apply >> /var/log/jobfill-sweep.log 2>&1
```

Run it once without `--apply` and read the output before you trust it to a
scheduler. It deliberately never touches `AuditLog` (append-only) or
`QuestionSeen` (deleting those inflates the distinct-user counts past the
k-anonymity floor and would start publishing cells that are meant to be
suppressed).

---

## 6. Rotating secrets

### `JWT_SECRET` — rotate freely

Invalidates every session; everyone signs in again. **It does not touch the
audit trail.** That separation is the entire point of `AUDIT_SEAL_SECRET`
existing: an incident is when you most want to force every session out and most
need the audit history to still verify.

### `AUDIT_SEAL_SECRET` — rotate with `audit:reseal`

```bash
# 1. New key into AUDIT_SEAL_SECRET, OLD key into AUDIT_SEAL_SECRET_PREVIOUS
# 2. Restart so the app can verify under both
docker compose up -d
# 3. Rewrite the seals
docker compose exec app node web/scripts/audit-reseal.mjs            # dry run first
docker compose exec app node web/scripts/audit-reseal.mjs --apply
# 4. Confirm the console reads clean, then remove AUDIT_SEAL_SECRET_PREVIOUS
#    and restart again
```

The script re-seals **only rows that currently verify**. Rows that do not verify
are left exactly as they are — re-sealing them would mint valid-looking
signatures over content nobody can vouch for, which is forgery, not repair.
Those rows read red forever, which is correct.

**If you lose the new key before the rotation completes, the trail becomes
unverifiable.** There is no recovery. Put it in the secret store before you put
it in the environment.

### One-time migration off `JWT_SECRET`

Installs that predate the split sealed with `JWT_SECRET`. Their rows carry
`sealKeyId = "legacy:jwt"` and show as *awaiting migration*, not as tampered.

```bash
# AUDIT_SEAL_SECRET_LEGACY_JWT = the current JWT_SECRET, verbatim
# AUDIT_SEAL_SECRET            = a fresh value
docker compose up -d
docker compose exec app node web/scripts/audit-reseal.mjs --apply
# then delete AUDIT_SEAL_SECRET_LEGACY_JWT and restart
```

Until the backfill is marked complete, unmigrated rows render amber
("awaiting re-seal"), not red. That distinction is deliberate: an operator who
sees their entire history flagged as tampered on day one learns to dismiss red,
which destroys the only control the seal provides.

### `ENCRYPTION_KEY` — effectively unrotatable

Stored Anthropic keys become undecryptable and every user must re-enter theirs.
There is no recovery path.

---

## 7. Reverse proxy

### Client IP

`X-Forwarded-For` is **not** trusted, and cannot be. Next does
`req.headers['x-forwarded-for'] ??= socket.remoteAddress` — a client-supplied
value is never overwritten and an absent one is synthesised — so a request sent
straight to port 3000 with a forged header is indistinguishable from a proxied
one. Since that value feeds rate-limit keys and permanent audit rows, trusting
it would let anyone evade a limit or write chosen evidence.

Instead nginx sends `X-Real-IP` (which Next never synthesises) plus a shared
secret. The IP is used only when the secret matches; otherwise the request is
marked untrusted and the audit row records **no IP at all**, because a blank is
better than a plausible lie.

### nginx site

```nginx
server {
    listen 443 ssl http2;
    server_name jobs.example.com;

    ssl_certificate     /etc/letsencrypt/live/jobs.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/jobs.example.com/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    # HSTS belongs to whatever terminates TLS. The app deliberately does not
    # send it: on a staging box reachable over plain http it would pin browsers
    # to https for a hostname that does not serve it.
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # Documents are capped at 5 MB in the app (lib/documents/file-rules.ts).
    # Leave headroom for multipart overhead, or the app's own friendly error is
    # replaced by an nginx 413.
    client_max_body_size 6m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Must match PROXY_TOKEN in the app environment. This is what lets the
        # app tell proxied traffic from a direct connection.
        proxy_set_header X-Proxy-Token     "REPLACE_WITH_PROXY_TOKEN";

        proxy_connect_timeout 5s;
        proxy_send_timeout   60s;
        proxy_read_timeout   60s;
    }

    # Health is polled often and is uninteresting in the access log.
    location = /api/health {
        proxy_pass http://127.0.0.1:3000/api/health;
        proxy_set_header Host $host;
        access_log off;
    }
}

server {
    listen 80;
    server_name jobs.example.com;
    return 301 https://$host$request_uri;
}
```

### TLS

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d jobs.example.com
sudo systemctl status certbot.timer      # renewal is automatic
```

### Cookies

The session cookie's `Secure` flag follows the **scheme in `APP_URL`**, not
`NODE_ENV`. `NODE_ENV=production` over plain http would otherwise set `Secure`
and the browser would silently drop the cookie — presenting as "login does
nothing", with no error anywhere. Set `APP_URL` to the real public origin.

`SameSite=Strict` stays. Authentication is code-based, so nothing legitimate
arrives as a cross-site navigation.

### CSP

Ships as `report-only`. Watch for real violations, then set `CSP_MODE=enforce`.

**That flip requires a rebuild** (`docker compose up -d --build`), not a
restart: the value is inlined into the Edge bundle at build time.

Expect `<link rel="preload" as="script">` reports under `strict-dynamic` —
those tags are parser-inserted and cannot carry a nonce. They are noise. Do not
conclude the policy is broken and delete it.

---

## 8. Health

`GET /api/health` — unauthenticated, so the body is a closed vocabulary with no
error text, no host names, no version, no counts.

```json
{ "status": "ok|degraded|error",
  "checks": { "config": "ok|fail", "db": "ok|fail|timeout", "storage": "ok|fail|timeout" },
  "time": "…" }
```

- `config: fail` or a bad `db` → **503 / error**.
- `storage` bad on its own → **200 / degraded**. With the database up, login,
  profiles, answer rules and the whole extension pipeline still work; there is
  one container, so a 503 buys no failover and a restart fixes neither a full
  disk nor a read-only mount.

Verified behaviour with Postgres stopped:

```json
{"status":"error","checks":{"config":"ok","db":"timeout","storage":"ok"}}   HTTP 503
```

---

## 9. Backups

**A database dump alone is not a backup.** `Document` rows point at files in
`STORAGE_DIR`; restoring the database without the volume gives every user a
resume list whose files 404.

```bash
#!/bin/sh
# /usr/local/bin/jobfill-backup — 02:00 daily
set -e
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DEST=/var/backups/jobfill
mkdir -p "$DEST"

cd /srv/jobfill
docker compose exec -T db pg_dump -U jobfill -Fc jobfill > "$DEST/db-$STAMP.dump"

docker run --rm \
  -v jobfill_storage:/data:ro \
  -v "$DEST":/backup \
  busybox tar czf "/backup/storage-$STAMP.tar.gz" -C /data .

find "$DEST" -type f -mtime +30 -delete
```

Back up the `.env` too — **separately, and encrypted**. Without
`AUDIT_SEAL_SECRET` the restored audit trail cannot be verified, and without
`ENCRYPTION_KEY` every stored API key is lost.

### Restore

```bash
docker compose down
docker volume rm jobfill_db-data jobfill_storage
docker compose up -d db
docker compose exec -T db pg_restore -U jobfill -d jobfill --clean --if-exists < db-STAMP.dump
docker run --rm -v jobfill_storage:/data -v /var/backups/jobfill:/backup \
  busybox tar xzf /backup/storage-STAMP.tar.gz -C /data
docker compose up -d
docker compose exec app node web/scripts/db-invariants.mjs   # triggers survived the restore?
```

That last line is not optional. `pg_restore --clean` drops and recreates
objects, and a trail whose append-only triggers quietly did not come back is
worse than no trail, because it still looks authoritative.

---

## 10. Three layers protect the audit trail

Listed so nobody removes one thinking it is redundant:

1. `src/lib/admin/audit.ts` exposes no update or delete function.
2. `src/lib/db.ts` — a Prisma `$extends` hook throws on
   `update|updateMany|upsert|delete|deleteMany` for `auditLog`.
3. Migrations 1 and 3 — Postgres triggers refuse `DELETE` and `TRUNCATE`
   outright, and refuse any `UPDATE` except one that changes only `seal` and
   `sealKeyId` **and** advances `sealKeyId`.

Layer 3 is the only one that still holds at a `psql` prompt. A superuser can
`ALTER TABLE … DISABLE TRIGGER`; nothing inside the database can stop that,
which is exactly why the seal key lives outside it.

`npm run db:invariants` proves all of this by attempting the forbidden writes
and checking they fail. Run it after every deploy and every restore.

---

## 11. Pre-flight

```bash
npm run typecheck --workspace web
npm run lint      --workspace web
npm test          --workspace web         # 75
npm test          --workspace extension   # 45
npm run build     --workspace web
```

Then, against a running instance, the end-to-end suites — 179 checks across
phases 2–8 plus the support view.

For Postgres parity without Docker, `npm run pg:local --workspace web` boots a
real PostgreSQL 17 from a dev dependency; point `DATABASE_URL` at it and run
the same suites.

---

## 12. What this system will never do

Stated here because a deploy is when someone is most tempted to add "just one"
convenience:

- It never auto-submits an application. No auto-clicking Submit, no headless
  browsers, no server-side login to job sites.
- It never stores a plaintext password, OTP, or Anthropic key.
- No admin path mints a token, session, or password for another user. There is
  no impersonation and no "log in as".
- No admin path renders a user's document bytes, writing sample, answer texts or
  profile free text outside the audit-logged, time-boxed, subject-notified
  support view.
- Credential, licence, visa and compliance questions that are not explicit in
  the profile return low confidence with a null answer. The system never invents
  a qualification.
