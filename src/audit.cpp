#include "queries.hpp"
#include "catalog.hpp"
#include "ledger.hpp"
#include "repository.hpp"
#include <algorithm>
#include <map>
#include <numeric>
#include <set>

namespace shop {
namespace {
struct Mismatch { std::string reason; };
void check(bool ok, const std::string& reason) {
    if (!ok) throw Mismatch{reason};
}

// Reconstruct commercial terms from the ledger, without running today's
// demand generator over a historical order. A quote survives price changes.
struct Terms {
    struct Shelf {
        Money price{}, quoted{};
        Rule rule{};
        int trend = 100, today = 0, previous = 0;
    };
    std::map<std::string,Shelf> shelves;
    int stage{}, day = 1, slot{}, capacity{}, learningDays{}, triggerSlot{};
    Seq trigger{};

    void assortment(const Entry& e, const Accounts& balances) {
        const auto next = e.details.at("stage").get<int>();
        if (e.kind == Kind::opening) {
            check(!stage && next == (e.store == 1 ? 1 : 3), "Начальный этап");
            capacity = visits.at(next-1);
        } else {
            check(e.store == 1 && stage >= 1 && stage < 3 && next == stage+1, "Этап развития");
            const auto& u = upgrades.at(stage-1);
            check(balances.checks >= u.checks && balances.cash >= u.fee+u.funding+u.reserve,
                  "Условия расширения");
        }
        stage = next;
        for (const auto& p : products) {
            if (p.stage <= stage) shelves.try_emplace(p.sku,Shelf{p.recommended,p.recommended});
        }
    }

    void visit(const Entry& e, Money total, Seq order) {
        const bool discounted = e.details.contains("discount");
        Money quoted = 0;
        const auto& info = e.details;
        check(info.at("order")==order && !e.items.empty() && e.items.size()<=3, "Номер или состав заказа");
        if (discounted) {
            check(e.kind==Kind::sale && info.at("original").size()==e.items.size(), "Исходная корзина");
        }
        for (std::size_t n=0; n<e.items.size(); ++n) {
            const auto& line = e.items[n];
            auto& shelf = shelves.at(line.sku);
            if (discounted) {
                const auto old = info.at("original").at(n).get<Quote>();
                check(old.price==shelf.quoted && old.sku==line.sku && old.qty==line.qty &&
                      line.price==std::min(shelf.quoted,product(line.sku).recommended), "Условия скидки");
            } else check(line.price==shelf.quoted, "Цена в заказе " + line.sku);
            quoted += shelf.quoted * line.qty;
            if (e.kind==Kind::sale) shelf.today += line.qty;
        }
        if (discounted) {
            check(quoted>total && quoted>info.at("budget").get<Money>() &&
                  info.at("discount")==quoted-total, "Сумма скидки");
        }
        if (e.kind==Kind::sale && info.contains("budget")) {
            check(total<=info.at("budget").get<Money>(), "Бюджет покупателя");
        }
        ++slot;
        for (auto& [_,shelf] : shelves) shelf.quoted = shelf.price;
    }

    void adaptation(const Entry& e) {
        const auto& changes = e.details.at("trends");
        const bool reset = e.kind==Kind::reset;
        std::set<std::string> seen;
        check(changes.size()==shelves.size(), "Состав отчёта о спросе");
        for (const auto& record : changes) {
            const auto sku = record.at("sku").get<std::string>();
            check(shelves.contains(sku) && seen.insert(sku).second, "Повтор в отчёте о спросе");
            auto& row = shelves.at(sku);
            const int trend = record.at("to").get<int>();
            check(record.at("sold")==row.today && record.at("from")==row.trend &&
                  trend>=60 && trend<=160 && (!reset || trend==100), "История спроса " + sku);
            row.trend = trend;
            row.previous = reset ? 0 : row.today;
            row.today = 0;
        }
        learningDays = reset ? 0 : learningDays+1;
        if (!reset) {
            ++day;
            slot = 0;
            capacity = visits.at(stage-1);
        }
    }

