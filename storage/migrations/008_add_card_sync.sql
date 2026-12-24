-- storage/migrations/008_add_card_sync.sql
-- Métadonnées de synchronisation cloud (V3.2) pour répliquer les cartes Remember avec Supabase.

ALTER TABLE cards ADD COLUMN IF NOT EXISTS sync_id TEXT;
UPDATE cards SET sync_id = gen_random_uuid()::text WHERE sync_id IS NULL;
ALTER TABLE cards ALTER COLUMN sync_id SET DEFAULT (gen_random_uuid()::text);
ALTER TABLE cards ALTER COLUMN sync_id SET NOT NULL;

ALTER TABLE cards ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;
UPDATE cards SET updated_at = created_at WHERE updated_at IS NULL;
ALTER TABLE cards ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE cards ALTER COLUMN updated_at SET NOT NULL;

-- dirty = TRUE par défaut pour envoyer automatiquement toutes les cartes locales existantes à la 1re connexion
ALTER TABLE cards ADD COLUMN IF NOT EXISTS dirty BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS cards_sync_id_idx ON cards (sync_id);
CREATE INDEX IF NOT EXISTS cards_dirty_idx ON cards (dirty) WHERE dirty = TRUE;
