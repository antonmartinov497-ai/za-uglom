#include "queries.hpp"
#include "catalog.hpp"
#include "ledger.hpp"
#include "repository.hpp"
#include "validation.hpp"
#include <algorithm>
#include <array>
#include <sstream>

namespace shop {
namespace {
using sql::Statement;
constexpr char totalsSQL[] = R"(
    count(*),
    coalesce(sum(delta) FILTER (WHERE kind='sale'),0),
    coalesce(sum(-delta) FILTER (WHERE kind IN ('purchase','auto')),0),
    coalesce(sum(-delta) FILTER (WHERE kind='upgrade'),0),
    coalesce(sum(delta) FILTER (WHERE kind='opening'),0),
    coalesce(sum(delta) FILTER (WHERE kind IN ('send','receive')),0),
    coalesce(sum(owner),0),coalesce(sum(delta),0))";

Json aggregate(sql::Database& db, const std::string& where, const sql::Params& params) {
    Statement query(db, std::string("SELECT ") + totalsSQL + " FROM operations o WHERE " + where);
    query.params(params);
    if (!query.row()) throw std::runtime_error("Missing totals");
    return {{"count",query.integer(0)},{"revenue",query.integer(1)},{"purchases",query.integer(2)},
            {"investments",query.integer(3)},{"capital",query.integer(4)},{"transfers",query.integer(5)},
            {"withdrawn",query.integer(6)},{"net",query.integer(7)}};
}

struct Selection {
    std::string where = "o.store=? AND o.seq<=? AND o.day BETWEEN ? AND ?";
    sql::Params params;
    Seq head;
    Selection(sql::Database& db, const Filter& f) {
        Statement shop(db, "SELECT seq FROM shops WHERE id=?");
        shop.bind(f.store);
        require(shop.row(), "NOT_FOUND", "Торговая точка не открыта.", 404);
        head = f.head ? std::min(f.head,shop.integer(0)) : shop.integer(0);
        params = {f.store,head,f.from,f.to};
        if (!f.kind.empty()) {
            parseKind(f.kind);
            where += " AND o.kind=?";
            params.push_back(f.kind);
        }
        if (!f.sku.empty()) {
            product(f.sku);
            where += " AND EXISTS (SELECT 1 FROM items x WHERE x.store=o.store AND x.seq=o.seq AND x.sku=?)";
            params.push_back(f.sku);
        }
        if (!f.term.empty()) {
            const auto term = normalize(f.term);
            require(term.size() <= 240, "LONG_QUERY", "Слишком длинная строка поиска.", 400);
            if (term.starts_with("№") || term.starts_with("#")) {
                where += " AND o.seq=?";
                params.push_back(term.substr(term[0] == '#' ? 1 : std::string("№").size()));
            } else {
                where += " AND instr(o.search,?)>0";
                params.push_back(term);
            }
        }
    }
};
}

Json snapshot(sql::Database& db) {
    const auto game = loadGame(db);
    auto result = asJson(game);
    result["timeline"] = game.timeline;
    result["moment"] = game.moment;
    Statement count(db,"SELECT count(*) FROM timelines");
    if (count.row()) result["timelineCount"] = count.integer(0);
    result["recent"] = Json::object();
    Statement rows(db, std::string("SELECT ") + joinedColumns + R"( FROM operations o LEFT JOIN items i USING(store,seq)
        WHERE o.store=? AND o.seq>? ORDER BY o.seq DESC, i.position)");
    for (const auto& s : game.stores) {
        rows.bind(s.id, s.seq - 8);
        auto& recent = result["recent"][std::to_string(s.id)] = Json::array();
        forEachEntry(rows, [&](const Entry& e) { recent.push_back(asJson(e)); });
    }
    return result;
}

Json journal(sql::Database& db, const Filter& filter) {
    Selection q(db, filter);
    // Aggregate whole receipts, not duplicated rows of a join. Keyset paging
    // only affects which rows are returned, never the filtered totals.
    auto totals = aggregate(db, q.where, q.params);
    if (filter.before) {
        q.where += " AND o.seq<?";
        q.params.push_back(filter.before);
    }
    q.params.emplace_back(pageSize + 1);
    Statement rows(db, "WITH page AS (SELECT * FROM operations o WHERE " + q.where +
        " ORDER BY o.seq DESC LIMIT ?) SELECT " + joinedColumns +
        " FROM page o LEFT JOIN items i USING(store,seq) ORDER BY o.seq DESC, i.position");
    rows.params(q.params);
    auto entries = Json::array();
    bool more = false;
    forEachEntry(rows, [&](const Entry& e) {
        if (entries.size() < pageSize) entries.push_back(asJson(e));
        else more = true;
    });
    return {{"entries",entries},{"totals",totals},{"more",more},{"head",q.head}};
}

