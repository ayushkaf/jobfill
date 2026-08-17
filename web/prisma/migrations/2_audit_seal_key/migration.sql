-- Additive only. Nothing here changes a security control; migration 3 does
-- that, and is separate so it can be reviewed on its own.
--
-- Both ADD COLUMN ... DEFAULT are metadata-only on PG 11+, so they do not
-- rewrite the table. CREATE INDEX takes a brief SHARE lock that blocks
-- concurrent INSERTs into AuditLog — which means it blocks logins and admin
-- actions — for well under a second at 100k rows. It cannot be CONCURRENTLY
-- because Prisma wraps each migration in a transaction. Know that before
-- running this against a live box.

ALTER TABLE "AuditLog" ADD COLUMN "sealKeyId" TEXT NOT NULL DEFAULT 'legacy:jwt';
ALTER TABLE "AuditLog" ADD COLUMN "sealVersion" INTEGER NOT NULL DEFAULT 1;

CREATE INDEX "AuditLog_sealKeyId_idx" ON "AuditLog"("sealKeyId");

ALTER TABLE "AppConfig" ADD COLUMN "auditResealedAt" TIMESTAMP(3);
