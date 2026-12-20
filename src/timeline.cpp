#include "timeline.hpp"
#include "playback.hpp"
#include "queries.hpp"

namespace shop {
using namespace playback;
namespace {
using sql::Statement;

Seq momentFor(sql::Database& db, int store, Seq seq) {
    Statement query(db,"SELECT moment FROM operations WHERE store=? AND seq=?");
    query.bind(store,seq);
    require(query.row(),"NOT_FOUND","Такой записи нет в этой партии.",404);
    const auto id = query.integer(0);
    intact(!query.row());
    return id;
}

void checkout(sql::Database& db, Seq tip) {
    // Only IDs on the new ancestry are visible. Events are never rewritten.
    db.exec("DELETE FROM active_path");
    Statement(db,R"(WITH RECURSIVE line(id) AS (
        VALUES(?) UNION ALL SELECT m.previous FROM moments m JOIN line ON m.id=line.id
        WHERE m.previous IS NOT NULL AND m.previous < m.id)
        INSERT INTO active_path SELECT id FROM line)").write(tip);
    Statement count(db,"SELECT depth=(SELECT count(*) FROM active_path) FROM moments WHERE id=?");
    count.bind(tip);
    intact(count.row() && count.small(0));
}
} // namespace

HistoryWriter::HistoryWriter(sql::Database& db, Seq tip)
    : ledger(db),
      addMoment(db,"INSERT INTO moments VALUES (?,nullif(?,0),?,?,?,?,?,?,?)"),
      addLive(db,"INSERT INTO active_path VALUES (?)"), previous(tip) {
    Statement start(db,R"(SELECT coalesce(max(id),0)+1,
        (SELECT depth FROM moments WHERE id=?) FROM moments)");
    start.bind(tip);
    intact(start.row() && (!tip || !start.isNull(1)));
    next = start.integer(0);
    depth = start.integer(1);
}

std::string HistoryWriter::append(const Entry& entry) {
    if (!actor) {
        actor = entry.store;
        decision = stepKind(entry);
    }
    return ledger.append(entry,next);
}

void HistoryWriter::finish(const Game& game, bool legacyGroup) {
    intact(actor>0);
    if (legacyGroup) decision = "archive";
    Moment m{next,previous,++depth,actor,decision,game.stores.front().seq,
             game.stores.size()==2?game.stores.back().seq:0,{},{}};
    if (!visitDecision(decision) || depth%32==0) m.image = encode(game);
    addMoment.write(m.id,m.previous,m.depth,m.actor,m.decision,m.first,m.second,m.image,seal(m,game));
    addLive.write(next);
    previous = next++;
    actor = 0;
}

void startTimeline(sql::Database& db, const Game& game) {
    Statement(db,"INSERT INTO timelines VALUES (1,NULL,1,?,?,1)").write(game.moment,summary(game).dump());
}

void saveTimeline(sql::Database& db, const Game& game) {
    Statement(db,"UPDATE timelines SET tip=?,summary=? WHERE id=? AND active=1")
        .write(game.moment,summary(game).dump(),game.timeline);
    intact(sqlite3_changes(db.get())==1);
}

bool validTimeline(sql::Database& db, const Game& game) {
    Statement q(db,R"(SELECT m.*,t.summary FROM moments m JOIN timelines t ON t.tip=m.id
        WHERE t.id=? AND t.active=1 AND m.id=? AND m.id=(SELECT max(id) FROM active_path))");
    q.bind(game.timeline,game.moment);
    if (!q.row() || game.stores.empty() || q.text(9)!=summary(game).dump()) return false;
    const auto m = readMoment(q);
    return m.first==game.stores.front().seq && m.second==(game.stores.size()==2?game.stores.back().seq:0)
        && m.seal==seal(m,game);
}

Json listTimelines(sql::Database& db, const Game& current) {
    Statement rows(db,R"(SELECT id,parent,origin,tip,summary FROM timelines
        ORDER BY active DESC,id DESC)");
    auto list = Json::array();
    while (rows.row()) {
        auto entry = Json::parse(rows.text(4));
        entry.update({{"id",rows.integer(0)},{"parent",rows.integer(1)},
                      {"origin",rows.integer(2)},{"tip",rows.integer(3)}});
        list.push_back(std::move(entry));
    }
    return {{"timeline",current.timeline},{"revision",current.revision},{"timelines",list}};
}

