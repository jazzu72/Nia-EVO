BEGIN;

DROP TRIGGER IF EXISTS trg_job_runs_updated_at ON job_runs;
DROP FUNCTION IF EXISTS set_updated_at();

DROP TABLE IF EXISTS audit_events;
DROP TABLE IF EXISTS opportunity_snapshots;
DROP TABLE IF EXISTS job_runs;
DROP TABLE IF EXISTS approval_checkpoints_v2;

COMMIT;
