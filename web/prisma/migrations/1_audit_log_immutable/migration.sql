-- AuditLog immutability, enforced by the database.
--
-- This is the third and last layer. The other two live in application code and
-- both share a single weakness: they can be edited by whoever is trying to hide
-- something.
--
--   Layer 1  src/lib/admin/audit.ts   — the module exposes no update or delete.
--   Layer 2  src/lib/db.ts            — a Prisma $extends hook throws on
--                                       update/updateMany/upsert/delete/deleteMany
--                                       for auditLog, so a raw client call fails too.
--   Layer 3  this file                — Postgres refuses, whatever the caller is.
--
-- Layer 3 is the one that still holds when someone opens psql. An operator with
-- database credentials can of course DROP this trigger — but that is a
-- deliberate, visible act, which is exactly the property we want. The seal
-- (HMAC keyed outside the database) covers the remaining case: rows altered by
-- someone who did drop the trigger still fail verification on the audit page.
--
-- Note this does NOT protect against a superuser using ALTER TABLE ... DISABLE
-- TRIGGER. Nothing inside the database can. That is what the out-of-band seal
-- key is for.

CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'AuditLog is append-only: % is not permitted on this table', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update ON "AuditLog";
CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

DROP TRIGGER IF EXISTS audit_log_no_delete ON "AuditLog";
CREATE TRIGGER audit_log_no_delete
  BEFORE DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

-- TRUNCATE bypasses row-level triggers entirely, so it needs its own statement
-- level one. Without this, `TRUNCATE "AuditLog"` would silently erase the whole
-- trail while both row triggers sat there looking correct.
DROP TRIGGER IF EXISTS audit_log_no_truncate ON "AuditLog";
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