Json inspectMoment(sql::Database& db, const Game& current, int store, Seq seq, int day) {
    const auto& s = current.at(store);
    if (day>0) {
        require(seq==0,"INVALID_INPUT","Задайте день или номер записи.",400);
        require(day<=s.day,"NOT_FOUND","Эта смена ещё не началась.",404);
        seq = 1;
        if (day>1) {
            Statement close(db,"SELECT seq FROM operations WHERE store=? AND day=? AND kind='close'");
            close.bind(store,day-1);
            intact(close.row());
            seq = close.integer(0);
        }
    }
    if (!seq) seq = s.seq;
    const auto id = momentFor(db,store,seq);
    auto restored = restore(db,id,current.seed);
    restored.timeline = current.timeline;
    restored.revision = current.revision;
    Statement range(db,R"(SELECT min(seq),max(seq) FROM events WHERE moment=? AND store=?)");
    range.bind(id,store);
    intact(range.row() && range.integer(1)==restored.at(store).seq);
    Statement info(db,"SELECT actor,decision FROM moments WHERE id=?");
    info.bind(id);
    intact(info.row());
    const auto receipt = getReceipt(db,store,seq);
    intact(digest(receipt)==receipt.hash);
    auto result = asJson(restored);
    result.update({{"store",store},{"seq",seq},{"first",range.integer(0)},{"last",range.integer(1)},
        {"decision",info.text(1)},{"actor",info.small(0)},{"current",id==current.moment},
        {"receipt",asJson(receipt)},{"moment",id},{"timeline",current.timeline}});
    return result;
}

void checkPosition(sql::Database& db, const Game& game) {
    intact(validTimeline(db,game) && validPath(db,game.moment));
    for (const auto& s : game.stores) {
        const auto report = audit(db,s.id);
        intact(report.at("ok").get<bool>() && report.at("verified")==s.seq);
    }
}

void changeTimeline(sql::Database& db, Game& current, const Travel& request) {
    intact(validPath(db,current.moment));
    const auto source = current.timeline;
    const auto version = current.revision;
    Seq target{}, destination{};
    std::string expected;
    if (request.timeline) {
        require(request.timeline!=source,"PRESENT","Эта партия уже открыта.");
        Statement q(db,"SELECT tip,summary FROM timelines WHERE id=?");
        q.bind(request.timeline);
        require(q.row(),"NOT_FOUND","Такой партии нет.",404);
        destination = request.timeline;
        target = q.integer(0);
        expected = q.text(1);
    } else {
        current.at(request.store);
        target = momentFor(db,request.store,request.seq);
        require(target!=current.moment,"PRESENT","Вы уже в этом моменте. Выберите более раннюю запись.");
    }
    auto restored = restore(db,target,current.seed);
    if (request.timeline) intact(summary(restored).dump()==expected);
    // Every write, including the switch of the visible path, is inside the
    // same BEGIN IMMEDIATE as the revision and the response to a retry.
    Statement(db,"UPDATE timelines SET active=NULL WHERE id=? AND active=1").write(source);
    intact(sqlite3_changes(db.get())==1);
    if (request.timeline) {
        checkout(db,target);
        Statement(db,"UPDATE timelines SET active=1 WHERE id=?").write(destination);
    } else {
        Statement(db,"DELETE FROM active_path WHERE id>?").write(target);
        Statement(db,"INSERT INTO timelines(parent,origin,tip,summary,active) VALUES (?,?,?,?,1)")
            .write(source,target,target,summary(restored).dump());
        destination = sqlite3_last_insert_rowid(db.get());
    }
    restored.timeline = destination;
    restored.revision = version;
    current = std::move(restored);
    // Removed products or a branch that is not open yet must not survive.
    db.exec("DELETE FROM stock; DELETE FROM shops");
}
} // namespace shop
