#pragma once
#include "ledger.hpp"

namespace shop {

// A decision can post several receipts in either shop. No playable position
// exists until the engine has finished every consequence of that decision.
class HistoryWriter {
    Appender ledger;
    sql::Statement addMoment, addLive;
    Seq next{}, previous{}, depth{};
    int actor{};
    std::string decision;
public:
    HistoryWriter(sql::Database& db, Seq tip);
    std::string append(const Entry& entry);
    void finish(const Game& game, bool legacyGroup = false);
    Seq tip() const { return previous; }
};

struct Travel {
    Seq revision{};
    int store{};
    Seq seq{}, timeline{}; // exactly one of (store,seq) or timeline
};

void startTimeline(sql::Database& db, const Game& game);
void saveTimeline(sql::Database& db, const Game& game);
bool validTimeline(sql::Database& db, const Game& game);
Json listTimelines(sql::Database& db, const Game& current);
Json inspectMoment(sql::Database& db, const Game& current, int store, Seq seq, int day = 0);
void changeTimeline(sql::Database& db, Game& current, const Travel& request);
void checkPosition(sql::Database& db, const Game& game);
Json checkHistory(sql::Database& db, const Game& current);
void migrateHistory(sql::Database& db, Game& game);
} // namespace shop
