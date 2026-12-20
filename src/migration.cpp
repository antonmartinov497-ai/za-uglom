#include "timeline.hpp"
#include "engine.hpp"
#include "playback.hpp"
#include <algorithm>

namespace shop {
namespace {
// v2 stored per-shop receipts and per-command results, but no global event
// order. Recover an order only when the old results identify it uniquely.
struct Ambiguous {};
void known(bool ok) {
    if (!ok) throw Ambiguous{};
}

// If two shops have identical cash, a zero-cost decision (price, rule,
// missed visit) can fit both. Confirm the originating shop with the same
// canonical request identity used for normal retries. The request here comes
// only from the actual receipt, the previous basket and the recorded run.
bool matchesRequest(const Game& game, const Entry& e, const Json& run, const std::string& fingerprint) {
    auto matches=[&](const Json& action) {
        const Json request{{"revision",game.revision},{"store",e.store},{"action",action}};
        return sha256(request.dump())==fingerprint;
    };
    const auto& s=game.at(e.store);
    using enum Kind;
    switch (e.kind) {
        case purchase: case ship: {
            auto items=Json::array();
            for (const auto& i : e.items) items.push_back({{"sku",i.sku},{"qty",i.qty}});
            if (e.kind==ship) return matches({{"type","move"},{"to",e.details.at("other")},{"items",items}});
            return matches({{"type","purchase"},{"items",items}});
        }
        case sale: case miss: {
            const auto type=e.kind==miss ? "skip" : e.details.contains("discount") ? "bargain" : "sell";
            if (matches({{"type",type},{"basket",s.basket.id}})) return true;
            return run.at("days")>0 && matches({{"type","simulate"},{"days",run.at("days")}});
        }
        case withdraw: return matches({{"type","withdraw"},{"amount",e.owner}});
        case price:
            return e.items.size()==1 && matches({{"type","price"},{"sku",e.items.front().sku},
                                                   {"price",e.items.front().price}});
        case rule: {
            // The UI sends stock in catalogue order. The ledger stores a set.
            auto ids=Json::array();
            for (const auto& r : s.stock)
                if (std::any_of(e.items.begin(),e.items.end(),[&](const Line& l){return l.sku==r.sku;}))
                    ids.push_back(r.sku);
            const Json policy{{"skus",ids},{"rule",e.details.at("rule")}};
            if (run.at("days")>0) return matches({{"type","simulate"},{"days",run.at("days")},{"policy",policy}});
            return matches({{"type","rule"},{"policy",policy}});
        }
        case reset: return matches({{"type","reset"}});
        case upgrade: return matches({{"type","expand"}});
        case send: return matches({{"type","transfer"},{"to",e.details.at("other")},{"amount",-e.delta}});
        default: return false;
    }
}

class OldReceipts {
    sql::Statement query;
    sql::Statement bounds;
public:
    explicit OldReceipts(sql::Database& db)
        : query(db,std::string("SELECT ")+joinedColumns+
            " FROM operations o LEFT JOIN items i USING(store,seq)"
            " WHERE o.store=? AND o.seq=? ORDER BY i.position"),
          bounds(db,"SELECT after FROM operations WHERE store=? AND seq=?") {}

    Entry at(int store, Seq seq) {
        Entry found;
        query.bind(store,seq);
        forEachEntry(query,[&](const Entry& entry){ found=entry; });
        known(found.seq==seq);
        return found;
    }

