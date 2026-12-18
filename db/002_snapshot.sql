-- Only the current state is mutable. Its digest covers both branches, their
-- ledger heads, seed, prices, policy settings, learning and the locked baskets.
-- For an existing game, the application fills it in the same migration transaction.
ALTER TABLE game ADD COLUMN checksum TEXT NOT NULL DEFAULT '' CHECK(length(checksum) IN (0,64));
PRAGMA user_version=2;
