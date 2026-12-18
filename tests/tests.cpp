#include "catalog.hpp"
#include "demand.hpp"
#include "engine.hpp"
#include "ledger.hpp"
#include "queries.hpp"
#include "repository.hpp"
#include "validation.hpp"
#include <algorithm>
#include <array>
#include <barrier>
#include <filesystem>
#include <iostream>
#include <random>
#include <set>
#include <thread>

// No testing framework or network access required. Checks stay on in Release.
namespace {
using namespace shop;

#define CHECK(expression) do { if (!(expression)) throw std::runtime_error( \
    std::string(#expression) + " at line " + std::to_string(__LINE__)); } while (false)

template<class F> void rejects(const std::string& code, F fn) {
    try { fn(); }
    catch (const Error& e) { CHECK(e.code == code); return; }
    throw std::runtime_error("Expected rejection: " + code);
}

Json command(Seq revision, const Json& action, int store = 1) {
    return {{"revision",revision},{"store",store},{"action",action}};
}
Json sale(std::string id = "1-1-0") { return {{"type","sell"},{"basket",id}}; }
Json line(const std::string& sku, int qty) { return {{"sku",sku},{"qty",qty}}; }
Json order(const std::string& sku, int qty) {
    return {{"type","purchase"},{"items",Json::array({line(sku,qty)})}};
}
Json policy(const Store& s, int floor = 3, int target = 12) {
    auto list = Json::array();
    for (const auto& r : s.stock) list.push_back(r.sku);
    return {{"skus",list},{"rule",Rule{true,floor,target}}};
}

struct Fixture {
    sql::Database db{":memory:"};
    Seq revision = 0;
    explicit Fixture(std::uint32_t seed = 4711) { initialize(db,seed); }

    Json send(const Json& action, int store = 1) {
        auto body = command(revision,action,store);
        auto result = applyCommand(db, "test-key-" + std::to_string(revision), body);
        ++revision;
        CHECK(result.at("revision") == revision);
        return result.at("run");
    }
    Store store(int id = 1) { return loadGame(db).at(id); }
    Json simulate(int days, int id = 1) {
        return send({{"type","simulate"},{"days",days},{"policy",policy(store(id))}},id);
    }
    void network() {
        simulate(4);
        send({{"type","expand"}});
        simulate(10);
        send({{"type","expand"}});
    }
    void balanced(int id = 1) {
        CHECK(audit(db,id).at("ok").get<bool>());
        const auto s = store(id);
        Filter filter;
        filter.store = id;
        const auto t = journal(db,filter).at("totals");
        CHECK(t.at("net") == s.accounts.cash);
        CHECK(t.at("revenue") == s.accounts.revenue);
        CHECK(t.at("withdrawn") == s.accounts.withdrawn);
        CHECK(t.at("count") == s.seq);
        CHECK(t.at("investments") == s.accounts.investments);
        CHECK(t.at("purchases") == s.accounts.purchases);
    }
};

void trade() {
    Fixture f;
    const auto initial = f.store();
    CHECK(initial.accounts.cash == 5000 && initial.item("milk").qty == 12);
    f.send(order("milk",3));
    const auto afterOrder = f.store();
    CHECK(afterOrder.accounts.cash == 4838 && afterOrder.item("milk").qty == 15);
    CHECK(afterOrder.basket.id == initial.basket.id);
    f.send(sale());
    const auto afterSale = f.store();
    CHECK(afterSale.accounts.cash == 5028 && afterSale.item("milk").qty == 14);
    CHECK(afterSale.item("apple").qty == 18 && afterSale.item("bread").qty == 17);
    const auto e = getReceipt(f.db,1,3);
    CHECK(e.before == 4838 && e.after == 5028 && e.delta == 190);
    CHECK(e.items.size() == 3 && e.items.at(1).delta == -1 && e.items.at(2).qty == 2);
    CHECK(e.details.at("order") == 1 && e.details.at("guest") == 0);
    rejects("OLD_BASKET",[&]{ f.send(sale()); });
    CHECK(f.store().seq == 3);
    f.balanced();
}

void allOrNothing() {
    Fixture f;
    const auto initial = snapshot(f.db);
    auto mixed = order("bread",1);
    mixed["items"].push_back(line("cheese",100));
    rejects("NO_CASH",[&]{ f.send(mixed); });
    CHECK(snapshot(f.db) == initial);
    rejects("LOCKED",[&]{ f.send(order("honey",1)); });
    rejects("NOT_EARNED",[&]{ f.send({{"type","withdraw"},{"amount",1}}); });
    rejects("MORE_SALES",[&]{ f.send({{"type","expand"}}); });
    CHECK(snapshot(f.db) == initial);

    // Empty shelves by playing normally. No fabricated negative inventory.
    f.send({{"type","simulate"},{"days",8}});
    bool failed = false;
    for (int i=0; i<24 && !failed; ++i) {
        const auto current = f.store();
        const auto held = snapshot(f.db);
        try { f.send(sale(current.basket.id)); }
        catch (const Error& e) {
            CHECK(e.code == "NO_STOCK");
            CHECK(snapshot(f.db) == held);
            failed = true;
        }
    }
    CHECK(failed);
    f.balanced();
}

void boundary() {
    auto invalid = [&](Json j) { rejects("INVALID_INPUT",[&]{ parseCommand(command(0,j)); }); };
    invalid(order("milk",0));
    invalid(order("milk",-2));
    invalid(order("milk",1001));
    auto bad = order("milk",1);
    bad["items"].push_back(line("milk",2));
    invalid(bad);
    bad = order("milk",1);
    for (const auto& v : Json::array({1.2,true,"5",nullptr,1e100,18446744073709551615ULL})) {
        bad["items"][0]["qty"] = v;
        invalid(bad);
    }
    bad = sale();
    bad["price"] = 100000;
    invalid(bad);
    invalid({{"type","simulate"},{"days",181}});
    invalid({{"type","simulate"},{"days",0}});
    invalid({{"type","transfer"},{"amount",-3},{"to",1}});
    invalid({{"type","rule"},{"policy",{{"skus",{"milk"}},{"rule",Rule{true,5,5}}}}});
    rejects("BAD_SKU",[&]{ parseCommand(command(0,order("unlisted",1))); });
    rejects("INVALID_INPUT",[]{ validateKey("bad key="); });
    rejects("INVALID_INPUT",[]{ number("12x",1,100); });
    rejects("INVALID_INPUT",[]{ number("",1,100); });
    rejects("INVALID_INPUT",[]{ number("9999999999999999999999",0,100); });
}

void retry() {
    Fixture f;
    const auto c = command(0,sale());
    const auto a = applyCommand(f.db,"same-key-1",c);
    const auto b = applyCommand(f.db,"same-key-1",c);
    CHECK(a == b);
    rejects("STALE",[&]{ applyCommand(f.db,"other-key-1",c); });
    rejects("KEY_REUSED",[&]{ applyCommand(f.db,"same-key-1",command(1,order("bread",1))); });
    CHECK(f.store().accounts.cash == 5190 && f.store().seq == 2);
    f.balanced();
}

void ownerAndTimeMachine() {
    Fixture f;
    f.send(sale());
    rejects("NOT_EARNED",[&]{ f.send({{"type","withdraw"},{"amount",191}}); });
    f.send({{"type","withdraw"},{"amount",190}});
    CHECK(!available(f.store().accounts));
    CHECK(f.store().accounts.withdrawn == 190 && f.store().accounts.cash == 5000);
    const auto past = audit(f.db,1,2);
    CHECK(past.at("balances").at("cash") == 5190);
    CHECK(past.at("balances").at("withdrawn") == 0);
    CHECK(past.at("stock").at("bread") == 17);
    CHECK(past.at("ok") && past.at("head") == getReceipt(f.db,1,2).hash);
    CHECK(f.store().accounts.cash == 5000);
    f.balanced();
}

void rules() {
    Fixture f;
    const Json settings{{"skus",{"milk"}},{"rule",Rule{true,11,16}}};
    f.send({{"type","rule"},{"policy",settings}});
    CHECK(f.store().seq == 2);
    auto run = f.send(sale());
    CHECK(run.at("automated") == 1 && run.at("purchases") == 270);
    const auto receipt = getReceipt(f.db,1,4);
    CHECK(receipt.kind == Kind::automatic);
    CHECK(receipt.details.at("trigger") == 3 && receipt.items[0].before == 11);
    CHECK(receipt.items[0].after == 16 && receipt.after == 4920);
    f.balanced();

    Fixture low;
    const Json large{{"skus",{"cheese"}},{"rule",Rule{true,7,500}}};
    low.send({{"type","rule"},{"policy",large}});
    auto refused = getReceipt(low.db,1,3);
    CHECK(refused.kind == Kind::blocked && refused.items[0].qty == 493);
    CHECK(refused.items[0].delta == 0 && refused.after == 5000);
    CHECK(low.store().accounts.purchases == 0);
    low.balanced();
}

void lastCash() {
    Fixture f;
    f.send({{"type","purchase"},{"items",Json::array({
        line("bread",5),line("milk",5),line("cheese",10),line("apple",232)
    })}});
    CHECK(f.store().accounts.cash==0);
    const auto empty = snapshot(f.db);
    rejects("NO_CASH",[&]{ f.send(order("apple",1)); });
    CHECK(snapshot(f.db)==empty);

    // Both rules are affordable alone after the sale, but not together.
    // Reversed input order must not affect priority.
    const Json settings{{"skus",{"cheese","milk"}},{"rule",Rule{true,17,18}}};
    CHECK(f.send({{"type","rule"},{"policy",settings}}).at("blocked")==2);
    const auto run = f.send(sale());
    CHECK(run.at("automated")==1 && run.at("blocked")==1 && run.at("purchases")==108);
    const auto s = f.store();
    CHECK(s.accounts.cash==82 && s.item("milk").qty==18 && s.item("cheese").qty==17);
    const auto last = getReceipt(f.db,1,s.seq);
    CHECK(last.kind==Kind::blocked && last.delta==0 && last.items.at(0).sku=="cheese");
    CHECK(last.details.at("trigger")==s.seq-2);
    CHECK(!available(s.accounts));
    f.balanced();
}

void pricingAndLearning() {
    Fixture f;
    auto first = f.store().basket;
    f.send({{"type","price"},{"sku","bread"},{"price",90}});
    CHECK(priceFactor(f.store().item("bread")) == 50);
    CHECK(Json(f.store().basket) == Json(first));
    rejects("PRICE_BOUNDS",[&]{ f.send({{"type","price"},{"sku","bread"},{"price",25}}); });
    f.send(sale());
    CHECK(f.store().accounts.revenue == 190);
    f.simulate(5);
    const auto frozen = f.store();
    CHECK(frozen.learningDays == 5);
    CHECK(std::any_of(frozen.stock.begin(),frozen.stock.end(),[](auto& r){ return r.trend != 100; }));
    const auto proof = audit(f.db,1);
    f.send({{"type","reset"}});
    const auto clean = f.store();
    CHECK(clean.learningDays == 0 && clean.item("bread").price == 90);
    CHECK(Json(clean.basket) == Json(frozen.basket));
    CHECK(clean.accounts == frozen.accounts);
    CHECK(audit(f.db,1,frozen.seq) == proof);
    for (const auto& r : clean.stock) CHECK(r.trend == 100 && !r.today && !r.previous);
    bool different = false;
    auto a = frozen, b = clean;
    for (int i=1;i<100;++i) {
        a.slot = b.slot = i;
        different |= Json(nextBasket(4711,a)) != Json(nextBasket(4711,b));
    }
    CHECK(different);
    f.balanced();
}

void customerBudget() {
    Fixture f;
    rejects("NO_OFFER", [&]{ f.send({{"type","bargain"},{"basket","1-1-0"}}); });
    for (const auto& p : products) if (p.stage == 1) {
        f.send({{"type","price"},{"sku",p.sku},{"price",p.recommended*3}});
    }
    // The standing customer keeps the price locked before the increase.
    CHECK(f.send(sale()).at("revenue") == 190);
    auto current = f.store();
    const auto offer = customerOffer(4711,current);
    CHECK(!offer.discounted.empty());
    Money normal = 0;
    for (const auto& line : offer.discounted) normal += line.qty*product(line.sku).recommended;
    CHECK(offer.budget >= normal && offer.budget < 3*normal);
    rejects("BUDGET",[&]{ f.send(sale(current.basket.id)); });
    CHECK(snapshot(f.db)["shops"][0]["seq"] == current.seq);
    const auto negotiated = f.send({{"type","bargain"},{"basket",current.basket.id}});
    CHECK(negotiated.at("revenue") == normal);
    const auto detail = getReceipt(f.db,1,current.seq+1);
    CHECK(detail.details.at("discount") == normal*2);
    CHECK(detail.details.at("original") == Json(current.basket.items));
    for (const auto& item : detail.items) CHECK(item.price == product(item.sku).recommended);
    const auto run = f.simulate(1);
    CHECK(run.at("overBudget") == 22 && run.at("checks") == 0);
    CHECK(f.store().accounts.revenue == 190+normal);
    f.balanced();
}

void forecast() {
    Fixture f;
    f.send(sale());
    const auto game = loadGame(f.db);
    const auto original = snapshot(f.db);
    Json plan{{"type","simulate"},{"days",7},{"policy",policy(game.at(1))}};
    const auto c = parseCommand(command(game.revision, plan));
    const auto result = preview(game,c);
    CHECK(result == preview(game,c) && snapshot(f.db) == original);
    CHECK(result.at("current").at("missed") > result.at("proposed").at("missed"));
    CHECK(result.at("proposed").at("checks") == 167);
    CHECK(f.send(plan) == result.at("proposed"));
    rejects("STALE",[&]{ preview(loadGame(f.db),c); });
    f.balanced();
}

void periodsAndPaging() {
    Fixture f;
    f.simulate(9);
    Filter first;
    first.from = 1;
    first.to = 3;
    auto left = report(f.db,first);
    Filter rest;
    rest.from = 4;
    auto right = report(f.db,rest);
    CHECK(left.at("closing") == right.at("opening"));
    const auto now = f.store();
    CHECK(left["totals"]["net"].get<Money>() + right["totals"]["net"].get<Money>() == now.accounts.cash);
    Filter empty;
    empty.from = empty.to = now.day;
    const auto current = report(f.db,empty);
    CHECK(current.at("totals").at("count") == 0 && current.at("closing") == now.accounts.cash);

    Filter page;
    auto j = journal(f.db,page);
    const auto snapshotHead = j["head"].get<Seq>();
    f.send(order("apple",2));
    std::set<Seq> seen;
    while (true) {
        CHECK(j.at("totals").at("count") == snapshotHead);
        for (const auto& e : j.at("entries")) CHECK(seen.insert(e.at("seq").get<Seq>()).second);
        if (!j.at("more").get<bool>()) break;
        page.head = snapshotHead;
        page.before = j.at("entries").back().at("seq").get<Seq>();
        j = journal(f.db,page);
    }
    CHECK(static_cast<Seq>(seen.size()) == snapshotHead);
    Filter q;
    q.kind = "sale";
    q.term = "МоЛоКо";
    auto found = journal(f.db,q);
    CHECK(found.at("totals").at("count") > 0);
    q.term.clear();
    q.sku = "milk";
    CHECK(found == journal(f.db,q));
    q.sku.clear();
    q.term = "#0003";
    CHECK(journal(f.db,q).at("entries").size() == 1);
    q.term = "%' OR 1=1 --";
    CHECK(journal(f.db,q).at("entries").empty());
    std::string csv;
    exportCsv(f.db,Filter{},[&](const std::string& chunk){ csv += chunk; return true; });
    CHECK(std::count(csv.begin(),csv.end(),'\n') == f.store().seq+1);
    CHECK(csv.starts_with("\xEF\xBB\xBF"));
    f.balanced();
}

void network() {
    Fixture f;
    f.network();
    auto game = loadGame(f.db);
    CHECK(game.stage == 3 && game.stores.size() == 2);
    CHECK(game.at(1).stock.size() == 12 && game.at(2).stock.size() == 12);
    CHECK(game.at(1).accounts.investments == 10000);
    CHECK(game.at(2).accounts.cash == 1755);
    rejects("MAX_STAGE",[&]{ f.send({{"type","expand"}}); });
    rejects("SAME_STORE",[&]{ f.send({{"type","transfer"},{"to",1},{"amount",5}}); });
    f.send({{"type","transfer"},{"to",2},{"amount",500}});
    f.send({{"type","move"},{"to",1},{"items",Json::array({line("cake",2),line("milk",1)})}},2);
    const auto a = f.store(), b = f.store(2);
    CHECK(b.item("cake").qty == 1 && a.item("cake").qty == 2);
    CHECK(a.accounts.cash+b.accounts.cash == game.at(1).accounts.cash+game.at(2).accounts.cash);
    CHECK(a.accounts.revenue == game.at(1).accounts.revenue && !b.accounts.revenue);
    CHECK(a.day != b.day && b.slot == 0);
    const auto held = snapshot(f.db);
    rejects("NO_STOCK",[&]{ f.send({{"type","move"},{"to",1},
        {"items",Json::array({line("bread",1),line("cake",4)})}},2); });
    CHECK(held == snapshot(f.db));
    f.balanced();
    f.balanced(2);
}

void remoteRestock() {
    Fixture f;
    f.network();
    const auto source = f.store(), dest = f.store(2);
    const Json rule{{"skus",{"milk"}},{"rule",Rule{true,3,45}}};
    const auto declined = f.send({{"type","rule"},{"policy",rule}},2);
    CHECK(declined.at("blocked")==1 && declined.at("restocks").at("store")==2);
    CHECK(f.store(2).accounts.cash==dest.accounts.cash);
    const auto result = f.send({{"type","transfer"},{"amount",1000},{"to",2}});
    const auto& orders = result.at("restocks");
    const auto receipt = getReceipt(f.db,2,orders.at("lastSeq").get<Seq>());
    CHECK(result.at("purchases")==0 && result.at("automated")==0 && result.at("cash")==-1000);
    CHECK(orders.at("store")==2 && orders.at("count")==1 && orders.at("spent")==42*54);
    CHECK(orders.at("units")==42 && orders.at("lastSku")=="milk");
    CHECK(receipt.kind==Kind::automatic && receipt.details.at("trigger")==receipt.seq-1);
    CHECK(getReceipt(f.db,2,receipt.seq-1).kind==Kind::receive);
    CHECK(f.store(2).item("milk").qty==45 && f.store(2).accounts.cash==dest.accounts.cash+1000-42LL*54);
    CHECK(f.store().accounts.cash==source.accounts.cash-1000);
    f.balanced();
    f.balanced(2);
}

void pairedRollback() {
    Fixture f;
    f.network();
    const auto before = snapshot(f.db);
    const Json move{{"type","move"},{"to",1},{"items",Json::array({line("cake",2)})}};
    f.db.exec(R"(CREATE TEMP TRIGGER fail_destination BEFORE INSERT ON operations
        WHEN NEW.kind='accept' BEGIN SELECT RAISE(ABORT,'test destination failure'); END;)");
    bool failed = false;
    try { f.send(move,2); } catch (const sql::Failure&) { failed=true; }
    CHECK(failed && before==snapshot(f.db));
    f.db.exec("DROP TRIGGER fail_destination");
    f.send(move,2);
    CHECK(f.store(2).item("cake").qty==1);
    f.balanced(1);
    f.balanced(2);
}

void sameTimeline() {
    Fixture a(201), b(201);
    for (auto* f : {&a,&b}) {
        f->send({{"type","price"},{"sku","choco"},{"price",270}});
        f->send({{"type","rule"},{"policy",policy(f->store())}});
        f->send(sale());
    }
    const auto longRun = a.send({{"type","simulate"},{"days",14}});
    Seq operations = 0;
    for (const int n : {1,2,4,7}) {
        operations += b.send({{"type","simulate"},{"days",n}}).at("operations").get<Seq>();
    }
    CHECK(longRun.at("operations")==operations && longRun.at("overBudget").get<int>()>0);
    auto one = snapshot(a.db), many = snapshot(b.db);
    CHECK(one.at("revision")!=many.at("revision"));
    one.erase("revision");
    many.erase("revision");
    CHECK(one==many); // Includes the exact same ledger head and next basket.
    a.balanced();
    b.balanced();
}

void rollbackOnStorageFailure() {
    Fixture f;
    const auto held = snapshot(f.db);
    // Fail between two inserts of a multi-item receipt. The entire transaction
    // including the idempotency key and the first line must be retryable.
    f.db.exec(R"(CREATE TEMP TRIGGER fail_second BEFORE INSERT ON items
        WHEN NEW.position=1 BEGIN SELECT RAISE(ABORT,'test fault'); END;)");
    bool failed = false;
    try { f.send(sale()); }
    catch (const std::runtime_error&) { failed = true; }
    CHECK(failed && snapshot(f.db) == held);
    f.db.exec("DROP TRIGGER fail_second");
    f.send(sale());
    CHECK(f.store().seq == 2);
    f.balanced();
}

void corruptionDetection() {
    Fixture f;
    f.send(sale());
    for (const auto* query : {"DELETE FROM operations", "UPDATE operations SET day=4",
                               "DELETE FROM items", "UPDATE items SET price=400"}) {
        bool denied = false;
        try { f.db.exec(query); } catch (const std::runtime_error&) { denied=true; }
        CHECK(denied);
    }
    f.balanced();
    f.db.exec("UPDATE stock SET qty=qty+1 WHERE sku='milk'");
    CHECK(!audit(f.db,1).at("ok").get<bool>());
    f.db.exec("UPDATE stock SET qty=qty-1 WHERE sku='milk'");
    f.balanced();
    // In-memory disposable DB only. Model a corrupted row beneath the guard.
    f.db.exec("DROP TRIGGER immutable_items; UPDATE items SET price=price+1 WHERE seq=2 AND sku='milk'");
    const auto proof = audit(f.db,1);
    CHECK(!proof.at("ok").get<bool>() && proof.at("verified") == 1);
}

void commercialReplay() {
    Fixture f;
    f.send(sale());
    f.send(order("apple",1));
    f.balanced();
    // Both total and line quantities still agree, and the altered receipt
    // even has a fresh digest. A cash-only replay would accept the prefix.
    f.db.exec(R"(DROP TRIGGER immutable_items;
        DROP TRIGGER immutable_operations;
        UPDATE items SET price=price+5 WHERE seq=2 AND sku='bread';
        UPDATE items SET price=price-5 WHERE seq=2 AND sku='milk';)");
    const auto changed = getReceipt(f.db,1,2);
    CHECK(changed.delta==190 && changed.items.at(0).price==50 && changed.items.at(1).price==80);
    sql::Statement(f.db,"UPDATE operations SET hash=? WHERE seq=2").write(digest(changed));
    const auto price = audit(f.db,1,2);
    CHECK(!price.at("ok").get<bool>() && price.at("verified")==1);
    CHECK(price.at("error").get<std::string>().find("Цена в заказе")!=std::string::npos);

    Fixture g;
    g.send({{"type","rule"},{"policy",{{"skus",{"milk"}},{"rule",Rule{true,11,16}}}}});
    g.send(sale());
    g.send(order("bread",1));
    auto automatic = getReceipt(g.db,1,4);
    CHECK(automatic.kind==Kind::automatic && automatic.details.at("trigger")==3);
    automatic.details["trigger"] = 1;
    g.db.exec("DROP TRIGGER immutable_operations");
    sql::Statement(g.db,"UPDATE operations SET details=?,hash=? WHERE seq=4")
        .write(automatic.details.dump(),digest(automatic));
    const auto cause = audit(g.db,1,4);
    CHECK(!cause.at("ok").get<bool>() && cause.at("verified")==3);
    CHECK(cause.at("error").get<std::string>().find("Причина автозаказа")!=std::string::npos);
}

void snapshotGuard() {
    Fixture f;
    f.simulate(3);
    const auto intact = snapshot(f.db);
    f.db.exec("UPDATE stock SET price=price+1 WHERE sku='milk'");
    const auto damaged = snapshot(f.db);
    CHECK(!audit(f.db,1).at("ok").get<bool>());
    CHECK(audit(f.db,1,1).at("ok").get<bool>());
    rejects("DAMAGED_SAVE",[&]{ f.send(order("apple",1)); });
    CHECK(snapshot(f.db)==damaged);
    f.db.exec("UPDATE stock SET price=price-1 WHERE sku='milk'");
    CHECK(snapshot(f.db)==intact);
    f.send(order("apple",1));
    for (const char* q : {
        "UPDATE stock SET enabled=1-enabled WHERE sku='bread'",
        "UPDATE stock SET trend=CASE WHEN trend=100 THEN 101 ELSE 100 END WHERE sku='milk'",
        "UPDATE shops SET basket=json_set(basket,'$.items[0].price',999)",
        "UPDATE game SET seed=seed+1", "UPDATE game SET revision=revision+1"
    }) {
        sql::Tx trial(f.db, sql::Access::writer);
        f.db.exec(q);
        rejects("DAMAGED_SAVE",[&]{ loadForCommand(f.db); });
        CHECK(!audit(f.db,1).at("ok").get<bool>());
    }
    f.balanced();
}

void migrateAndReopen() {
    Fixture f;
    f.simulate(2);
    const auto prior = snapshot(f.db);
    f.db.exec("ALTER TABLE game DROP COLUMN checksum; PRAGMA user_version=1");
    initialize(f.db,41235);
    CHECK(snapshot(f.db)==prior);
    CHECK(validSnapshot(f.db,loadGame(f.db)));
    CHECK(verifySave(f.db).at("ok").get<bool>());
    f.send(order("apple",1));
    f.balanced();
    const auto committed = snapshot(f.db);
    f.db.exec("PRAGMA user_version=999");
    bool refused = false;
    try { initialize(f.db,42); } catch (const std::runtime_error&) { refused = true; }
    CHECK(refused && snapshot(f.db)==committed);
}

void nativeInspection() {
    Fixture f;
    f.network();
    f.simulate(3,2);
    auto active = snapshot(f.db);
    const auto report = verifySave(f.db);
    CHECK(report.at("ok").get<bool>() && report.at("shops").size()==2);
    CHECK(report.at("foreignKeyErrors")==0 && report.at("sqlDifferences")==0);
    CHECK(snapshot(f.db)==active);
    f.db.exec("UPDATE stock SET floor=1 WHERE store=2 AND sku='coffee'");
    const auto issues = verifySave(f.db);
    CHECK(!issues.at("ok").get<bool>() && issues.at("sqlDifferences")==1);
    CHECK(issues.at("examples").at(0).at("sku")=="coffee");
}

struct ScratchDatabase {
    std::string file = "shop-test-" + std::to_string(std::random_device{}()) + ".sqlite";
    ScratchDatabase() {
        if (std::filesystem::exists(file)) throw std::runtime_error("Scratch file collision");
    }
    ~ScratchDatabase() {
        std::error_code ignore;
        for (auto suffix : {"","-wal","-shm"}) std::filesystem::remove(file + suffix,ignore);
    }
};

void restart() {
    ScratchDatabase disk;
    Json original, response;
    const auto request = command(0, {{"type","simulate"},{"days",4},{"policy",policy(startGame(92).at(1))}});
    {
        sql::Database db(disk.file);
        initialize(db,92);
        response = applyCommand(db,"saved-key-1",request);
        original = snapshot(db);
    }
    sql::Database reopened(disk.file);
    initialize(reopened,999);
    CHECK(loadGame(reopened).seed == 92);
    CHECK(original == snapshot(reopened));
    CHECK(applyCommand(reopened,"saved-key-1",request) == response);
    CHECK(original == snapshot(reopened));
    CHECK(audit(reopened,1).at("ok").get<bool>());
}

void competingWriters() {
    ScratchDatabase disk;
    sql::Database main(disk.file);
    initialize(main,1);
    // Eight different attempts to sell the same basket at the same revision.
    std::barrier gate(8);
    std::array<std::string,8> results;
    std::vector<std::jthread> pool;
    pool.reserve(8);
    for (int i=0;i<8;i++) {
        pool.emplace_back([&,i]{
            gate.arrive_and_wait();
            try {
                sql::Database db(disk.file);
                applyCommand(db,"competing-"+std::to_string(i),command(0,sale()));
                results[i] = "OK";
            } catch (const Error& e) { results[i] = e.code; }
              catch (const std::exception& e) { results[i] = e.what(); }
        });
    }
    pool.clear();
    CHECK(std::count(results.begin(),results.end(),"OK") == 1);
    CHECK(std::count(results.begin(),results.end(),"STALE") == 7);
    CHECK(loadGame(main).at(1).accounts.cash == 5190);
    CHECK(audit(main,1).at("verified") == 2);
    // WAL readers hold a consistent old snapshot across a committed write.
    sql::Database reader(disk.file,sql::Access::reader);
    sql::Tx snapshotTx(reader);
    CHECK(loadGame(reader).revision == 1);
    applyCommand(main,"split-read",command(1,order("bread",1)));
    CHECK(loadGame(reader).revision == 1 && getReceipt(reader,1,2).after == 5190);
    snapshotTx.commit();
    CHECK(loadGame(reader).revision == 2);
}

void queueAndSession() {
    for (int seed=0;seed<32;seed++) {
        for (int slot=0;slot<46;slot++) {
            std::set<int> ids;
            for (int n=0;n<3;n++) ids.insert(guestAt(seed,1,4,slot+n));
            CHECK(ids.size()==3);
        }
    }
    Fixture f;
    f.simulate(2);
    f.send(sale(f.store().basket.id));
    const auto old = f.store();
    f.send({{"type","expand"}});
    CHECK(f.store().capacity == old.capacity && Json(f.store().basket) == Json(old.basket));
    f.simulate(1);
    CHECK(f.store().capacity == 36 && f.store().slot == 0);
    f.balanced();
}

void mixedPlay() {
    std::mt19937 random(17); // Reproduce failing sequences across test runs.
    for (int seed=0;seed<4;seed++) {
        Fixture f(seed);
        f.network();
        for (int n=0;n<250;n++) {
            const int id = 1 + random()%2, other = 3-id;
            const auto prior = f.store(id);
            const auto& r = prior.stock[random()%prior.stock.size()];
            const auto& p = product(r.sku);
            const int units = 1 + random()%25;
            const auto rev = f.revision;
            try {
                switch (random()%10) {
                    case 0: f.send(order(r.sku,units),id); break;
                    case 1: f.send({{"type","withdraw"},{"amount",units*60}},id); break;
                    case 2: f.send({{"type","transfer"},{"amount",units*50},{"to",other}},id); break;
                    case 3: f.send({{"type","move"},{"to",other},{"items",Json::array({line(r.sku,units)})}},id); break;
                    case 4: f.send({{"type","price"},{"sku",r.sku},{"price",p.buy+units*2LL}},id); break;
                    case 5: f.send({{"type","reset"}},id); break;
                    case 6: f.send({{"type","rule"},{"policy",policy(prior,0,units)}},id); break;
                    case 7: f.send({{"type","skip"},{"basket",prior.basket.id}},id); break;
                    default: f.send(sale(prior.basket.id),id); break;
                }
            } catch (const Error& e) {
                CHECK(e.code=="NO_STOCK" || e.code=="NO_CASH" || e.code=="NOT_EARNED" || e.code=="BUDGET");
                CHECK(f.revision==rev && f.store(id).head==prior.head);
            }
            const auto game = loadGame(f.db);
            Money cash = 0, expected = capital;
            for (const auto& s : game.stores) {
                CHECK(s.accounts.cash >= 0);
                cash += s.accounts.cash;
                expected += s.accounts.revenue-s.accounts.purchases-s.accounts.investments-s.accounts.withdrawn;
                for (const auto& stock : s.stock) CHECK(stock.qty>=0 && stock.trend>=60 && stock.trend<=160);
            }
            CHECK(cash==expected);
        }
        f.balanced();
        f.balanced(2);
    }
}

using Case = std::pair<const char*,void(*)()>;
} // namespace

int main() {
    const Case cases[]{
        {"opening, supply and sale",trade},
        {"all-or-nothing orders and stock",allOrNothing},
        {"invalid commands",boundary},
        {"retry, conflict and stale revision",retry},
        {"personal wallet and replay",ownerAndTimeMachine},
        {"rules and insufficient funds",rules},
        {"last ruble and competing rules in catalog order",lastCash},
        {"price lock, learning and reset",pricingAndLearning},
        {"visitor budget, explicit discount and price refusal",customerBudget},
        {"forecast equals committed run",forecast},
        {"one long simulation equals four consecutive batches",sameTimeline},
        {"period sums, CSV, cursor and search",periodsAndPaging},
        {"network and paired movements",network},
        {"a transfer funds the recipient's pending rule",remoteRestock},
        {"fault on the destination rolls back both stores",pairedRollback},
        {"injected failure rolls back the full receipt",rollbackOnStorageFailure},
        {"immutability and corruption detection",corruptionDetection},
        {"reject rehashed orders with wrong prices or triggers",commercialReplay},
        {"reject inconsistent saved state before writing",snapshotGuard},
        {"preserve a v1 save and reject unsupported schemas",migrateAndReopen},
        {"read-only verifier reconciles the network with SQL",nativeInspection},
        {"restart and persistent retry",restart},
        {"eight concurrent writers and WAL reader",competingWriters},
        {"queue and mid-shift expansion",queueAndSession},
        {"1000 deterministic mixed commands",mixedPlay}
    };
    int failed = 0;
    for (const auto& [name,fn] : cases) {
        try {
            fn();
            std::cout << "[OK] " << name << '\n';
        } catch (const std::exception& e) {
            std::cerr << "[FAIL] " << name << " - " << e.what() << '\n';
            ++failed;
        }
    }
    std::cout << std::size(cases)-failed << '/' << std::size(cases) << " passed\n";
    return failed ? 1 : 0;
}