    void read(const Entry& e, Money total, const Accounts& balances) {
        using enum Kind;
        if (e.kind==opening || e.kind==upgrade) assortment(e,balances);
        const bool restock = e.kind==automatic || e.kind==blocked;
        check(capacity>0 && e.day==day && e.time==timeOf(restock?triggerSlot:slot,capacity),
              "День или время операции");
        if (restock) {
            check(trigger && e.details.at("trigger")==trigger && e.items.size()==1, "Причина автозаказа");
        } else {
            check((slot==capacity)==(e.kind==close), "Закрытие смены");
            trigger = (e.kind==rule || e.kind==sale || e.kind==receive || e.kind==ship) ? e.seq : 0;
            triggerSlot = slot;
        }
        for (const auto& line : e.items) {
            check(shelves.contains(line.sku), "Товар не открыт");
            const auto& p = product(line.sku);
            auto& row = shelves.at(line.sku);
            check((e.kind==price || e.kind==rule) ? line.qty==0 : line.qty>0, "Количество товара");
            if (e.kind==price) {
                check(e.details.at("oldPrice")==row.price && line.price>=p.buy && line.price<=p.recommended*3,
                      "История цен " + line.sku);
                row.price = line.price;
            } else if (e.kind==rule) {
                row.rule = e.details.at("rule").get<Rule>();
                check(line.price==row.price && row.rule.floor>=0 && row.rule.target>row.rule.floor &&
                      row.rule.target<=maxTarget, "Параметры правила");
            } else if (e.kind!=sale && e.kind!=miss) {
                check(line.price==p.buy, "Цена поставщика " + line.sku);
            }
            if (restock) {
                check(row.rule.enabled && e.details.at("rule").get<Rule>()==row.rule &&
                    line.before<=row.rule.floor && line.before+line.qty==row.rule.target &&
                    (total>e.before)==(e.kind==blocked), "Исполнение правила " + line.sku);
            }
        }
        if (e.kind==sale || e.kind==miss) visit(e,total,balances.checks+balances.missed+1);
        if (e.kind==reset || e.kind==close) adaptation(e);
    }

    void compare(const Store& s, int expectedStage) const {
        check(stage==expectedStage && day==s.day && slot==s.slot && capacity==s.capacity &&
              learningDays==s.learningDays, "Состояние смены");
        for (const auto& stock : s.stock) {
            const auto& r = shelves.at(stock.sku);
            check(r.price==stock.price && r.rule==stock.rule && r.trend==stock.trend &&
                  r.today==stock.today && r.previous==stock.previous, "Параметры товара " + stock.sku);
        }
        for (const auto& i : s.basket.items) check(i.price==shelves.at(i.sku).quoted,"Текущая цена заказа");
    }
};

// Replay deliberately does not call execute(). An accounting bug in the
// trading path should have to pass a second, independent set of equations.
struct Replay {
    Terms terms;
    Accounts balances;
    std::map<std::string,int> stock;
    Seq verified{};
    std::string head = std::string(64, '0');

    void consume(const Entry& e) {
        check(e.seq == verified + 1 && e.parent == head, "Разрыв цепочки");
        check(e.hash == digest(e), "Не совпала контрольная сумма");
        const auto total = std::accumulate(e.items.begin(), e.items.end(), Money{},
            [](Money sum, const Line& i) { return sum + i.price * i.qty; });
        terms.read(e,total,balances);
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
                check(e.owner>0 && e.owner<=balances.cash &&
                      e.owner+balances.withdrawn<=balances.revenue-balances.purchases-balances.investments,
                      "Снятие сверх результата");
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
        if (e.kind == Kind::opening || e.kind == Kind::upgrade) {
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
    check(other != e.store && b.kind == kind && b.details.at("other") == e.store && b.details.at("otherSeq") == e.seq &&
        b.details.at("pair") == e.details.at("pair") && b.delta == -e.delta &&
        b.items.size() == e.items.size() && digest(b) == b.hash, "Парный перевод");
    for (std::size_t n = 0; n < b.items.size(); ++n) {
        check(b.items[n].sku == e.items[n].sku && b.items[n].delta == -e.items[n].delta &&
              b.items[n].price == e.items[n].price,
              "Парная отгрузка");
    }
}
} // namespace

Json audit(sql::Database& db, int store, Seq at) {
    const auto game = loadGame(db);
    const auto& s = game.at(store);
    const auto end = at ? at : s.seq;
    require(end > 0 && end <= s.seq, "NOT_FOUND", "Этой операции нет.", 404);
    sql::Statement rows(db, std::string("SELECT ") + joinedColumns + R"( FROM operations o LEFT JOIN items i USING(store,seq)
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
            replay.terms.compare(s,game.stage);
            check(validSnapshot(db,game), "Контрольная сумма сохранения. Проверьте все точки.");
        }
    } catch (const Mismatch& mismatch) {
        fail(mismatch.reason);
    } catch (const Error&) {
        fail("Пропущена парная запись");
    } catch (const Json::exception&) {
        fail("Повреждены данные операции");
    } catch (const std::out_of_range&) {
        fail("Повреждены параметры товара или этапа");
    }
    return {{"ok",error.is_null()},{"error",error},{"seq",end},{"verified",replay.verified},
            {"head",replay.head},{"stock",replay.stock},{"balances",replay.balances}};
}
} // namespace shop
