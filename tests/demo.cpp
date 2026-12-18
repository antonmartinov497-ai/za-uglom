#include "catalog.hpp"
#include "engine.hpp"
#include "queries.hpp"
#include "repository.hpp"
#include "validation.hpp"
#include <algorithm>
#include <chrono>
#include <iostream>

using namespace shop;

// The stress run lives entirely in memory. It never opens a player's file.
int main(int argc, char** argv) try {
    int days = 120;
    if (argc == 3 && std::string(argv[1]) == "--days") {
        days = static_cast<int>(number(argv[2], 1, 2000));
    } else if (argc != 1) {
        std::cerr << "usage: shop-demo [--days 1..2000]\n";
        return 2;
    }
    const auto start = std::chrono::steady_clock::now();
    sql::Database db(":memory:");
    initialize(db, 4711);
    Seq rev = 0;
    auto run = [&](int store, const Json& action) {
        Json body = {{"store",store},{"revision",rev},{"action",action}};
        auto response = applyCommand(db, "demo-key-" + std::to_string(rev), body);
        rev = response.at("revision").get<Seq>();
        return response.at("run");
    };
    auto plan = [&](int store, int n) {
        Json skus = Json::array();
        const auto game = loadGame(db);
        for (const auto& row : game.at(store).stock) skus.push_back(row.sku);
        const Json policy = {{"skus",skus},{"rule",Rule{true,3,12}}};
        return Json{{"type","simulate"},{"days",n},{"policy",policy}};
    };
    auto verify = [](bool ok, const char* message) {
        if (!ok) throw std::runtime_error(message);
    };
    run(1,{{"type","purchase"},{"items",Json::array({{{"sku","milk"},{"qty",3}}})}});
    run(1,{{"type","sell"},{"basket","1-1-0"}});
    const auto first = loadGame(db).at(1);
    verify(first.accounts.cash == capital - 162 + 190 && first.item("milk").qty == 14, "first receipt mismatch");
    const auto scenario = plan(1, 3);
    const auto forecast = preview(loadGame(db), parseCommand({{"store",1},{"revision",rev},{"action",scenario}}));
    verify(run(1,scenario) == forecast.at("proposed"), "forecast differs from commit");
    run(1,{{"type","withdraw"},{"amount",100}});
    run(1,{{"type","expand"}});
    run(1,plan(1,8));
    run(1,{{"type","expand"}});
    run(1,{{"type","transfer"},{"amount",650},{"to",2}});
    run(2,{{"type","move"},{"to",1},{"items",Json::array({{{"sku","apple"},{"qty",1}}})}});
    for (int id : {1,2}) {
        for (int left = days; left > 0; left -= maxDays) run(id,plan(id,std::min(left,maxDays)));
    }
    const auto committed = std::chrono::steady_clock::now();
    const auto game = loadGame(db);
    Seq operations = 0, sales = 0, autoOrders = 0;
    Money cash = 0, expected = capital;
    auto checks = Json::array();
    for (const auto& s : game.stores) {
        const auto result = audit(db,s.id);
        verify(result.at("ok").get<bool>(), "replay failure");
        Filter filter;
        filter.store = s.id;
        const auto totals = report(db,filter).at("totals");
        const auto& a = s.accounts;
        verify(totals.at("net") == a.cash && totals.at("withdrawn") == a.withdrawn, "SQL totals mismatch");
        operations += s.seq;
        sales += a.checks;
        autoOrders += a.automated;
        cash += a.cash;
        expected += a.revenue - a.purchases - a.investments - a.withdrawn;
        checks.push_back({{"id",s.id},{"day",s.day},{"cash",a.cash},{"verified",s.seq},{"head",s.head}});
    }
    verify(cash == expected, "inter-store transfers leaked value");
    const auto done = std::chrono::steady_clock::now();
    auto ms = [](auto d) { return std::chrono::duration_cast<std::chrono::milliseconds>(d).count(); };
    Json summary = {{"verified",true},{"seed",game.seed},{"stage",game.stage},{"operations",operations},
        {"sales",sales},{"auto_orders",autoOrders},{"cash",cash},{"forecast_matched",true},
        {"write_ms",ms(committed-start)},{"check_ms",ms(done-committed)},{"stores",checks}};
    std::cout << summary.dump(2) << '\n';
    return 0;
} catch (const std::exception& e) {
    std::cerr << "FAILED: " << e.what() << '\n';
    return 1;
}
