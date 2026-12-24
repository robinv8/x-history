-- Deleting and revisiting starts a new history entry even if only the final
-- version reaches D1. Keep this boundary through subsequent normal edits.
ALTER TABLE history ADD COLUMN reset_id TEXT;
ALTER TABLE history ADD COLUMN reset_seq INTEGER NOT NULL DEFAULT 0;
UPDATE history SET reset_seq=seq WHERE payload IS NULL;
CREATE TRIGGER history_reset_sequence AFTER INSERT ON history
WHEN NEW.reset_seq = -1
BEGIN
  UPDATE history SET reset_seq=NEW.seq WHERE seq=NEW.seq;
END;
