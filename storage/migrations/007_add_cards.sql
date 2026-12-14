-- storage/migrations/007_add_cards.sql

CREATE TABLE IF NOT EXISTS cards (
  id          SERIAL PRIMARY KEY,
  page_id     INTEGER REFERENCES pages(id) ON DELETE SET NULL,
  page_title  TEXT,
  page_url    TEXT,
  content     TEXT NOT NULL,
  note        TEXT,
  source      TEXT NOT NULL CHECK (source IN ('highlight', 'summary', 'manual')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  interval    DOUBLE PRECISION NOT NULL DEFAULT 0,
  ease        DOUBLE PRECISION NOT NULL DEFAULT 2.5,
  reps        INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS cards_due_at_idx ON cards (due_at ASC);
CREATE INDEX IF NOT EXISTS cards_page_id_idx ON cards (page_id);
