#pragma once
#include "model.hpp"
#include <functional>

namespace shop {

// A sink appends the entry and returns the new ledger head.
// Without a sink the same engine can run on a private forecast copy.
using Sink = std::function<std::string(const Entry&)>;
// Called only after all consequences of a decision, including the next quote.
// One simulation transaction can contain many such playable positions.
using Boundary = std::function<void(const Game&)>;
Game startGame(std::uint32_t seed, const Sink& sink = {});
Run execute(Game& game, int store, const Action& action, const Sink& sink = {},
            const Boundary& finished = {});
Json preview(const Game& game, const Command& command);

} // namespace shop
