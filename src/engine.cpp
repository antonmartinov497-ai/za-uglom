#include "engine.hpp"
#include "catalog.hpp"
#include "demand.hpp"

#include <algorithm>
#include <set>

namespace shop {
namespace {
using std::to_string;

std::vector<Quote> cost(const std::vector<Quantity>& order) {
    std::vector<Quote> result;
    result.reserve(order.size());
    for (const auto& item : order) result.push_back({item.sku, item.qty, product(item.sku).buy});
    return result;
}

Money total(const std::vector<Quote>& rows) {
    Money amount = 0;
    for (const auto& i : rows) amount += i.qty * i.price;
    return amount;
}

void unlock(Store& s, int stage) {
    s.stock.reserve(products.size());
    for (const auto& p : products) {
        if (p.stage <= stage && std::none_of(s.stock.begin(), s.stock.end(),
              [&](const Stock& r) { return r.sku == p.sku; })) {
            s.stock.push_back({p.sku, 0, p.recommended});
        }
    }
}

Store& openStore(Game& game) {
    auto& store = game.stores.emplace_back();
    store.id = static_cast<int>(game.stores.size());
    store.capacity = visits.at(game.stage - 1);
    unlock(store, game.stage);
    store.basket = nextBasket(game.seed, store);
    return store;
}

// The only path for movements. Check every line before touching either
// projection. The database transaction also encloses any dependent orders.
class Book {
    const Sink& sink;
public:
    int blocked = 0;
    int overBudget = 0;
    Restocks restocks;

