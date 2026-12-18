#include "queries.hpp"
#include "catalog.hpp"
#include "ledger.hpp"
#include "repository.hpp"
#include <map>
#include <numeric>

namespace shop {
namespace {
struct Mismatch { std::string reason; };
void check(bool ok, const std::string& reason) {
    if (!ok) throw Mismatch{reason};
}

// Replay deliberately does not call execute(). An accounting bug in the
// trading path should have to pass a second, independent set of equations.
struct Replay {
    Accounts balances;
    std::map<std::string,int> stock;
    Seq verified{};
    std::string head = std::string(64, '0');

    void consume(const Entry& e) {
        check(e.seq == verified + 1 && e.parent == head, "Разрыв цепочки");
        check(e.hash == digest(e), "Не совпала контрольная сумма");
        const auto total = std::accumulate(e.items.begin(), e.items.end(), Money{},
            [](Money sum, const Line& i) { return sum + i.price * i.qty; });
        int sign = 0;
        Money effect = 0;
        switch (e.kind) {
            case Kind::opening:
                check(e.seq == 1 && e.delta == (e.store == 1 ? capital : 0), "Стартовый взнос");
                sign = 1;
                effect = e.delta;
                break;
            case Kind::sale:
                sign = -1;
                effect = total;
                ++balances.checks;
                balances.revenue += total;
                break;
            case Kind::purchase:
            case Kind::automatic:
                sign = 1;
                effect = -total;
                balances.purchases += total;
                if (e.kind == Kind::automatic) ++balances.automated;
                break;
            case Kind::miss: ++balances.missed; break;
            case Kind::withdraw:
                check(e.owner > 0 && e.owner <= available(balances), "Снятие сверх результата");
                effect = -e.owner;
                balances.withdrawn += e.owner;
                break;
            case Kind::upgrade:
                effect = -upgrades.at(e.details.at("stage").get<int>() - 2).fee;
                balances.investments -= effect;
                break;
            case Kind::send:
            case Kind::receive:
                check(e.kind == Kind::send ? e.delta < 0 : e.delta > 0, "Знак перевода");
                effect = e.delta;
                break;
            case Kind::ship: sign = -1; break;
            case Kind::accept: sign = 1; break;
            case Kind::blocked:
            case Kind::price:
            case Kind::rule:
            case Kind::reset:
            case Kind::close: break;
        }
        if (e.details.contains("stage")) {
            for (const auto& p : products) if (p.stage <= e.details.at("stage").get<int>()) {
                stock.try_emplace(p.sku, 0);
            }
        }
        check(balances.cash == e.before && effect == e.delta && balances.cash + effect == e.after,
              "Движение кассы");
        check(e.kind == Kind::withdraw || e.owner == 0, "Деньги владельца");
        balances.cash += effect;
        for (const auto& i : e.items) {
            check(stock.contains(i.sku) && stock.at(i.sku) == i.before && i.delta == sign * i.qty &&
                  i.before + sign * i.qty == i.after, "Остаток " + i.sku);
            stock[i.sku] = i.after;
        }
        head = e.hash;
        ++verified;
    }
};

void checkPair(sql::Database& db, const Entry& e) {
    Kind kind{};
    switch (e.kind) {
        case Kind::send: kind = Kind::receive; break;
        case Kind::receive: kind = Kind::send; break;
        case Kind::ship: kind = Kind::accept; break;
        case Kind::accept: kind = Kind::ship; break;
        default: return;
    }
    const auto other = e.details.at("other").get<int>();
    const auto seq = e.details.at("otherSeq").get<Seq>();
    const auto b = getReceipt(db, other, seq);
    check(b.kind == kind && b.details.at("other") == e.store && b.details.at("otherSeq") == e.seq &&
        b.details.at("pair") == e.details.at("pair") && b.delta == -e.delta &&
        b.items.size() == e.items.size() && digest(b) == b.hash, "Парный перевод");
    for (std::size_t n = 0; n < b.items.size(); ++n) {
        check(b.items[n].sku == e.items[n].sku && b.items[n].delta == -e.items[n].delta,
              "Парная отгрузка");
    }
}
} // namespace

Json audit(sql::Database& db, int store, Seq at) {
    const auto game = loadGame(db);
    const auto& s = game.at(store);
    const auto end = at ? at : s.seq;
    require(end > 0 && end <= s.seq, "NOT_FOUND", "Этой операции нет.", 404);
    sql::Statement rows(db, "SELECT " + joinedColumns + R"( FROM operations o LEFT JOIN items i USING(store,seq)
        WHERE o.store=? AND o.seq<=? ORDER BY o.seq,i.position)");
    rows.bind(store,end);
    Replay replay;
    Json error = nullptr;
    auto fail = [&](const std::string& message) {
        error = "№" + std::to_string(std::min(replay.verified + 1, end)) + " · " + message;
    };
    try {
        forEachEntry(rows, [&](const Entry& e) {
            checkPair(db, e);
            replay.consume(e);
        });
        check(replay.verified == end, "Журнал оборван");
        if (end == s.seq) {
            check(replay.head == s.head, "Итоговая контрольная сумма");
            check(replay.balances == s.accounts, "Итоги кассы и журнала различаются");
            check(replay.stock.size() == s.stock.size(), "Ассортимент");
            for (const auto& row : s.stock) {
                check(replay.stock.contains(row.sku) && replay.stock.at(row.sku) == row.qty, "Склад " + row.sku);
            }
            check(validSnapshot(db,game), "Контрольная сумма сохранения. Проверьте все точки.");
        }
    } catch (const Mismatch& mismatch) {
        fail(mismatch.reason);
    } catch (const Error&) {
        fail("Пропущена парная запись");
    } catch (const Json::exception&) {
        fail("Повреждены данные операции");
    }
    return {{"ok",error.is_null()},{"error",error},{"seq",end},{"verified",replay.verified},
            {"head",replay.head},{"stock",replay.stock},{"balances",replay.balances}};
}
} // namespace shop
