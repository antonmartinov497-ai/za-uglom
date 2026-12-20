#pragma once
#include "model.hpp"

namespace shop {
struct Travel;
Command parseCommand(const Json& data);
Travel parseTravel(const Json& data);
void validateKey(std::string_view key);
Seq number(std::string_view text, Seq low, Seq high);
} // namespace shop
