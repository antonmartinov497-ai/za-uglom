#pragma once
#include "model.hpp"

namespace shop {
int guestAt(std::uint32_t seed, int store, int day, int slot);
Basket nextBasket(std::uint32_t seed, const Store& store);
struct Offer {
    Money budget;
    std::vector<Quote> discounted;
};
Offer customerOffer(std::uint32_t seed, const Store& store);
int priceFactor(const Stock& row);
int weight(const Stock& row);
Json trends(const Store& store, bool reset);
}
