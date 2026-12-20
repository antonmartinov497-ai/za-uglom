#include "support.hpp"

namespace {
using namespace checks;

Json playable(Json state) {
    for (auto k : {"timeline","timelineCount","moment","revision"}) state.erase(k);
    return state;
}
struct Match : Fixture {
    using Fixture::Fixture;
    Json state() { return snapshot(db); }
    Json inspect(Seq seq, int id=1) { return inspectMoment(db,loadGame(db),id,seq); }
    void travel(Json request) {
        const auto old=loadGame(db);
        request["revision"]=revision;
        const auto key="travel-key-"+std::to_string(revision);
        const auto reply=applyTravel(db,key,request);
        ++revision;
        CHECK(reply.at("revision")==revision && reply.at("previous")==old.timeline);
        CHECK(loadGame(db).timeline==reply.at("timeline"));
        CHECK(applyTravel(db,key,request)==reply);
        CHECK(loadGame(db).revision==revision);
    }
    void go(Seq seq,int id=1) { travel({{"store",id},{"seq",seq}}); }
    void resume(Seq timeline) { travel({{"timeline",timeline}}); }
};

// Compare every receipt in a batch with a separate game that plays the same
// customers one at a time. This crosses multiple checkpoints, day boundaries,
// distinct combinations of automatic orders and missing stock.
void everyVisit() {
    for (bool autoBuy : {true,false}) {
        Match batch,manual;
        if (autoBuy) {
            manual.send({{"type","rule"},{"policy",policy(manual.store())}});
            batch.simulate(4);
            CHECK(batch.inspect(2).at("shops")==manual.state().at("shops"));
        } else {
            batch.send({{"type","simulate"},{"days",4}});
        }
        const auto final=batch.state();
        const auto game=loadGame(batch.db);
        Seq mid=0;
        for (int i=0;i<96;++i) {
            const auto prior=manual.store();
            if (prior.slot==0) {
                const auto hit=inspectMoment(batch.db,game,1,0,prior.day);
                if (prior.day>1 || !autoBuy) CHECK(hit.at("shops")==manual.state().at("shops"));
                else CHECK(hit.at("seq")==1);
            }
            const auto& items=prior.basket.items;
            const auto shortfall=std::any_of(items.begin(),items.end(),[&](const Quote& item){
                return item.qty>prior.item(item.sku).qty;
            });
            const auto decline=shortfall || !customerOffer(4711,prior).discounted.empty();
            manual.send({{"type",decline?"skip":"sell"},{"basket",prior.basket.id}});
            const auto next=manual.state();
            const auto last=manual.store().seq;
            for (Seq seq=prior.seq+1;seq<=last;++seq) {
                const auto hit=inspectMoment(batch.db,game,1,seq);
                CHECK(hit.at("first")==prior.seq+1 && hit.at("last")==last);
                CHECK(hit.at("shops")==next.at("shops"));
                CHECK(hit.at("current")==(i==95));
            }
            if (i==32) mid=last;
        }
        CHECK(playable(final)==playable(manual.state()));
        CHECK(autoBuy ? manual.store().accounts.automated>0 : manual.store().accounts.missed>0);
        batch.go(mid);
        CHECK(batch.store().day==2 && batch.store().slot==9);
        batch.send({{"type","simulate"},{"days",3}});
        CHECK(playable(batch.state())==playable(final));
        CHECK(verifySave(batch.db).at("ok").get<bool>());
    }
}

void allConsequences() {
    Match f;
    f.send({{"type","purchase"},{"items",Json::array({
        line("bread",5),line("milk",5),line("cheese",10),line("apple",232)
    })}});
    const auto empty=f.state();
    const Json settings{{"skus",{"cheese","milk"}},{"rule",Rule{true,17,18}}};
    f.send({{"type","rule"},{"policy",settings}});
    const auto blocked=f.state();
    f.send(sale());
    const auto trade=f.state();
    CHECK(f.store().seq==8 && f.store().accounts.cash==82);
    for (int i=3;i<=8;++i) {
        const auto step=f.inspect(i);
        CHECK(step.at("first")==(i<6?3:6) && step.at("last")==(i<6?5:8));
        CHECK(step.at("shops")==((i<6?blocked:trade).at("shops")));
    }
    rejects("PRESENT",[&]{f.go(6);});
    f.go(4);
    CHECK(playable(f.state())==playable(blocked));
    rejects("NO_CASH",[&]{f.send(order("apple",1));});
    f.send(sale());
    CHECK(playable(f.state())==playable(trade));
    f.go(2);
    CHECK(playable(f.state())==playable(empty));
    CHECK(!f.store().item("milk").rule.enabled);
    f.balanced();
}

void budgetAndDemand() {
    Match f;
    for (const auto& p : products) if (p.stage==1)
        f.send({{"type","price"},{"sku",p.sku},{"price",p.recommended*3}});
    f.send(sale());
    const auto s=f.store();
    const auto asking=f.state();
    CHECK(!asking["shops"][0]["discounted"].empty());
    const Json deal{{"type","bargain"},{"basket",s.basket.id}};
    f.send(deal);
    const auto agreed=f.state();
    CHECK(f.inspect(s.seq+1).at("decision")=="bargain");
    f.simulate(3);
    const auto after=f.state();
    const auto end=f.store().seq;
    f.send({{"type","reset"}});
    CHECK(!f.store().learningDays);
    f.go(end);
    CHECK(playable(f.state())==playable(after) && f.store().learningDays==3);
    f.go(s.seq);
    CHECK(playable(f.state())==playable(asking));
    f.send(deal);
    CHECK(playable(f.state())==playable(agreed));
    f.simulate(3);
    CHECK(playable(f.state())==playable(after));
    CHECK(verifySave(f.db).at("ok").get<bool>());
}

void nestedPaths() {
    Match f;
    f.network();
    const auto a=f.state();
    const auto stamp=f.store(2).seq;
    f.send({{"type","transfer"},{"amount",500},{"to",1}},2);
    const auto b=f.state();
    CHECK(f.inspect(stamp+1,2).at("shops")==b.at("shops"));
    f.send({{"type","move"},{"to",1},{"items",Json::array({line("cake",2)})}},2);
    const auto c=f.state();
    f.go(stamp,2);
    CHECK(playable(f.state())==playable(a));
    f.send({{"type","withdraw"},{"amount",250}});
    const auto paid=f.state();
    f.go(1);
    CHECK(f.state()["shops"].size()==1 && f.store().accounts.withdrawn==0);
    f.send(order("apple",2));
    const auto kiosk=f.state();
    f.resume(1);
    CHECK(playable(f.state())==playable(c));
    f.simulate(2,2);
    const auto extended=f.state();
    f.resume(3);
    CHECK(playable(f.state())==playable(kiosk));
    f.resume(2);
    CHECK(playable(f.state())==playable(paid));
    f.resume(1);
    CHECK(playable(f.state())==playable(extended));
    CHECK(f.state()["timelineCount"]==3);
    CHECK(verifySave(f.db).at("ok").get<bool>());
    f.balanced(1);
    f.balanced(2);
}

void branchModel() {
    // Independent model: keep the complete state observed after each action
    // and copy vectors of references on fork. No receipt replay in the oracle.
    struct Seen { int store; Seq seq; Json state; };
    Match f;
    f.network();
    std::mt19937 rand(1093);
    std::vector<Seen> samples;
    std::vector<std::vector<std::size_t>> paths(1);
    std::size_t active=0;
    auto record=[&](int store) {
        paths[active].push_back(samples.size());
        samples.push_back({store,f.store(store).seq,playable(f.state())});
    };
    record(1);
    for (int round=0;round<36;++round) {
        for (int step=0;step<4;++step) {
            const int id=1+rand()%2;
            const auto s=f.store(id);
            switch (rand()%6) {
                case 0: f.send({{"type","price"},{"sku","bread"},{"price",40+rand()%80}},id); break;
                case 1: f.send({{"type","reset"}},id); break;
                case 2: f.send({{"type","skip"},{"basket",s.basket.id}},id); break;
                case 3: f.send({{"type","transfer"},{"amount",1},{"to",2}},1); record(1); continue;
                case 4: f.send(order("milk",1),1); record(1); continue;
                default: f.simulate(1,id);
            }
            record(id);
        }
        if (round%3==2) {
            active=(active+1+rand()%(paths.size()-1))%paths.size();
            f.resume(active+1);
        } else {
            auto path=paths[active];
            path.resize(1+rand()%(path.size()-1));
            const auto& prior=samples[path.back()];
            f.go(prior.seq,prior.store);
            active=paths.size();
            paths.push_back(std::move(path));
        }
        CHECK(playable(f.state())==samples[paths[active].back()].state);
    }
    for (std::size_t n=0;n<paths.size();++n) {
        if (n!=active) f.resume(n+1);
        active=n;
        CHECK(playable(f.state())==samples[paths[n].back()].state);
    }
    const auto proof=verifySave(f.db);
    CHECK(proof.at("ok").get<bool>() && proof.at("history").at("timelines")==25);
}

void rollbackDuringTravel() {
    Match f;
    f.network();
    for (const auto* target : {"stock","commands"}) {
        const auto before=f.state();
        const auto paths=listTimelines(f.db,loadGame(f.db));
        // Database-local fixture only. Abort late, after active_path was changed.
        const auto trigger=std::string("CREATE TEMP TRIGGER fail_switch BEFORE INSERT ON ")+target+
            " BEGIN SELECT RAISE(ABORT,'test transaction rollback'); END";
        f.db.exec(trigger.c_str());
        bool rejected=false;
        try { f.go(1); } catch (const sql::Failure&) { rejected=true; }
        CHECK(rejected && f.state()==before && listTimelines(f.db,loadGame(f.db))==paths);
        f.db.exec("DROP TRIGGER fail_switch");
        CHECK(verifySave(f.db).at("ok").get<bool>());
        f.go(1); // same key must be usable after rollback
        CHECK(f.store().seq==1);
        f.resume(1);
        CHECK(playable(f.state())==playable(before));
    }
}

void damagedHistory() {
    Match f;
    f.send(sale());
    f.send(order("apple",1));
    f.go(1);
    f.send(order("milk",2));
    const auto held=f.state();
    f.db.exec("DROP TRIGGER immutable_items; UPDATE event_items SET price=price+1 WHERE moment=2 AND sku='milk'");
    f.balanced(); // active receipts are still individually valid
    const auto check=verifySave(f.db);
    CHECK(!check.at("ok").get<bool>() && check.at("history").at("failedMoment")==2);
    rejects("DAMAGED_SAVE",[&]{ f.resume(1); });
    CHECK(held==f.state());

    Match g;
    g.send(order("milk",1));
    g.send(order("bread",1));
    g.db.exec("DROP TRIGGER immutable_moments; UPDATE moments SET image=json_set(image,'$[1]',2) WHERE id=2");
    const auto left=g.state();
    rejects("DAMAGED_SAVE",[&]{ g.inspect(2); });
    rejects("DAMAGED_SAVE",[&]{ g.go(2); });
    CHECK(left==g.state());
    CHECK(verifySave(g.db).at("historyIssues")==1);

    Match h;
    h.send(sale());
    h.send(order("apple",1));
    h.db.exec("DELETE FROM active_path WHERE id=2");
    rejects("DAMAGED_SAVE",[&]{ h.go(1); });
    CHECK(!verifySave(h.db).at("ok").get<bool>());
}

void makeEqual(Match& f) {
    f.network();
    if ((f.store().accounts.cash-f.store(2).accounts.cash)%2) f.send(order("apple",1));
    const auto half=(f.store().accounts.cash-f.store(2).accounts.cash)/2;
    f.send({{"type","transfer"},{"to",2},{"amount",half}});
    CHECK(f.store().accounts.cash==f.store(2).accounts.cash);
}

void migrateEqualShops() {
    Match f;
    makeEqual(f);
    // Both commands have exactly the same run summary and even the same SKU.
    const Json update{{"type","price"},{"sku","bread"},{"price",64}};
    const auto one=f.send(update,2);
    const auto second=f.store(2).seq;
    const auto atSecond=f.state();
    CHECK(f.send(update,1)==one);
    const auto final=f.state();
    legacyLayout(f);
    initialize(f.db,888);
    CHECK(f.state()==final);
    CHECK(f.inspect(second,2).at("shops")==atSecond.at("shops"));
    f.go(second,2);
    CHECK(playable(f.state())==playable(atSecond));
    CHECK(verifySave(f.db).at("ok").get<bool>());
}

void groupedLegacySuffix() {
    Match f;
    makeEqual(f);
    const auto earlier=f.state();
    const auto position=f.store().seq;
    // Both shops change the same set. A custom client used a different SKU
    // order from the UI, which the legacy receipts did not retain.
    const Json settings{{"skus",{"milk","bread","apple"}},{"rule",Rule{false,3,12}}};
    f.send({{"type","rule"},{"policy",settings}},2);
    f.send({{"type","rule"},{"policy",settings}});
    f.send(order("bread",1));
    const auto last=f.state();
    legacyLayout(f);
    initialize(f.db,888);
    CHECK(playable(f.state())==playable(last));
    const auto group=f.inspect(position+1);
    CHECK(group.at("decision")=="archive" && group.at("first")==position+1 && group.at("last")==position+2);
    CHECK(group.at("shops")==last.at("shops"));
    f.go(position);
    CHECK(playable(f.state())==playable(earlier));
    f.send(order("cheese",1));
    f.resume(1);
    CHECK(playable(f.state())==playable(last));
    CHECK(verifySave(f.db).at("ok").get<bool>());
}

void refuseIncompleteUpgrade() {
    Match f;
    f.send(sale());
    f.send(order("bread",1));
    legacyLayout(f);
    f.db.exec("DELETE FROM commands WHERE key='test-key-1'");
    rejects("DAMAGED_SAVE",[&]{ initialize(f.db,888); });
    sql::Statement prior(f.db,R"(SELECT (SELECT user_version FROM pragma_user_version),
        (SELECT count(*) FROM operations),(SELECT count(*) FROM commands),
        (SELECT count(*) FROM sqlite_schema WHERE name='moments'))");
    CHECK(prior.row() && prior.small(0)==1 && prior.small(1)==3 && prior.small(2)==1 && !prior.small(3));
}

void saleVersusTravel() {
    ScratchDatabase disk;
    sql::Database db(disk.file);
    initialize(db,4711);
    applyCommand(db,"initial-order",command(0,order("apple",1)));
    sql::Database reader(disk.file,sql::Access::reader);
    sql::Tx tx(reader);
    const auto observed=snapshot(reader);
    std::barrier gate(8);
    std::array<std::string,8> results;
    std::vector<std::jthread> pool;
    for (int i=0;i<8;i++) {
        pool.emplace_back([&,i]{
            gate.arrive_and_wait();
            try {
                sql::Database writer(disk.file);
                const auto key="race-case-"+std::to_string(i);
                if (i%2) applyCommand(writer,key,command(1,sale()));
                else applyTravel(writer,key,{{"revision",1},{"store",1},{"seq",1}});
                results[i]="OK";
            } catch (const Error& e) { results[i]=e.code; }
              catch (const std::exception& e) { results[i]=e.what(); }
        });
    }
    pool.clear();
    CHECK(std::count(results.begin(),results.end(),"OK")==1);
    CHECK(std::count(results.begin(),results.end(),"STALE")==7);
    CHECK(snapshot(reader)==observed);
    tx.commit();
    const auto game=loadGame(reader);
    CHECK(game.revision==2);
    CHECK(game.timeline==1 ? game.at(1).accounts.cash==5175 && game.at(1).seq==3 :
                              game.at(1).accounts.cash==5000 && game.at(1).seq==1);
    CHECK(verifySave(db).at("ok").get<bool>());
}
} // namespace

int main() {
    return checks::runCases({
        {"every safe group in two four-day batches, including shortages",everyVisit},
        {"rule, refused orders and sale roll back together",allConsequences},
        {"discounts, locked prices and learned demand",budgetAndDemand},
        {"independent nested paths and both sides of transfers",nestedPaths},
        {"reference model with 25 interleaved timelines and 144 commands",branchModel},
        {"storage failures during time travel are atomic and retryable",rollbackDuringTravel},
        {"damaged inactive receipt, checkpoint and missing ancestry",damagedHistory},
        {"legacy orders with identical cash and identical summaries",migrateEqualShops},
        {"unknown legacy order preserves its verified prefix",groupedLegacySuffix},
        {"reject an incomplete command log before modifying the old schema",refuseIncompleteUpgrade},
        {"sale versus rewind with eight writers and a WAL reader",saleVersusTravel}
    });
}
