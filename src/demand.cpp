#include "demand.hpp"
#include "catalog.hpp"
#include <algorithm>
#include <numeric>

namespace shop {
namespace {
// One random stream per visit, independent of how many orders succeeded.
// In a fork, running out of stock cannot shift all later draws by one.
class Stream {
    std::uint32_t state;
public:
    Stream(std::uint32_t seed, int store, int day, int slot)
        : state(seed ^ (store * 0x7f4a7c15u) ^ (day * 0x9e3779b1u) ^ (slot * 0x846ca68bu)) {}

    int next(int bound) {
        auto z = (state += 0x6d2b79f5u);
        z = (z ^ (z >> 15)) * (1u | z);
        z ^= z + (z ^ (z >> 7)) * (61u | z);
        return static_cast<int>((std::uint64_t(z ^ (z >> 14)) * bound) >> 32);
    }
};
}

int guestAt(std::uint32_t seed, int store, int day, int slot) {
    // Alternate two groups and exclude the last visitor within each group.
    // Three neighbours on screen will always be distinct.
    constexpr int groupSize = static_cast<int>(guests.size()) / 2;
    const int group = slot % 2;
    int last = -1;
    for (int i = group; i <= slot; i += 2) {
        if (store == 1 && day == 1 && i < 4) {
            last = i / 2;
            continue;
        }
        const auto choice = Stream(seed, store, day, i).next(last < 0 ? groupSize : groupSize - 1);
        last = last >= 0 && choice >= last ? choice + 1 : choice;
    }
    return 2 * last + group;
}

int priceFactor(const Stock& row) {
    const Money normal = product(row.sku).recommended;
    return std::clamp(static_cast<int>((normal * 100 + row.price / 2) / row.price), 35, 155);
}
int weight(const Stock& row) {
    return product(row.sku).popularity * row.trend * priceFactor(row);
}

Basket nextBasket(std::uint32_t seed, const Store& s) {
    const auto id = std::to_string(s.id) + "-" + std::to_string(s.day) + "-" + std::to_string(s.slot);
    Basket order{id, guestAt(seed, s.id, s.day, s.slot), {}};
    if (id == "1-1-0") {
        order.items = {{"bread", 1, s.item("bread").price}, {"milk", 1, s.item("milk").price},
                       {"apple", 2, s.item("apple").price}};
        return order;
    }
    Stream random(seed, s.id, s.day, s.slot);
    random.next(4); // the guest
    int count = 1;
    if (random.next(100) < 62) ++count;
    if (random.next(100) < 27) ++count;
    std::array<int, products.size()> weights{};
    int total = 0;
    for (std::size_t i = 0; i < s.stock.size(); ++i) {
        weights.at(i) = weight(s.stock[i]);
        total += weights[i];
    }
    for (int n = 0; n < count; ++n) {
        auto pick = random.next(total);
        for (std::size_t i = 0; i < s.stock.size(); ++i) {
            pick -= weights[i];
            if (pick >= 0) continue;
            total -= weights[i];
            weights[i] = 0;
            const auto& row = s.stock[i];
            order.items.push_back({row.sku, random.next(4) == 0 ? 2 : 1, row.price});
            break;
        }
    }
    return order;
}

// Relative weights alone make "triple every price" a dominant strategy.
// Budget is drawn independently of the shop's price, from the locked basket.
Offer customerOffer(std::uint32_t seed, const Store& s) {
    const int willingness = 110 + Stream(seed ^ 0xc13fa9a9u, s.id, s.day, s.slot).next(65);
    Money normal = 0, quoted = 0;
    for (const auto& line : s.basket.items) {
        normal += product(line.sku).recommended * line.qty;
        quoted += line.price * line.qty;
    }
    Offer offer{normal * willingness / 100, {}};
    if (quoted > offer.budget) {
        offer.discounted = s.basket.items;
        for (auto& i : offer.discounted) i.price = std::min(i.price, product(i.sku).recommended);
    }
    return offer;
}

// Shrink observed shares towards their priors using 12 virtual units.
// Smooth 2:1, cap popularity and leave an empty day neutral.
Json trends(const Store& store, bool reset) {
    int total = 0, base = 0;
    for (const auto& r : store.stock) {
        total += r.today;
        base += product(r.sku).popularity;
    }
    Json changes = Json::array();
    for (const auto& r : store.stock) {
        const int prior = product(r.sku).popularity;
        const int denominator = (total + 12) * prior;
        const int numerator = std::clamp(100 * (r.today * base + 12 * prior), 60 * denominator, 160 * denominator);
        const int smoothed = (2 * r.trend * denominator + numerator + 3 * denominator / 2) / (3 * denominator);
        const int to = reset ? 100 : (total == 0 ? r.trend : smoothed);
        changes.push_back({{"sku", r.sku}, {"sold", r.today}, {"from", r.trend}, {"to", to}});
    }
    return changes;
}
} // namespace shop
