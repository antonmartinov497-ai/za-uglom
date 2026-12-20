#pragma once

#include <cstdint>
#include <deque>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include <nlohmann/json.hpp>

namespace shop {

using Json = nlohmann::json;
using Money = std::int64_t; // one unit = 1 ₽, never a float
using Seq = std::int64_t;

class Error : public std::runtime_error {
public:
    const std::string code;
    const int status;
    Error(std::string c, const std::string& message, int http = 409)
        : std::runtime_error(message), code(std::move(c)), status(http) {}
};

inline void require(bool condition, const char* code, const std::string& message, int status = 409) {
    if (!condition) throw Error(code, message, status);
}

struct Rule {
    bool enabled = false;
    int floor = 3, target = 16;
    bool operator==(const Rule&) const = default;
};
struct Quantity { std::string sku; int qty; };
struct Quote {
    std::string sku;
    int qty;
    Money price;
};
struct Basket {
    std::string id;
    int guest{};
    std::vector<Quote> items;
};
struct Stock {
    std::string sku;
    int qty{};
    Money price{};
    Rule rule{};
    int trend = 100, today = 0, previous = 0;
};

struct Accounts {
    Money cash{}, revenue{}, purchases{}, investments{}, withdrawn{};
    Seq checks{}, missed{}, automated{};
    bool operator==(const Accounts&) const = default;
};
struct Store {
    int id{}, day = 1, slot = 0, capacity{}, learningDays{};
    Accounts accounts{};
    std::vector<Stock> stock;
    Basket basket;
    Seq seq{};
    std::string head = std::string(64, '0');

    Stock& item(std::string_view sku);
    const Stock& item(std::string_view sku) const;
};
struct Game {
    Seq revision{};
    int stage = 1;
    std::uint32_t seed{};
    std::deque<Store> stores;
    // Revision is global, even when a player resumes an earlier timeline.
    Seq timeline = 1, moment = 0;
    Store& at(int id);
    const Store& at(int id) const;
};

struct Line {
    std::string sku;
    int qty;
    Money price;
    int before, delta, after;
};
enum class Kind {
    opening, purchase, automatic, blocked, sale, miss, withdraw, price,
    rule, close, reset, upgrade, send, receive, ship, accept
};

struct Entry {
    int store{};
    Seq seq{};
    int day{};
    std::string time;
    Kind kind{};
    Money before{}, delta{}, after{}, owner{};
    std::vector<Line> items;
    Json details = Json::object();
    std::string parent, hash;
};

struct Policy { std::vector<std::string> skus; Rule rule; };
struct Purchase { std::vector<Quantity> items; };
struct Sell { std::string basket; };
struct Bargain { std::string basket; };
struct Skip { std::string basket; };
struct Withdraw { Money amount; };
struct Price { std::string sku; Money price; };
struct Simulate { int days; std::optional<Policy> policy; };
struct Expand {};
struct Reset {};
struct Transfer { int to; Money amount; };
struct Move { int to; std::vector<Quantity> items; };
using Action = std::variant<Purchase, Sell, Bargain, Skip, Withdraw, Price, Policy, Simulate,
                            Expand, Reset, Transfer, Move>;
struct Command { Seq revision; int store; Action action; };

// A transfer can fund a restock at the destination. Keep the initiator's
// financial deltas separate from the effects of the triggered rules.
struct Restocks {
    int store{}, count{}, units{};
    Money spent{};
    Seq lastSeq{};
    std::string lastSku;
};
struct Run {
    Accounts change;
    Seq operations{};
    int days{}, blocked{}, overBudget{};
    Money endingCash{};
    Restocks restocks;
};

NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Restocks, store, count, units, spent, lastSeq, lastSku)
NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Rule, enabled, floor, target)
NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Quote, sku, qty, price)
NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Basket, id, guest, items)
NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Stock, sku, qty, price, rule, trend, today, previous)
NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Accounts, cash, revenue, purchases, investments, withdrawn,
                                    checks, missed, automated)
NLOHMANN_DEFINE_TYPE_NON_INTRUSIVE(Line, sku, qty, price, before, delta, after)

Json asJson(const Run& run);
Json asJson(const Entry& entry);
Json asJson(const Game& game);
Money available(const Accounts& a);

} // namespace shop
