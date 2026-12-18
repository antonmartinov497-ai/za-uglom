#include "repository.hpp"
#include "engine.hpp"
#include "ledger.hpp"
#include "schema.hpp"
#include "validation.hpp"

namespace shop {
namespace {
using sql::Statement;

// Do not hash the API representation: it also contains UI labels and
// calculated fields. This envelope changes only with a schema migration.
std::string checksum(const Game& game) {
    Json stores = Json::array();
    for (const auto& s : game.stores) {
        stores.push_back(Json::array({s.id,s.day,s.slot,s.capacity,s.learningDays,s.accounts,
                                      s.basket,s.stock,s.seq,s.head}));
    }
    return sha256(Json::array({game.revision,game.stage,game.seed,stores}).dump());
}

void persist(sql::Database& db, const Game& game) {
    Statement(db, R"(INSERT INTO game (id,revision,stage,seed,checksum) VALUES (1,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,stage=excluded.stage,
          checksum=excluded.checksum)").write(game.revision, game.stage, game.seed, checksum(game));
    Statement saveShop(db, R"(INSERT INTO shops VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET day=excluded.day,slot=excluded.slot,
          capacity=excluded.capacity,learning_days=excluded.learning_days,basket=excluded.basket,
          cash=excluded.cash,revenue=excluded.revenue,purchases=excluded.purchases,
          investments=excluded.investments,withdrawn=excluded.withdrawn,checks=excluded.checks,
          missed=excluded.missed,automated=excluded.automated,seq=excluded.seq,head=excluded.head)");
    Statement saveStock(db, R"(INSERT INTO stock VALUES (?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(store,sku) DO UPDATE SET qty=excluded.qty,price=excluded.price,
          enabled=excluded.enabled,floor=excluded.floor,target=excluded.target,
          trend=excluded.trend,today=excluded.today,previous=excluded.previous)");
    for (const auto& s : game.stores) {
        const auto& b = s.accounts;
        saveShop.write(s.id,s.day,s.slot,s.capacity,s.learningDays,Json(s.basket).dump(),b.cash,
            b.revenue,b.purchases,b.investments,b.withdrawn,b.checks,b.missed,b.automated,s.seq,s.head);
        int position = 0;
        for (const auto& r : s.stock) {
            saveStock.write(s.id,r.sku,position++,r.qty,r.price,r.rule.enabled,r.rule.floor,r.rule.target,
                r.trend,r.today,r.previous);
        }
    }
}
} // namespace

void initialize(sql::Database& db, std::uint32_t seed) {
    sql::Tx tx(db, sql::Access::writer);
    int version = 0;
    {
        Statement info(db, "PRAGMA user_version");
        if (!info.row()) throw std::runtime_error("Missing database version");
        version = info.small(0);
    }
    if (version == 0) {
        db.exec(schema);
        db.exec(snapshotMigration);
        Appender ledger(db);
        auto game = startGame(seed, [&](const Entry& entry) { return ledger.append(entry); });
        persist(db, game);
    } else if (version == 1) {
        db.exec(snapshotMigration);
        Statement(db,"UPDATE game SET checksum=? WHERE id=1").write(checksum(loadGame(db)));
    } else if (version != 2) {
        throw std::runtime_error("Unknown database version. Existing file was not changed.");
    }
    tx.commit();
}

Game loadGame(sql::Database& db) {
    Game game;
    Statement state(db, "SELECT revision,stage,seed FROM game WHERE id=1");
    if (!state.row()) throw std::runtime_error("Missing game");
    game.revision = state.integer(0);
    game.stage = state.small(1);
    game.seed = static_cast<std::uint32_t>(state.integer(2));

    Statement shops(db, R"(SELECT id,day,slot,capacity,learning_days,basket,cash,revenue,purchases,
        investments,withdrawn,checks,missed,automated,seq,head FROM shops ORDER BY id)");
    while (shops.row()) {
        auto& s = game.stores.emplace_back();
        s.id = shops.small(0);
        s.day = shops.small(1);
        s.slot = shops.small(2);
        s.capacity = shops.small(3);
        s.learningDays = shops.small(4);
        s.basket = Json::parse(shops.text(5)).get<Basket>();
        s.accounts = {shops.integer(6),shops.integer(7),shops.integer(8),shops.integer(9),
                      shops.integer(10),shops.integer(11),shops.integer(12),shops.integer(13)};
        s.seq = shops.integer(14);
        s.head = shops.text(15);
    }
    Statement stock(db, R"(SELECT store,sku,qty,price,enabled,floor,target,trend,today,previous
        FROM stock ORDER BY store,position)");
    while (stock.row()) {
        auto& s = game.at(stock.small(0));
        s.stock.push_back({stock.text(1),stock.small(2),stock.integer(3),
            {stock.small(4) != 0,stock.small(5),stock.small(6)},stock.small(7),stock.small(8),stock.small(9)});
    }
    return game;
}

bool validSnapshot(sql::Database& db, const Game& game) {
    Statement state(db,"SELECT checksum FROM game WHERE id=1");
    if (!state.row() || state.text(0) != checksum(game)) return false;
    Statement tail(db,"SELECT seq,hash FROM operations WHERE store=? ORDER BY seq DESC LIMIT 1");
    for (const auto& s : game.stores) {
        tail.bind(s.id);
        if (!tail.row() || tail.integer(0)!=s.seq || tail.text(1)!=s.head) return false;
    }
    return true;
}

Game loadForCommand(sql::Database& db) {
    auto game = loadGame(db);
    require(validSnapshot(db, game), "DAMAGED_SAVE",
            "Контрольная сумма сохранения не совпала. Изменения заблокированы. Откройте сверку в журнале.");
    return game;
}

Json applyCommand(sql::Database& db, const std::string& idempotencyKey, const Json& payload) {
    validateKey(idempotencyKey);
    const auto command = parseCommand(payload);
    const auto fingerprint = sha256(payload.dump());
    sql::Tx tx(db, sql::Access::writer);
    // A retry after a lost response has a stale revision by definition.
    // Always check the stored response first, under the same write lock.
    Statement prior(db, "SELECT fingerprint,result FROM commands WHERE key=?");
    prior.bind(idempotencyKey);
    if (prior.row()) {
        require(prior.text(0) == fingerprint, "KEY_REUSED", "Ключ уже относится к другой команде.");
        const auto result = Json::parse(prior.text(1));
        tx.commit();
        return result;
    }
    auto game = loadForCommand(db);
    require(game.revision == command.revision, "STALE", "Данные уже изменились. Проверьте обновлённую кассу.");
    Appender ledger(db);
    auto run = execute(game, command.store, command.action,
        [&](const Entry& entry) { return ledger.append(entry); });
    ++game.revision;
    persist(db, game);
    Json result = {{"revision",game.revision},{"run",asJson(run)}};
    Statement(db, "INSERT INTO commands VALUES (?,?,?)").write(idempotencyKey, fingerprint, result.dump());
    tx.commit();
    return result;
}
} // namespace shop
