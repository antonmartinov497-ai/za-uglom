-- Build alongside the v2 ledger. Only expose the new views after the
-- migration has checked the old receipts and the final state in one transaction.
-- Revisions are global and never rewound. A late retry must find its exact
-- response, even if its original sale is in a different timeline.
CREATE UNIQUE INDEX command_revision ON commands(json_extract(result,'$.revision'));
CREATE TRIGGER immutable_commands BEFORE UPDATE ON commands
BEGIN SELECT RAISE(ABORT, 'immutable command'); END;
CREATE TRIGGER keep_commands BEFORE DELETE ON commands
BEGIN SELECT RAISE(ABORT, 'keep command'); END;
CREATE TRIGGER matching_revision BEFORE INSERT ON commands
WHEN json_type(NEW.result,'$.revision') IS NOT 'integer'
  OR json_extract(NEW.result,'$.revision') IS NOT (SELECT revision FROM game WHERE id=1)
BEGIN SELECT RAISE(ABORT, 'command revision mismatch'); END;

CREATE TABLE moments (
  id INTEGER PRIMARY KEY CHECK(id > 0),
  previous INTEGER REFERENCES moments(id) CHECK(previous < id),
  depth INTEGER NOT NULL CHECK(depth > 0),
  actor INTEGER NOT NULL CHECK(actor IN (1,2)),
  decision TEXT NOT NULL,
  first_seq INTEGER NOT NULL CHECK(first_seq > 0),
  second_seq INTEGER NOT NULL CHECK(second_seq >= 0),
  image TEXT NOT NULL CHECK(image='' OR json_valid(image)),
  seal TEXT NOT NULL CHECK(length(seal)=64),
  CHECK((previous IS NULL) = (depth=1)),
  CHECK(image<>'' OR (depth%32<>0 AND decision IN ('sale','bargain','miss')))
) STRICT;

-- Membership only. Forking changes this small index, never a receipt.
CREATE TABLE active_path (
  id INTEGER PRIMARY KEY REFERENCES moments(id)
) STRICT;

CREATE TABLE timelines (
  id INTEGER PRIMARY KEY CHECK(id > 0),
  parent INTEGER REFERENCES timelines(id) CHECK(parent < id),
  origin INTEGER NOT NULL REFERENCES moments(id),
  tip INTEGER NOT NULL REFERENCES moments(id) CHECK(tip >= origin),
  summary TEXT NOT NULL CHECK(json_valid(summary)),
  active INTEGER UNIQUE CHECK(active=1)
) STRICT;

-- Store and SKU references on immutable events are historical. The live
-- shops/stock projection can shrink to the kiosk when returning from a network.
CREATE TABLE events (
  store INTEGER NOT NULL CHECK(store IN (1,2)),
  seq INTEGER NOT NULL CHECK(seq > 0),
  day INTEGER NOT NULL CHECK(day > 0),
  time TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN (
    'opening','purchase','auto','blocked','sale','miss','withdraw','price','rule','close',
    'reset','upgrade','send','receive','ship','accept'
  )),
  before INTEGER NOT NULL CHECK(before >= 0),
  delta INTEGER NOT NULL,
  after INTEGER NOT NULL CHECK(after >= 0 AND after = before + delta),
  owner INTEGER NOT NULL CHECK(owner >= 0 AND owner = CASE WHEN kind='withdraw' THEN -delta ELSE 0 END),
  details TEXT NOT NULL CHECK(json_valid(details)),
  search TEXT NOT NULL,
  parent TEXT NOT NULL CHECK(length(parent) = 64),
  hash TEXT NOT NULL CHECK(length(hash) = 64),
  moment INTEGER NOT NULL REFERENCES moments(id) DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY (store, seq, moment)
) STRICT, WITHOUT ROWID;

CREATE TABLE event_items (
  store INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  sku TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK(qty >= 0),
  price INTEGER NOT NULL CHECK(price > 0),
  before INTEGER NOT NULL CHECK(before >= 0),
  delta INTEGER NOT NULL CHECK(abs(delta) IN (0, qty)),
  after INTEGER NOT NULL CHECK(after >= 0 AND after = before + delta),
  moment INTEGER NOT NULL,
  PRIMARY KEY (store, seq, moment, position),
  UNIQUE (store, seq, moment, sku),
  FOREIGN KEY (store, seq, moment) REFERENCES events(store, seq, moment)
) STRICT, WITHOUT ROWID;
CREATE INDEX event_step ON events(moment,store,seq);
CREATE INDEX event_day ON events(store,day,seq);
CREATE INDEX event_kind ON events(store,kind,seq);
CREATE INDEX event_sku ON event_items(store,sku,seq);
CREATE UNIQUE INDEX event_pair ON events(moment,json_extract(details,'$.pair'),kind)
  WHERE kind IN ('send','receive','ship','accept');
