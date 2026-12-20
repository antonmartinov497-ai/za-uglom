#pragma once
#include "ledger.hpp"

namespace shop::playback {
// Internal format shared by time travel, legacy import and offline verification.
struct Moment {
    Seq id{}, previous{}, depth{};
    int actor{};
    std::string decision;
    Seq first{}, second{};
    std::string image, seal;
};

void intact(bool ok);
Moment readMoment(sql::Statement& row);
bool visitDecision(const std::string& kind);
std::string stepKind(const Entry& first);
std::string encode(const Game& game);
Game decode(const std::string& image, std::uint32_t seed);
std::string seal(const Moment& m, const Game& game);
Game restore(sql::Database& db, Seq id, std::uint32_t seed);
Json summary(const Game& game);
Action decision(const Entry& first, const Store& s);
bool validPath(sql::Database& db, Seq tip);
} // namespace shop::playback
