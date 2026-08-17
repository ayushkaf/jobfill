-- AuditLog immutability, narrowed by exactly two columns.
--
-- Before: no UPDATE at all.
-- After:  no UPDATE that changes any field carrying meaning. Only "seal" and
--         "sealKeyId" may be rewritten, and only together with an advance of
--         "sealKeyId". Every other column, INCLUDING "sealVersion", is exactly
--         as immutable as it was.
--
-- WHY NARROW RATHER THAN DROP-FOR-THE-BACKFILL
--
-- `audit:reseal` has to UPDATE every row, and the obvious implementation is to
-- drop the trigger, rewrite, and put it back. That has a window: a crash, a
-- SIGKILL, or a power loss between the drop and the restore leaves the audit
-- table fully mutable with nothing complaining. This has no window — not
-- during the backfill, not on a failed batch, not on power loss.
--
-- WHAT THIS CONCEDES, STATED PLAINLY
--
-- Someone who can already UPDATE this table can now blank a seal, or set
-- sealKeyId to a value nobody holds the key for. Neither is silent:
-- auditTamperCount() counts 'unknown-key' as tampered whenever a rotation
-- window is not explicitly open. Minting a seal that actually VERIFIES still
-- requires AUDIT_SEAL_SECRET, which is not in the database.
--
-- DELETE and TRUNCATE are untouched and still refuse unconditionally.

CREATE OR REPLACE FUNCTION audit_log_seal_rewrite_only() RETURNS trigger AS $$
BEGIN
  -- Whole-row comparison via to_jsonb, minus the two columns a re-seal is
  -- allowed to touch. A column added in a future migration is therefore
  -- protected automatically; an enumerated allow-list would fail OPEN the
  -- moment the schema grew.
  IF (to_jsonb(OLD) - 'seal' - 'sealKeyId')
     IS DISTINCT FROM
     (to_jsonb(NEW) - 'seal' - 'sealKeyId') THEN
    RAISE EXCEPTION
      'AuditLog is append-only: only seal and sealKeyId may be rewritten (row material changed)'
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- A rewrite must move the row to a different key. This stops an in-place
  -- re-seal under the SAME key id, which is the shape a forger wants: keep the
  -- label, swap the signature.
  IF NEW."sealKeyId" IS NOT DISTINCT FROM OLD."sealKeyId" THEN
    RAISE EXCEPTION
      'AuditLog is append-only: a seal rewrite must advance sealKeyId'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update ON "AuditLog";
CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_seal_rewrite_only();
