-- storage/migrations/006_add_summary.sql

ALTER TABLE pages ADD COLUMN IF NOT EXISTS summary TEXT;
