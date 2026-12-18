#pragma once
#include "model.hpp"
#include <functional>

namespace shop {

// A sink appends the entry and returns the new ledger head.
// Without a sink the same engine can run on a private forecast copy.
using Sink = std::function<std::string(const Entry&)>;
Game startGame(std::uint32_t seed, const Sink& sink = {});
Run execute(Game& game, int store, const Action& action, const Sink& sink = {});
Json preview(const Game& game, const Command& command);

} // namespace shop
