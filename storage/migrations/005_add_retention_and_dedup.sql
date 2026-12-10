-- storage/migrations/005_add_retention_and_dedup.sql

ALTER TABLE pages ADD COLUMN IF NOT EXISTS last_accessed_at TIMESTAMPTZ;
UPDATE pages SET last_accessed_at = captured_at WHERE last_accessed_at IS NULL;
ALTER TABLE pages ALTER COLUMN last_accessed_at SET DEFAULT now();

ALTER TABLE pages ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pages ADD COLUMN IF NOT EXISTS content_hash TEXT;

CREATE INDEX IF NOT EXISTS pages_last_accessed_idx ON pages (last_accessed_at DESC);
CREATE INDEX IF NOT EXISTS pages_content_hash_idx ON pages (content_hash);
