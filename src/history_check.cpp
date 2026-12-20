#include "playback.hpp"
#include "timeline.hpp"
#include "engine.hpp"
#include <algorithm>
#include <array>
#include <map>

namespace shop {
namespace {
using namespace playback;

struct Branch {
    Seq id, parent, origin, tip;
    std::string summary;
};

struct Link {
    Seq previous{}, depth{};
    bool used = false;
};

// The CLI checks every decision once, including shared history and inactive
// branches. On a branch switch only its last checkpoint and up to 31 visits
// are needed to resume the simulation. No per-branch copies of the game.
class Replayer {
    sql::Statement receipts;
    std::array<std::vector<Entry>,2> lines;

    void replayStep(const Moment& m) {
        for (auto& store : lines) store.clear();
        forEachEntry(receipts,[&](const Entry& e) {
            intact(e.hash==digest(e));
            lines.at(e.store-1).push_back(e);
        });
        const auto& local = lines.at(m.actor-1);
        intact(!local.empty() && stepKind(local.front())==m.decision);
        std::array<std::size_t,2> used{};
        auto emit = [&](const Entry& e) {
            const auto& stored = lines.at(e.store-1).at(used.at(e.store-1)++);
            const auto hash = digest(e);
            intact(stored.hash==hash);
            return hash;
        };
        if (m.id==1) {
            intact(m.actor==1 && m.decision=="opening");
            game = startGame(game.seed,emit);
        } else {
            execute(game,m.actor,decision(local.front(),game.at(m.actor)),emit);
        }
        for (std::size_t n=0;n<lines.size();++n) intact(used[n]==lines[n].size());
    }

    // Legacy databases can lack a reliable global order. Verify each store's
    // original receipt chain and exact ending snapshot without inventing steps.
    void replayArchive(const Moment& m) {
        std::array<Seq,2> seq{};
        std::array<std::string,2> head{std::string(64,'0'),std::string(64,'0')};
        for (const auto& s : game.stores) {
            seq.at(s.id-1)=s.seq;
            head.at(s.id-1)=s.head;
        }
        bool any=false;
        forEachEntry(receipts,[&](const Entry& e) {
            const auto index=e.store-1;
            intact(e.seq==++seq.at(index) && e.parent==head.at(index) && digest(e)==e.hash);
            head.at(index)=e.hash;
            any=true;
        });
        game=decode(m.image,game.seed);
        intact(any && seq[0]==m.first && seq[1]==m.second);
        for (const auto& s : game.stores) intact(s.head==head.at(s.id-1));
    }

public:
    Game game;
    Replayer(sql::Database& db, std::uint32_t seed)
        : receipts(db,std::string("SELECT ")+joinedColumns+
            " FROM events o LEFT JOIN event_items i USING(store,seq,moment)"
            " WHERE o.moment=? ORDER BY o.store,o.seq,i.position") { game.seed=seed; }

    void next(sql::Database& db, const Moment& m) {
        if (game.moment!=m.previous) game=restore(db,m.previous,game.seed);
        receipts.bind(m.id);
        if (m.decision=="archive") replayArchive(m);
        else replayStep(m);
        intact(m.image.empty() ? (visitDecision(m.decision) && m.depth%32!=0) : m.image==encode(game));
        intact(m.seal==seal(m,game));
        game.moment=m.id;
    }
};

bool ancestor(const std::vector<Link>& path, Seq a, Seq b) {
    while (b>a) b=path.at(b).previous;
    return a>0 && a==b;
}
} // namespace

Json checkHistory(sql::Database& db, const Game& current) {
    Seq moments=0, timelines=0, at=0, branch=0;
    try {
        intact(validPath(db,current.moment));
        std::vector<Branch> branches;
        std::multimap<Seq,std::size_t> tips;
        sql::Statement metadata(db,"SELECT id,parent,origin,tip,summary,active FROM timelines ORDER BY id");
        while (metadata.row()) {
            branch=metadata.integer(0);
            const auto parent=metadata.integer(1);
            intact(branch==static_cast<Seq>(branches.size())+1);
            intact((branch==1 ? parent==0 && metadata.integer(2)==1 : parent>0 && parent<branch));
            intact((metadata.small(5)==1)==(branch==current.timeline));
            tips.emplace(metadata.integer(3),branches.size());
            branches.push_back({branch,parent,metadata.integer(2),metadata.integer(3),metadata.text(4)});
        }
        branch=0;
        std::vector<Link> path(1);
        Replayer replay(db,current.seed);
        sql::Statement rows(db,"SELECT * FROM moments ORDER BY id");
        while (rows.row()) {
            auto m=readMoment(rows);
            at=m.id;
            intact(m.id==moments+1 && (m.id==1 ? !m.previous : m.previous>0 && m.previous<m.id));
            intact(m.depth==path.at(m.previous).depth+1);
            path.at(m.previous).used=true;
            path.push_back({m.previous,m.depth});
            replay.next(db,m);
            if (m.id==current.moment) intact(encode(replay.game)==encode(current));
            auto [begin,end]=tips.equal_range(m.id);
            if (begin!=end) {
                const auto expected=summary(replay.game).dump();
                for (auto it=begin;it!=end;++it) {
                    const auto& t=branches.at(it->second);
                    branch=t.id;
                    intact(expected==t.summary);
                }
                branch=0;
            }
            ++moments;
        }
        at=0;
        for (const auto& t : branches) {
            branch=t.id;
            intact(t.tip>0 && t.tip<=moments && ancestor(path,t.origin,t.tip));
            if (t.parent) intact(ancestor(path,t.origin,branches.at(t.parent-1).tip));
            path.at(t.tip).used=true;
            ++timelines;
        }
        branch=0;
        intact(timelines>0 && std::all_of(path.begin(),path.end(),[](const Link& link){return link.used;}));
        return {{"ok",true},{"moments",moments},{"timelines",timelines}};
    } catch (const Error&) {
        // Report the first bad position. Do not mask actual SQLite I/O errors.
    } catch (const std::out_of_range&) {
    } catch (const Json::exception&) {
    }
    return {{"ok",false},{"moments",moments},{"timelines",timelines},
            {"failedMoment",at},{"failedTimeline",branch}};
}
} // namespace shop
