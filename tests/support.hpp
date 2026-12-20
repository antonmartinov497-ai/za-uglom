#pragma once
#include "catalog.hpp"
#include "demand.hpp"
#include "engine.hpp"
#include "ledger.hpp"
#include "queries.hpp"
#include "repository.hpp"
#include "validation.hpp"
#include "timeline.hpp"
#include <algorithm>
#include <array>
#include <barrier>
#include <filesystem>
#include <iostream>
#include <random>
#include <set>
#include <thread>

// No testing framework or network access required. Checks stay on in Release.
namespace checks {
using namespace shop;

#define CHECK(expression) do { if (!(expression)) throw std::runtime_error( \
    std::string(#expression) + " at line " + std::to_string(__LINE__)); } while (false)

template<class F> void rejects(const std::string& code, F fn) {
    try { fn(); }
    catch (const Error& e) { CHECK(e.code == code); return; }
    throw std::runtime_error("Expected rejection: " + code);
}

inline Json command(Seq revision, const Json& action, int store = 1) {
    return {{"revision",revision},{"store",store},{"action",action}};
}
inline Json sale(std::string id = "1-1-0") { return {{"type","sell"},{"basket",id}}; }
inline Json line(const std::string& sku, int qty) { return {{"sku",sku},{"qty",qty}}; }
inline Json order(const std::string& sku, int qty) {
    return {{"type","purchase"},{"items",Json::array({line(sku,qty)})}};
}
inline Json policy(const Store& s, int floor = 3, int target = 12) {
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

inline void legacyLayout(Fixture& f) {
    // Recreate the ledger layout that predates both the checksum and moments.
    f.db.exec(R"(
        DROP INDEX command_revision;
        DROP TRIGGER immutable_commands;
        DROP TRIGGER keep_commands;
        DROP TRIGGER matching_revision;
        DROP VIEW operations;
        DROP VIEW items;
        CREATE TABLE operations AS SELECT store,seq,day,time,kind,before,delta,after,owner,details,search,parent,hash FROM events;
        CREATE TABLE items AS SELECT store,seq,position,sku,qty,price,before,delta,after FROM event_items;
        DROP TABLE timelines;
        DROP TABLE active_path;
        DROP TABLE event_items;
        DROP TABLE events;
        DROP TABLE moments;
        ALTER TABLE game DROP COLUMN checksum;
        PRAGMA user_version=1
    )");
}

using Case = std::pair<const char*,void(*)()>;
inline int runCases(std::initializer_list<Case> cases) {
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
} // namespace checks
