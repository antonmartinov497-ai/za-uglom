#pragma once
#include "model.hpp"
#include "sql.hpp"

namespace shop {
// One connection per request. A caller wraps multi-query reads in a snapshot.
// SQLite serializes writers before they check the optimistic revision.
void initialize(sql::Database& db, std::uint32_t seed);
Game loadGame(sql::Database& db);
bool validSnapshot(sql::Database& db, const Game& game);
Game loadForCommand(sql::Database& db);
Json applyCommand(sql::Database& db, const std::string& idempotencyKey, const Json& payload);
Json applyTravel(sql::Database& db, const std::string& idempotencyKey, const Json& payload);
} // namespace shop
