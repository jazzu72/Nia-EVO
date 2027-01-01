-- Nia Capital OS — Phase 2 System Foundation
-- Idempotent migration: safe to run on an empty or partially initialized database.
-- No PII, raw tokens, API keys, or plaintext secrets are stored in these tables.

BEGIN;

CREATE TABLE IF NOT EXISTS approval_checkpoints_v2 (
  checkpoint_id    TEXT PRIMARY KEY,
  ledger_hash      CHAR(64) NOT NULL,
  previous_hash    CHAR(64),
  event_count      BIGINT NOT NULL CHECK (event_count >= 0),
  verified_by      TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approval_checkpoints_created_at
  ON approval_checkpoints_v2 (created_at DESC);

CREATE TABLE IF NOT EXISTS job_runs (
  job_id           UUID PRIMARY KEY,
  idempotency_key  TEXT NOT NULL UNIQUE,
  module_name      TEXT NOT NULL,
  job_type         TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('queued', 'leased', 'succeeded', 'failed', 'dead_letter')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts     INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  locked_by        TEXT,
  locked_until     TIMESTAMPTZ,
  payload_hash     CHAR(64) NOT NULL,
  payload_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error_code  TEXT,
  last_error_msg   TEXT,
  run_after        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_runs_poll
  ON job_runs (status, run_after, locked_until)
  WHERE status IN ('queued', 'leased');

CREATE INDEX IF NOT EXISTS idx_job_runs_module
  ON job_runs (module_name, created_at DESC);

CREATE TABLE IF NOT EXISTS opportunity_snapshots (
  snapshot_id      UUID PRIMARY KEY,
  source_adapter   TEXT NOT NULL,
  external_id      TEXT NOT NULL,
  content_sha256   CHAR(64) NOT NULL,
  normalized_json  JSONB NOT NULL,
  status           TEXT NOT NULL DEFAULT 'discovered' CHECK (status IN ('discovered', 'verified', 'archived')),
  fetched_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_adapter, external_id, content_sha256)
);

CREATE INDEX IF NOT EXISTS idx_opportunity_snapshots_lookup
  ON opportunity_snapshots (source_adapter, external_id, fetched_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  event_id         UUID PRIMARY KEY,
  correlation_id   TEXT NOT NULL,
  actor_id         TEXT NOT NULL,
  module_name      TEXT NOT NULL,
  action           TEXT NOT NULL,
  outcome          TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'succeeded', 'failed')),
  metadata_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_correlation
  ON audit_events (correlation_id);

CREATE INDEX IF NOT EXISTS idx_audit_events_created_at
  ON audit_events (created_at DESC);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_job_runs_updated_at ON job_runs;
CREATE TRIGGER trg_job_runs_updated_at
  BEFORE UPDATE ON job_runs
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

COMMIT;