    explicit Book(const Sink& output) : sink(output) {}
    Seq post(Store& s, Kind kind, const std::vector<Quote>& rows = {},
             Json details = Json::object(), Money amount = 0) {
        using enum Kind;
        if (kind == sale) amount = total(rows);
        if (kind == purchase || kind == automatic) amount = -total(rows);
        const int direction = kind == sale || kind == ship ? -1 :
            (kind == opening || kind == purchase || kind == automatic || kind == accept ? 1 : 0);

        auto& balance = s.accounts;
        Entry e;
        e.store = s.id;
        e.seq = s.seq + 1;
        e.day = s.day;
        e.time = timeOf(s.slot, s.capacity);
        e.kind = kind;
        e.before = balance.cash;
        e.delta = amount;
        e.after = e.before + amount;
        e.owner = kind == withdraw ? -amount : 0;
        e.details = std::move(details);
        e.parent = s.head;
        require(e.after >= 0, "NO_CASH",
            "Не хватает " + to_string(-e.after) + " ₽. Заказ отменён целиком. Деньги и товары на месте.");
        // Baskets have at most 12 lines. Scan the reserved buffer in place,
        // avoiding one tree allocation per item in a large simulation.
        e.items.reserve(rows.size());
        for (const auto& r : rows) {
            require(std::none_of(e.items.begin(),e.items.end(),[&](const Line& l){ return l.sku==r.sku; }),
                    "DUPLICATE", "Товары не должны повторяться.", 400);
            require(r.qty >= (direction ? 1 : 0) && r.qty <= maxQty && r.price > 0,
                    "BAD_LINE", "Проверьте количество и цену товара.", 400);
            const int before = s.item(r.sku).qty;
            const int delta = r.qty * direction;
            const int after = before + delta;
            require(after >= 0, "NO_STOCK", std::string(product(r.sku).name) + " — не хватает "
                + to_string(-after) + " шт. Корзина не списана.");
            require(after <= maxStock, "STOCK_LIMIT", "Предел склада — 100 000 шт. каждого товара.");
            e.items.push_back({r.sku, r.qty, r.price, before, delta, after});
        }

        if (sink) s.head = sink(e);
        s.seq = e.seq;
        balance.cash = e.after;
        balance.withdrawn += e.owner;
        for (const auto& line : e.items) {
            auto& row = s.item(line.sku);
            row.qty = line.after;
            if (kind == sale) row.today += line.qty;
        }
        if (kind == sale) {
            ++balance.checks;
            balance.revenue += e.delta;
        }
        if (kind == miss) ++balance.missed;
        if (kind == upgrade) balance.investments -= e.delta;
        if (kind == automatic || kind == purchase) balance.purchases -= e.delta;
        if (kind == automatic) {
            ++balance.automated;
            ++restocks.count;
            restocks.units += rows.front().qty;
            restocks.spent -= e.delta;
            restocks.lastSeq = e.seq;
            restocks.lastSku = rows.front().sku;
        }
        if (kind == automatic || kind == Kind::blocked) restocks.store = s.id;
        if (kind == Kind::blocked) ++this->blocked;
        return s.seq;
    }
};

void replenish(Book& book, Store& s, Seq trigger, const std::set<std::string>* selected = nullptr) {
    // When multiple rules compete for cash, use stable catalog order.
    for (const auto& r : s.stock) {
        if (selected && !selected->contains(r.sku)) continue;
        if (!r.rule.enabled || r.qty > r.rule.floor) continue;
        auto order = cost({{r.sku, r.rule.target - r.qty}});
        const auto missing = total(order) - s.accounts.cash;
        Json reason = {{"trigger",trigger},{"rule",r.rule}};
        if (missing > 0) {
            reason["reason"] = "Не хватило " + to_string(missing) + " ₽. Партия не принята.";
            book.post(s, Kind::blocked, order, reason);
        } else {
            book.post(s, Kind::automatic, order, reason);
        }
    }
}

void setPolicy(Book& book, Store& s, const Policy& policy) {
    const auto& rule = policy.rule;
    require(rule.floor >= 0 && rule.target > rule.floor && rule.target <= maxTarget,
            "BAD_RULE", "Запас после поставки должен быть выше порога.", 400);
    std::set<std::string> selected(policy.skus.begin(), policy.skus.end());
    require(!selected.empty() && policy.skus.size() == selected.size(), "BAD_RULE", "Проверьте товары.", 400);
    std::vector<Quote> rows;
    rows.reserve(selected.size());
    for (const auto& sku : selected) rows.push_back({sku, 0, s.item(sku).price});
    const auto trigger = book.post(s, Kind::rule, rows, {{"rule",rule}});
    for (const auto& sku : selected) s.item(sku).rule = rule;
    replenish(book, s, trigger, &selected);
}

void adapt(Book& book, Store& s, bool reset) {
    const auto changes = trends(s, reset);
    book.post(s, reset ? Kind::reset : Kind::close, {}, {{"trends",changes}});
    for (std::size_t i = 0; i < s.stock.size(); ++i) {
        auto& r = s.stock[i];
        r.trend = changes.at(i).at("to").get<int>();
        r.previous = reset ? 0 : r.today;
        r.today = 0;
    }
    s.learningDays = reset ? 0 : s.learningDays + 1;
}

enum class Mode { sell, bargain, skip, simulated };

void visit(Book& book, Game& game, Store& s, Mode mode) {
    const auto& order = s.basket;
    const Seq orderNo = s.accounts.checks + s.accounts.missed + 1;
    const auto offer = customerOffer(game.seed, s);
    const bool expensive = !offer.discounted.empty();
    Json details{{"guest",order.guest},{"order",orderNo},{"budget",offer.budget}};
    const bool shortage = std::any_of(order.items.begin(), order.items.end(),
        [&](const Quote& i) { return s.item(i.sku).qty < i.qty; });
    if (mode == Mode::skip || (mode == Mode::simulated && (shortage || expensive))) {
        if (expensive && !shortage) ++book.overBudget;
        details["reason"] = shortage ? "Не хватило товара" :
            (expensive ? "Выше бюджета покупателя" : "Покупатель пропущен");
        book.post(s, Kind::miss, order.items, details);
    } else {
        require(!expensive || mode == Mode::bargain, "BUDGET", "Покупателю дорого. Предложите скидку или пропустите заказ.");
        require(mode != Mode::bargain || expensive, "NO_OFFER", "Скидка для этой корзины не требуется.");
        if (mode == Mode::bargain) {
            details["original"] = order.items;
            details["discount"] = total(order.items) - total(offer.discounted);
        }
        const auto& lines = mode == Mode::bargain ? offer.discounted : order.items;
        const auto trigger = book.post(s, Kind::sale, lines, details);
        replenish(book, s, trigger);
    }
    if (++s.slot == s.capacity) {
        adapt(book, s, false);
        ++s.day;
        s.slot = 0;
        s.capacity = visits.at(game.stage - 1);
    }
    s.basket = nextBasket(game.seed, s);
}

void transfer(Book& book, Store& from, Store& to, Money amount, const std::vector<Quote>& items = {}) {
    require(&to != &from, "SAME_STORE", "Выберите другую точку.");
    require(items.empty() ? (amount > 0 && amount <= maxAmount) : amount == 0,
            "BAD_TRANSFER", "Проверьте перевод.", 400);
    const auto pair = to_string(from.id) + "-" + to_string(from.seq + 1) + "-" +
                      to_string(to.id) + "-" + to_string(to.seq + 1);
    const auto a = book.post(from, items.empty() ? Kind::send : Kind::ship, items,
        {{"other",to.id},{"otherSeq",to.seq + 1},{"pair",pair}}, -amount);
    const auto b = book.post(to, items.empty() ? Kind::receive : Kind::accept, items,
        {{"other",from.id},{"otherSeq",a},{"pair",pair}}, amount);
    if (items.empty()) replenish(book, to, b);
    else replenish(book, from, a);
}

void expand(Book& book, Game& game, Store& s) {
    require(game.stage < 3 && s.id == 1, "MAX_STAGE", "Сеть уже открыта.");
    const auto& step = upgrades.at(game.stage - 1);
    require(s.accounts.checks >= step.checks, "MORE_SALES", "Нужно провести " + to_string(step.checks) + " продаж.");
    const auto required = step.fee + step.funding + step.reserve;
    require(s.accounts.cash >= required, "MORE_FUNDS", "С учётом резерва в кассе нужно " + to_string(required) + " ₽.");
    ++game.stage;
    book.post(s, Kind::upgrade, {}, {{"stage",game.stage}}, -step.fee);
    unlock(s, game.stage);
    // Keep today's quote and closing time. Visitor capacity rises tomorrow.
    if (game.stage == 3) {
        auto& branch = openStore(game);
        book.post(branch, Kind::opening, {}, {{"stage",3}});
        transfer(book, s, branch, step.funding);
        std::vector<Quantity> initial;
        initial.reserve(branch.stock.size());
        for (const auto& r : branch.stock) initial.push_back({r.sku, 3});
        book.post(branch, Kind::purchase, cost(initial), {{"reason","Первые полки филиала"}});
    }
}

template<class... Ts> struct Match : Ts... { using Ts::operator()...; };
} // namespace

Game startGame(std::uint32_t seed, const Sink& sink) {
    Game game;
    game.seed = seed;
    auto& s = openStore(game);
    std::vector<Quantity> starter;
    for (const auto& p : products) if (p.start) starter.push_back({p.sku, p.start});
    Book(sink).post(s, Kind::opening, cost(starter), {{"stage",1}}, capital);
    return game;
}

// The caller owns a fresh aggregate per transaction and discards it on error.
Run execute(Game& game, int store, const Action& action, const Sink& sink, const Boundary& finished) {
    auto& s = game.at(store);
    const auto before = s.accounts;
    const auto seq = s.seq;
    const auto day = s.day;
    Book book(sink);
    auto customer = [&](const std::string& id, Mode mode) {
        require(s.basket.id == id, "OLD_BASKET", "Этот заказ уже закрыт.");
        visit(book, game, s, mode);
    };
    std::visit(Match{
        [&](const Purchase& a) {
            require(!a.items.empty(), "EMPTY", "Выберите товар.", 400);
            book.post(s, Kind::purchase, cost(a.items));
        },
        [&](const Sell& a) { customer(a.basket, Mode::sell); },
        [&](const Bargain& a) { customer(a.basket, Mode::bargain); },
        [&](const Skip& a) { customer(a.basket, Mode::skip); },
        [&](const Withdraw& a) {
            const auto allowed = available(s.accounts);
            require(a.amount > 0 && a.amount <= allowed, "NOT_EARNED",
                "Сейчас можно забрать до " + to_string(allowed) + " ₽.");
            book.post(s, Kind::withdraw, {}, Json::object(), -a.amount);
        },
        [&](const Price& a) {
            auto& r = s.item(a.sku);
            const auto& p = product(a.sku);
            require(a.price >= p.buy && a.price <= p.recommended * 3, "PRICE_BOUNDS",
                "Цена должна быть от " + to_string(p.buy) + " до " + to_string(p.recommended * 3) + " ₽.");
            book.post(s, Kind::price, {{r.sku, 0, a.price}}, {{"oldPrice",r.price}});
            r.price = a.price;
        },
        [&](const Policy& a) { setPolicy(book, s, a); },
        [&](const Simulate& a) {
            require(a.days > 0 && a.days <= maxDays, "BAD_DAYS", "Выберите от 1 до 180 дней.", 400);
            if (a.policy) {
                setPolicy(book, s, *a.policy);
                if (finished) finished(game);
            }
            const int end = s.day + a.days;
            while (s.day < end) {
                visit(book, game, s, Mode::simulated);
                if (finished) finished(game);
            }
        },
        [&](Expand) { expand(book, game, s); },
        [&](Reset) { adapt(book, s, true); },
        [&](const Transfer& a) { transfer(book, s, game.at(a.to), a.amount); },
        [&](const Move& a) { transfer(book, s, game.at(a.to), 0, cost(a.items)); }
    }, action);
    if (finished && !std::holds_alternative<Simulate>(action)) finished(game);

    const auto& n = s.accounts;
    const Accounts diff{n.cash - before.cash, n.revenue - before.revenue, n.purchases - before.purchases,
        n.investments - before.investments, n.withdrawn - before.withdrawn, n.checks - before.checks,
        n.missed - before.missed, n.automated - before.automated};
    return {diff, s.seq - seq, s.day - day, book.blocked, book.overBudget, n.cash, book.restocks};
}

Json preview(const Game& game, const Command& command) {
    require(game.revision == command.revision, "STALE", "Данные изменились. Обновите прогноз.");
    const auto* plan = std::get_if<Simulate>(&command.action);
    require(plan && plan->policy, "NO_POLICY", "Выберите правило для сравнения.", 400);
    Game a = game, b = game;
    const auto current = execute(a, command.store, Simulate{plan->days, std::nullopt});
    const auto proposed = execute(b, command.store, *plan);
    return {{"revision",game.revision},{"current",asJson(current)},{"proposed",asJson(proposed)}};
}
} // namespace shop