    int actorFor(const Game& current, const Game& last, const Json& run, const std::string& fingerprint) {
        const auto count = run.at("operations").get<Seq>();
        const auto ending = run.at("endingCash").get<Money>();
        int actor = 0;
        for (const auto& s : current.stores) {
            if (count<=0 || count>last.at(s.id).seq-s.seq ||
                ending-s.accounts.cash!=run.at("cash")) continue;
            bounds.bind(s.id,s.seq+count);
            if (!bounds.row() || bounds.integer(0)!=ending) continue;
            const auto first = at(s.id,s.seq+1);
            if (first.kind==Kind::accept || first.kind==Kind::receive ||
                first.kind==Kind::automatic || first.kind==Kind::blocked) continue;
            if (actor) {
                const auto earlier=at(actor,current.at(actor).seq+1);
                const bool a=matchesRequest(current,earlier,run,fingerprint);
                const bool b=matchesRequest(current,first,run,fingerprint);
                known(a!=b);
                return a ? actor : s.id;
            }
            actor=s.id;
        }
        known(actor!=0);
        return actor;
    }
};

void importDecision(sql::Database& db, OldReceipts& old, const Game& saved, Game& next,
                    const Json& response, const std::string& fingerprint) {
    known(response.at("revision")==next.revision+1);
    const auto& run=response.at("run");
    const int id=old.actorFor(next,saved,run,fingerprint);
    const auto& s=next.at(id);
    const auto end=s.seq+run.at("operations").get<Seq>();
    HistoryWriter writer(db,next.moment);
    while (s.seq<end) {
        const auto first=old.at(id,s.seq+1);
        const auto action=playback::decision(first,s);
        execute(next,id,action,[&](const Entry& e) {
            const auto actual=writer.append(e);
            const auto original=(e.store==id && e.seq==first.seq) ? first.hash : old.at(e.store,e.seq).hash;
            known(actual==original);
            return actual;
        });
        writer.finish(next);
        next.moment=writer.tip();
    }
    known(s.seq==end && s.accounts.cash==run.at("endingCash"));
    ++next.revision;
    if (next.revision==saved.revision) known(asJson(next)==asJson(saved));
}

void importDecisions(sql::Database& db, const Game& saved, Game& restored) {
    OldReceipts old(db);
    sql::Statement requests(db,"SELECT result,fingerprint FROM commands ORDER BY json_extract(result,'$.revision')");
    while (requests.row()) {
        auto next=restored;
        db.exec("SAVEPOINT old_command");
        try {
            importDecision(db,old,saved,next,Json::parse(requests.text(0)),requests.text(1));
        } catch (const Ambiguous&) {
            db.exec("ROLLBACK TO old_command; RELEASE old_command");
            return;
        }
        db.exec("RELEASE old_command");
        restored=std::move(next);
    }
}
} // namespace

void migrateHistory(sql::Database& db, Game& game) {
    Game first;
    {
        HistoryWriter writer(db,0);
        const auto opening=getReceipt(db,1,1);
        first=startGame(game.seed,[&](const Entry& entry){
            const auto hash=writer.append(entry);
            require(hash==opening.hash,"DAMAGED_SAVE","Стартовый чек не совпал с сохранением.");
            return hash;
        });
        writer.finish(first);
        first.moment=writer.tip();
    }
    importDecisions(db,game,first);
    game.moment=first.moment;
    if (asJson(first)!=asJson(game)) {
        // Preserve the verified prefix. Only the part with unknown global
        // ordering stays grouped, including all its original itemized receipts.
        HistoryWriter writer(db,first.moment);
        sql::Statement rows(db,std::string("SELECT ")+joinedColumns+
            " FROM operations o LEFT JOIN items i USING(store,seq)"
            " WHERE (o.store=1 AND o.seq>?) OR (o.store=2 AND o.seq>?)"
            " ORDER BY o.store,o.seq,i.position");
        rows.bind(first.at(1).seq,first.stores.size()==2 ? first.at(2).seq : 0);
        forEachEntry(rows,[&](const Entry& e) {
            require(writer.append(e)==e.hash,"DAMAGED_SAVE","Сбой при переносе записи.");
        });
        writer.finish(game,true);
        game.moment=writer.tip();
    }
    sql::Statement check(db,R"(SELECT
        (SELECT count(*) FROM operations)=(SELECT count(*) FROM events)
        AND (SELECT count(*) FROM items)=(SELECT count(*) FROM event_items))");
    require(check.row() && check.small(0),"DAMAGED_SAVE","Не совпало число записей. Старая база сохранена.");
}
} // namespace shop
