-- storage/migrations/004_add_clusters.sql

ALTER TABLE pages ADD COLUMN IF NOT EXISTS cluster_id INTEGER;
CREATE INDEX IF NOT EXISTS pages_cluster_id_idx ON pages (cluster_id);

-- CASCADE delete for embeddings when page is deleted
ALTER TABLE page_embeddings DROP CONSTRAINT IF EXISTS page_embeddings_page_id_fkey;
ALTER TABLE page_embeddings ADD CONSTRAINT page_embeddings_page_id_fkey
  FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE;