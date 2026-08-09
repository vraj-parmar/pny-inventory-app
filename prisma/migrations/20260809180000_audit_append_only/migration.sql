-- AuditLog is append-only.
--
-- docs/13-audit-and-privacy.md promises this is enforced by the database, not by
-- convention, so that "a bug or a careless migration cannot quietly rewrite
-- history".
--
-- Why triggers rather than GRANTs: Neon connects the application as the table
-- OWNER (neondb_owner), and a table owner bypasses GRANT-based restrictions
-- entirely. `REVOKE UPDATE ON "AuditLog"` would look like protection while
-- providing none. A trigger binds the owner too.
--
-- Note the separate TRUNCATE trigger: TRUNCATE does not fire row-level triggers,
-- so without a statement-level guard the entire audit log could still be wiped
-- in one statement.
--
-- Hardening still to do before go-live: create a dedicated, non-owner
-- application role holding only INSERT and SELECT here, so the grants are
-- meaningful as a second layer. The triggers hold regardless.

CREATE OR REPLACE FUNCTION audit_log_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'AuditLog is append-only: % is not permitted on this table', TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Corrections are recorded as new entries. See docs/13-audit-and-privacy.md';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE TRIGGER audit_log_no_delete
  BEFORE DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- Statement-level: TRUNCATE bypasses row triggers.
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- Second layer, meaningful once a non-owner application role exists.
REVOKE UPDATE, DELETE, TRUNCATE ON "AuditLog" FROM PUBLIC;
