-- No row in the original libraries/history tables has a verified X owner.
-- Keep those tables intact for the archive and for pre-migration clients.
CREATE TABLE scoped_libraries (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  x_account TEXT NOT NULL CHECK (length(x_account) BETWEEN 1 AND 20
    AND x_account NOT GLOB '*[^0-9]*' AND substr(x_account,1,1) <> '0'),
  epoch TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id,x_account)
);
CREATE TABLE scoped_history (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  x_account TEXT NOT NULL,
  post_id TEXT NOT NULL,
  payload TEXT,
  reset_id TEXT,
  reset_seq INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(user_id,x_account) REFERENCES scoped_libraries(user_id,x_account) ON DELETE CASCADE,
  UNIQUE(user_id,x_account,post_id)
);
CREATE INDEX scoped_changes ON scoped_history(user_id,x_account,seq);
CREATE TRIGGER scoped_history_reset_sequence AFTER INSERT ON scoped_history
WHEN NEW.reset_seq = -1
BEGIN
  UPDATE scoped_history SET reset_seq=NEW.seq WHERE seq=NEW.seq;
END;
