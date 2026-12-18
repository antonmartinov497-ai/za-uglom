#include "catalog.hpp"
#include "demand.hpp"
#include <algorithm>
#include <cstdio>
#include <utility>

namespace shop {
namespace {
constexpr std::array keys{
    "opening","purchase","auto","blocked","sale","miss","withdraw","price",
    "rule","close","reset","upgrade","send","receive","ship","accept"
};
constexpr std::array titles{
    "Старт","Поставка","Автозаказ","Отказ поставщика","Продажа","Без покупки","Снятие","Цена",
    "Правило","Закрытие дня","Сброс спроса","Расширение","Перевод в филиал","Перевод из филиала",
    "Отгрузка","Приём товара"
};
static_assert(keys.size() == titles.size() && keys.size() == static_cast<int>(Kind::accept) + 1);
}

const Product& product(std::string_view sku) {
    for (const auto& p : products) if (p.sku == sku) return p;
    throw Error("BAD_SKU", "Неизвестный товар.", 400);
}
const char* key(Kind kind) { return keys.at(static_cast<std::size_t>(kind)); }
const char* title(Kind kind) { return titles.at(static_cast<std::size_t>(kind)); }

Kind parseKind(std::string_view value) {
    for (std::size_t i = 0; i < keys.size(); ++i) if (value == keys[i]) return static_cast<Kind>(i);
    throw Error("INVALID_KIND", "Неизвестный тип операции.", 400);
}
std::string timeOf(int slot, int capacity) {
    const int minutes = 480 + 720 * slot / capacity;
    char time[16]{};
    std::snprintf(time, sizeof(time), "%02d:%02d", minutes / 60, minutes % 60);
    return time;
}
const Stock& Store::item(std::string_view sku) const {
    for (const auto& row : stock) if (row.sku == sku) return row;
    throw Error("LOCKED", "Этот товар ещё не открыт.");
}
Stock& Store::item(std::string_view sku) {
    return const_cast<Stock&>(std::as_const(*this).item(sku));
}
const Store& Game::at(int id) const {
    for (const auto& s : stores) if (s.id == id) return s;
    throw Error("NOT_FOUND", "Торговая точка не открыта.", 404);
}
Store& Game::at(int id) { return const_cast<Store&>(std::as_const(*this).at(id)); }

Money available(const Accounts& a) {
    return std::max<Money>(0, std::min(a.cash, a.revenue - a.purchases - a.investments - a.withdrawn));
}

Json catalog() {
    Json items = Json::array(), steps = Json::array(), kinds = Json::object();
    for (const auto& p : products) {
        items.push_back({{"sku",p.sku}, {"name",p.name}, {"category",p.category}, {"buy",p.buy},
                         {"recommended",p.recommended}, {"popularity",p.popularity}, {"stage",p.stage}});
    }
    for (const auto& step : upgrades) {
        steps.push_back({{"checks",step.checks},{"fee",step.fee},{"funding",step.funding},{"reserve",step.reserve}});
    }
    for (std::size_t i = 0; i < keys.size(); ++i) kinds[keys[i]] = titles[i];
    return {{"products",items},{"upgrades",steps},{"stages",stages},{"guests",guests},{"visits",visits},
            {"kinds",kinds},{"maxDays",maxDays},{"pageSize",pageSize},{"maxQty",maxQty},{"maxTarget",maxTarget}};
}

Json asJson(const Run& r) {
    Json out = r.change;
    out.update({{"operations",r.operations},{"days",r.days},{"blocked",r.blocked},
                {"endingCash",r.endingCash},{"lastAuto",r.lastAuto},{"overBudget",r.overBudget}});
    return out;
}

Json asJson(const Entry& e) {
    return {{"store",e.store},{"seq",e.seq},{"day",e.day},{"time",e.time},{"kind",key(e.kind)},
            {"before",e.before},{"delta",e.delta},{"after",e.after},{"owner",e.owner},
            {"items",e.items},{"details",e.details},{"parent",e.parent},{"hash",e.hash}};
}

Json asJson(const Game& game) {
    Json branches = Json::array();
    for (const auto& s : game.stores) {
        Json obj = s.accounts;
        obj.update({{"id",s.id}, {"day",s.day}, {"slot",s.slot}, {"capacity",s.capacity},
                    {"learningDays",s.learningDays}, {"seq",s.seq}, {"head",s.head}, {"basket",s.basket},
                    {"time",timeOf(s.slot,s.capacity)}, {"available",available(s.accounts)},
                    {"name",s.id == 1 ? "У парка" : "На набережной"},
                    {"address",s.id == 1 ? "Липовая, 7" : "Речная, 12"}});
        Json queue = Json::array();
        for (int i = s.slot; i < std::min(s.capacity, s.slot + 3); ++i) {
            queue.push_back(guestAt(game.seed, s.id, s.day, i));
        }
        obj["queue"] = queue;
        const auto offer = customerOffer(game.seed,s);
        obj["budget"] = offer.budget;
        obj["discounted"] = offer.discounted;
        obj["stock"] = Json::array();
        for (const auto& row : s.stock) {
            Json r = row;
            r["weight"] = weight(row);
            r["priceFactor"] = priceFactor(row);
            obj["stock"].push_back(r);
        }
        branches.push_back(std::move(obj));
    }
    return {{"revision",game.revision},{"stage",game.stage},{"shops",branches}};
}
} // namespace shop
