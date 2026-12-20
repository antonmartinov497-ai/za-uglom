-- All v2 data has now been copied into events and event_items and verified.
DROP TABLE items;
DROP TABLE operations;

-- Existing reports, read-only SQL clients and CSV see only the active history.
-- Unary + keeps this a rowid membership check. Avoid iterating the entire
-- active path to find lines of a single receipt via the event_step index.
CREATE VIEW operations AS SELECT e.* FROM events e
 WHERE +e.moment IN (SELECT id FROM active_path);
CREATE VIEW items AS SELECT i.* FROM event_items i
 WHERE +i.moment IN (SELECT id FROM active_path);

CREATE TRIGGER immutable_operations BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'immutable operation'); END;
CREATE TRIGGER keep_operations BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'immutable operation'); END;
CREATE TRIGGER immutable_items BEFORE UPDATE ON event_items
BEGIN SELECT RAISE(ABORT, 'immutable item'); END;
CREATE TRIGGER keep_items BEFORE DELETE ON event_items
BEGIN SELECT RAISE(ABORT, 'immutable item'); END;
CREATE TRIGGER immutable_moments BEFORE UPDATE ON moments
BEGIN SELECT RAISE(ABORT, 'immutable moment'); END;
CREATE TRIGGER keep_moments BEFORE DELETE ON moments
BEGIN SELECT RAISE(ABORT, 'immutable moment'); END;
CREATE TRIGGER keep_timelines BEFORE DELETE ON timelines
BEGIN SELECT RAISE(ABORT, 'keep timeline'); END;
PRAGMA user_version=3;
