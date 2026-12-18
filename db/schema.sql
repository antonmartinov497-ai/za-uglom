CREATE TABLE game (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  revision INTEGER NOT NULL CHECK(revision >= 0),
  stage INTEGER NOT NULL CHECK(stage BETWEEN 1 AND 3),
  seed INTEGER NOT NULL
) STRICT;

CREATE TABLE shops (
  id INTEGER PRIMARY KEY,
  day INTEGER NOT NULL CHECK(day > 0),
  slot INTEGER NOT NULL CHECK(slot >= 0 AND slot < capacity),
  capacity INTEGER NOT NULL,
  learning_days INTEGER NOT NULL CHECK(learning_days >= 0),
  basket TEXT NOT NULL CHECK(json_valid(basket)),
  cash INTEGER NOT NULL CHECK(cash >= 0),
  revenue INTEGER NOT NULL CHECK(revenue >= 0),
  purchases INTEGER NOT NULL CHECK(purchases >= 0),
  investments INTEGER NOT NULL CHECK(investments >= 0),
  withdrawn INTEGER NOT NULL CHECK(withdrawn >= 0),
  checks INTEGER NOT NULL CHECK(checks >= 0),
  missed INTEGER NOT NULL CHECK(missed >= 0),
  automated INTEGER NOT NULL CHECK(automated >= 0),
  seq INTEGER NOT NULL CHECK(seq > 0),
  head TEXT NOT NULL CHECK(length(head) = 64)
) STRICT;

CREATE TABLE stock (
  store INTEGER NOT NULL REFERENCES shops(id),
  sku TEXT NOT NULL,
  position INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK(qty BETWEEN 0 AND 100000),
  price INTEGER NOT NULL CHECK(price > 0),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  floor INTEGER NOT NULL CHECK(floor >= 0),
  target INTEGER NOT NULL CHECK(target > floor AND target <= 500),
  trend INTEGER NOT NULL CHECK(trend BETWEEN 60 AND 160),
  today INTEGER NOT NULL CHECK(today >= 0),
  previous INTEGER NOT NULL CHECK(previous >= 0),
  PRIMARY KEY (store, sku)
) STRICT, WITHOUT ROWID;

-- A new branch's first entries and its projection are committed together.
CREATE TABLE operations (
  store INTEGER NOT NULL REFERENCES shops(id) DEFERRABLE INITIALLY DEFERRED,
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
  PRIMARY KEY (store, seq)
) STRICT, WITHOUT ROWID;

CREATE TABLE items (
  store INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  position INTEGER NOT NULL,
  sku TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK(qty >= 0),
  price INTEGER NOT NULL CHECK(price > 0),
  before INTEGER NOT NULL CHECK(before >= 0),
  delta INTEGER NOT NULL CHECK(abs(delta) IN (0, qty)),
  after INTEGER NOT NULL CHECK(after >= 0 AND after = before + delta),
  PRIMARY KEY (store, seq, position),
  UNIQUE (store, seq, sku),
  FOREIGN KEY (store, seq) REFERENCES operations(store, seq),
  FOREIGN KEY (store, sku) REFERENCES stock(store, sku) DEFERRABLE INITIALLY DEFERRED
) STRICT, WITHOUT ROWID;

CREATE INDEX operation_day ON operations(store, day, seq);
CREATE INDEX operation_kind ON operations(store, kind, seq);
CREATE INDEX stock_trace ON items(store, sku, seq);
CREATE UNIQUE INDEX operation_pair ON operations(json_extract(details, '$.pair'), kind)
  WHERE kind IN ('send','receive','ship','accept');

CREATE TABLE commands (
  key TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  result TEXT NOT NULL CHECK(json_valid(result))
) STRICT, WITHOUT ROWID;

CREATE TRIGGER immutable_operations BEFORE UPDATE ON operations
BEGIN SELECT RAISE(ABORT, 'immutable operation'); END;
CREATE TRIGGER keep_operations BEFORE DELETE ON operations
BEGIN SELECT RAISE(ABORT, 'immutable operation'); END;
CREATE TRIGGER immutable_items BEFORE UPDATE ON items
BEGIN SELECT RAISE(ABORT, 'immutable item'); END;
CREATE TRIGGER keep_items BEFORE DELETE ON items
BEGIN SELECT RAISE(ABORT, 'immutable item'); END;
PRAGMA user_version=1;