Json report(sql::Database& db, const Filter& f) {
    Statement shop(db, "SELECT day FROM shops WHERE id=?");
    shop.bind(f.store);
    require(shop.row(), "NOT_FOUND", "Точка не открыта.", 404);
    const int end = std::min(shop.small(0),f.to);
    require(f.from <= end, "INVALID_RANGE", "Этот период ещё не наступил.", 400);
    const sql::Params params{f.store,f.from,end};
    auto totals = aggregate(db, "store=? AND day BETWEEN ? AND ?", params);
    Statement boundaries(db, "SELECT after FROM operations WHERE store=? AND day<=? ORDER BY seq DESC LIMIT 1");
    auto balance = [&](int day) -> Money {
        boundaries.bind(f.store,day);
        return boundaries.row() ? boundaries.integer(0) : 0;
    };
    const auto opening = balance(f.from - 1);
    const auto closing = balance(end);

    Statement days(db, R"(SELECT day,
        coalesce(sum(delta) FILTER (WHERE kind='sale'),0),
        coalesce(sum(-delta) FILTER (WHERE kind IN ('purchase','auto','upgrade')),0),
        count(*) FILTER (WHERE kind='sale'), count(*) FILTER (WHERE kind='miss')
        FROM operations WHERE store=? AND day BETWEEN ? AND ? GROUP BY day ORDER BY day DESC LIMIT 90)");
    days.params(params);
    auto byDay = Json::array();
    while (days.row()) {
        byDay.push_back({{"day",days.small(0)},{"revenue",days.integer(1)},{"spent",days.integer(2)},
                         {"checks",days.integer(3)},{"missed",days.integer(4)}});
    }
    Statement productsSold(db, R"(SELECT i.sku,
        coalesce(sum(i.qty) FILTER (WHERE o.kind='sale'),0),
        coalesce(sum(i.qty*i.price) FILTER (WHERE o.kind='sale'),0),
        coalesce(sum(i.qty) FILTER (WHERE o.kind IN ('purchase','auto')),0),
        coalesce(sum(i.qty*i.price) FILTER (WHERE o.kind IN ('purchase','auto')),0)
        FROM operations o JOIN event_items i USING(store,seq,moment) WHERE o.store=? AND o.day BETWEEN ? AND ?
        AND o.kind IN ('sale','purchase','auto') GROUP BY i.sku ORDER BY 3 DESC,i.sku)");
    productsSold.params(params);
    auto bySku = Json::array();
    while (productsSold.row()) {
        bySku.push_back({{"sku",productsSold.text(0)},{"sold",productsSold.integer(1)},
            {"revenue",productsSold.integer(2)},{"bought",productsSold.integer(3)},{"spent",productsSold.integer(4)}});
    }
    return {{"from",f.from},{"to",end},{"totals",totals},{"opening",opening},{"closing",closing},
            {"byDay",byDay},{"bySku",bySku}};
}

void exportCsv(sql::Database& db, const Filter& filter, const std::function<bool(const std::string&)>& send) {
    Selection q(db, filter);
    Statement rows(db, std::string("SELECT ") + joinedColumns + " FROM operations o LEFT JOIN items i USING(store,seq) WHERE " +
        q.where + " ORDER BY o.seq,i.position");
    rows.params(q.params);
    // One row per operation keeps SUM of the cash column meaningful even
    // for receipts with several products. Text originates from the catalog.
    std::ostringstream out;
    out << "\xEF\xBB\xBF" "Точка;Номер;День;Время;Операция;Товары (шт. × цена, остатки);"
           "Касса до;Изменение;Касса после;Владельцу;Выручка;Закупки;Расширение;SHA-256\r\n";
    struct Cancelled {};
    try {
        forEachEntry(rows,[&](const Entry& e) {
            out << e.store << ';' << e.seq << ';' << e.day << ';' << e.time << ';' << title(e.kind) << ";\"";
            for (std::size_t n = 0; n < e.items.size(); ++n) {
                const auto& i = e.items[n];
                if (n) out << " | ";
                out << product(i.sku).name << ' ' << i.qty << " × " << i.price << ", " << i.before << " → " << i.after;
            }
            out << "\";" << e.before << ';' << e.delta << ';' << e.after << ';' << e.owner << ';'
                << (e.kind == Kind::sale ? e.delta : 0) << ';'
                << ((e.kind == Kind::automatic || e.kind == Kind::purchase) ? -e.delta : 0) << ';'
                << (e.kind == Kind::upgrade ? -e.delta : 0) << ';' << e.hash << "\r\n";
            if (out.tellp() >= 32768) {
                if (!send(out.str())) throw Cancelled{};
                out.str("");
            }
        });
        if (out.tellp() > 0) send(out.str());
    } catch (const Cancelled&) {
        return; // the browser closed the download
    }
}
} // namespace shop
