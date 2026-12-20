#include "queries.hpp"
#include "repository.hpp"
#include "schema.hpp"
#include "timeline.hpp"
#include <numeric>

namespace shop {

// Offline or alongside a running game. The caller opens the file READONLY
// and pins one read transaction for SQLite checks, SQL and both replays.
Json verifySave(sql::Database& db) {
    sql::Statement version(db,"PRAGMA user_version");
    if (!version.row() || (version.small(0)!=2 && version.small(0)!=3)) {
        throw std::runtime_error("Unsupported schema. Expected a version 2 or 3 game.");
    }
    sql::Statement integrity(db,"PRAGMA integrity_check(1)");
    if (!integrity.row()) throw std::runtime_error("No result from SQLite integrity_check");
    const auto status = integrity.text(0);
    if (status!="ok") return {{"ok",false},{"integrity",status}};

    Seq foreignKeys = 0, differences = 0;
    sql::Statement fk(db,"PRAGMA foreign_key_check");
    while (fk.row()) ++foreignKeys;
    Json examples = Json::array();
    sql::Statement check(db,reconcileQuery);
    while (check.row()) {
        ++differences;
        if (differences>10) continue;
        Json entry{{"store",check.small(0)},{"issue",check.text(3)}};
        if (!check.isNull(1)) entry["seq"] = check.integer(1);
        if (!check.isNull(2)) entry["sku"] = check.text(2);
        examples.push_back(std::move(entry));
    }

    const auto game = loadGame(db);
    bool ok = !foreignKeys && !differences && !game.stores.empty() && validSnapshot(db,game);
    Json shops = Json::array();
    for (const auto& s : game.stores) {
        const auto replay = audit(db,s.id);
        const auto units = std::accumulate(s.stock.begin(),s.stock.end(),0,
            [](int n, const Stock& r){ return n+r.qty; });
        shops.push_back({{"id",s.id},{"cash",s.accounts.cash},{"stockUnits",units},
                         {"operations",s.seq},{"verified",replay.at("verified")},{"head",replay.at("head")},
                         {"ok",replay.at("ok")},{"error",replay.at("error")}});
        if (!replay.at("ok").get<bool>()) ok = false;
    }
    const auto history = version.small(0)==3 ? checkHistory(db,game) : Json(nullptr);
    const int historyIssues = !history.is_null() && !history.at("ok").get<bool>() ? 1 : 0;
    return {{"ok",ok && historyIssues==0},{"schema",version.small(0)},{"revision",game.revision},{"integrity",status},
            {"timeline",game.timeline},{"historyIssues",historyIssues},{"history",history},
            {"foreignKeyErrors",foreignKeys},{"sqlDifferences",differences},{"examples",examples},{"shops",shops}};
}
} // namespace shop
