#include "validation.hpp"
#include "catalog.hpp"
#include "timeline.hpp"
#include <algorithm>
#include <charconv>
#include <set>

namespace shop {
namespace {
void valid(bool ok, const char* message) {
    if (!ok) throw Error("INVALID_INPUT", message, 400);
}

void fields(const Json& value, std::initializer_list<std::string_view> names) {
    valid(value.is_object(), "Ожидается объект JSON.");
    for (const auto& [field, _] : value.items()) {
        valid(std::find(names.begin(), names.end(), field) != names.end(), "В запросе есть лишние поля.");
    }
}

const Json& field(const Json& obj, const char* key) {
    valid(obj.contains(key), "В запросе не хватает обязательного поля.");
    return obj.at(key);
}

Seq integer(const Json& obj, const char* name, Seq low, Seq high) {
    const auto& v = field(obj, name);
    valid(v.is_number_integer(), "Требуется целое число.");
    if (v.is_number_unsigned()) valid(v.get<std::uint64_t>() <= static_cast<std::uint64_t>(high), "Число слишком велико.");
    const auto n = v.get<Seq>();
    valid(n >= low && n <= high, "Число вне допустимого диапазона.");
    return n;
}
int small(const Json& o, const char* key, int low, int high) {
    return static_cast<int>(integer(o, key, low, high));
}
std::string text(const Json& v) {
    valid(v.is_string() && !v.get_ref<const std::string&>().empty() &&
          v.get_ref<const std::string&>().size() <= 80, "Проверьте текстовое поле.");
    return v.get<std::string>();
}
std::string sku(const Json& value) {
    const auto id = text(value);
    product(id);
    return id;
}
void list(const Json& v) {
    valid(v.is_array() && !v.empty() && v.size() <= products.size(), "Выберите товары.");
}
std::vector<Quantity> lines(const Json& array) {
    list(array);
    std::vector<Quantity> result;
    result.reserve(array.size());
    std::set<std::string> ids;
    for (const auto& row : array) {
        fields(row, {"sku","qty"});
        auto id = sku(field(row, "sku"));
        valid(ids.insert(id).second, "Товары не должны повторяться.");
        result.push_back({id, small(row,"qty",1,maxQty)});
    }
    return result;
}
Policy policy(const Json& o) {
    fields(o, {"skus","rule"});
    const auto& skus = field(o, "skus");
    list(skus);
    Policy p;
    std::set<std::string> seen;
    for (const auto& v : skus) {
        const auto id = sku(v);
        valid(seen.insert(id).second, "Выберите каждый товар один раз.");
        p.skus.push_back(id);
    }
    const auto& r = field(o, "rule");
    fields(r, {"enabled","floor","target"});
    valid(field(r, "enabled").is_boolean(), "Укажите, включён ли автозаказ.");
    p.rule = {r.at("enabled").get<bool>(),small(r,"floor",0,maxTarget-1),small(r,"target",1,maxTarget)};
    valid(p.rule.floor < p.rule.target, "Запас после поставки должен быть выше порога.");
    return p;
}

Action parseAction(const Json& a) {
    const auto type = text(field(a, "type"));
    if (type == "purchase") {
        fields(a, {"type","items"});
        return Purchase{lines(field(a,"items"))};
    }
    if (type == "sell" || type == "skip" || type == "bargain") {
        fields(a, {"type","basket"});
        auto basket = text(field(a, "basket"));
        if (type == "sell") return Sell{basket};
        if (type == "bargain") return Bargain{basket};
        return Skip{basket};
    }
    if (type == "withdraw") {
        fields(a, {"type","amount"});
        return Withdraw{integer(a,"amount",1,maxAmount)};
    }
    if (type == "rule") {
        fields(a, {"type","policy"});
        return policy(field(a, "policy"));
    }
    if (type == "price") {
        fields(a, {"type","sku","price"});
        return Price{sku(field(a,"sku")),integer(a,"price",1,2000)};
    }
    if (type == "simulate") {
        fields(a, {"type","days","policy"});
        Simulate plan{small(a,"days",1,maxDays),std::nullopt};
        if (a.contains("policy")) plan.policy = policy(a.at("policy"));
        return plan;
    }
    if (type == "expand" || type == "reset") {
        fields(a, {"type"});
        if (type == "expand") return Expand{};
        return Reset{};
    }
    if (type == "transfer") {
        fields(a, {"type","to","amount"});
        return Transfer{small(a,"to",1,2),integer(a,"amount",1,maxAmount)};
    }
    if (type == "move") {
        fields(a, {"type","to","items"});
        return Move{small(a,"to",1,2),lines(field(a,"items"))};
    }
    throw Error("INVALID_ACTION", "Неизвестная команда.", 400);
}
} // namespace

Command parseCommand(const Json& data) {
    fields(data, {"revision","store","action"});
    return {integer(data, "revision", 0, 9007199254740991LL), small(data, "store", 1, 2),
            parseAction(field(data, "action"))};
}

Travel parseTravel(const Json& data) {
    constexpr Seq maxId = 9007199254740991LL;
    const auto revision = integer(data,"revision",0,maxId);
    if (data.contains("timeline")) {
        fields(data,{"revision","timeline"});
        return {revision,0,0,integer(data,"timeline",1,maxId)};
    }
    fields(data,{"revision","store","seq"});
    return {revision,small(data,"store",1,2),integer(data,"seq",1,maxId),0};
}

void validateKey(std::string_view key) {
    valid(key.size() >= 8 && key.size() <= 96 && std::all_of(key.begin(), key.end(), [](char c){
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
               (c >= '0' && c <= '9') || c == '-' || c == '_';
    }), "Требуется ключ операции Idempotency-Key.");
}

Seq number(std::string_view value, Seq low, Seq high) {
    valid(!value.empty(), "Пустой числовой параметр.");
    Seq result = 0;
    const auto* start = value.data();
    const auto* end = start + value.size();
    auto [pos, error] = std::from_chars(start, end, result);
    valid(error == std::errc{} && pos == end && result >= low && result <= high, "Проверьте числовой параметр.");
    return result;
}
} // namespace shop
