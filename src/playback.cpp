#include "playback.hpp"
#include "catalog.hpp"
#include "engine.hpp"

namespace shop::playback {
using sql::Statement;

std::string stepKind(const Entry& e) {
    return e.kind==Kind::sale && e.details.contains("discount") ? "bargain" : key(e.kind);
}

void intact(bool ok) {
    require(ok, "DAMAGED_SAVE", "Не удалось подтвердить историю партии. Изменения отменены. Проверьте сохранение.");
}

Moment readMoment(Statement& row) {
    return {row.integer(0),row.integer(1),row.integer(2),row.small(3),row.text(4),
            row.integer(5),row.integer(6),row.text(7),row.text(8)};
}

bool visitDecision(const std::string& kind) {
    return kind=="sale" || kind=="miss" || kind=="bargain";
}

// Snapshots contain gameplay only. Revision, request keys and timeline ID
// belong to the save as a whole and must never travel backwards.
std::string encode(const Game& game) {
    auto stores = Json::array();
    for (const auto& s : game.stores) {
        stores.push_back(Json::array({s.id,s.day,s.slot,s.capacity,s.learningDays,s.accounts,
                                      s.basket,s.stock,s.seq,s.head}));
    }
    return Json::array({game.seed,game.stage,stores}).dump();
}

Game decode(const std::string& image, std::uint32_t seed) {
    const auto data = Json::parse(image);
    Game game;
    game.seed = seed;
    game.stage = data.at(1).get<int>();
    intact(data.at(0)==seed && game.stage>=1 && game.stage<=3);
    for (const auto& row : data.at(2)) {
        auto& s = game.stores.emplace_back();
        row.at(0).get_to(s.id);
        row.at(1).get_to(s.day);
        row.at(2).get_to(s.slot);
        row.at(3).get_to(s.capacity);
        row.at(4).get_to(s.learningDays);
        row.at(5).get_to(s.accounts);
        row.at(6).get_to(s.basket);
        row.at(7).get_to(s.stock);
        row.at(8).get_to(s.seq);
        row.at(9).get_to(s.head);
        intact(s.id==static_cast<int>(game.stores.size()) && s.slot>=0 && s.slot<s.capacity &&
               s.capacity<=visits.back() && s.day>0 && s.stock.size()<=products.size());
    }
    intact(game.stores.size()==(game.stage==3 ? 2u : 1u));
    return game;
}

std::string seal(const Moment& m, const Game& game) {
    const auto& a = game.stores.front();
    const bool two = game.stores.size()==2;
    intact(m.first==a.seq && m.second==(two ? game.stores.back().seq : 0));
    // The image may be empty only for visits between two full checkpoints.
    // The two ledger heads bind each such visit to the actual receipt chain.
    return sha256(Json::array({m.id,m.previous,m.depth,m.actor,m.decision,m.first,m.second,
                               game.seed,a.head,two?game.stores.back().head:"",m.image}).dump());
}

Game restore(sql::Database& db, Seq id, std::uint32_t seed) {
    // At most 31 visits after the nearest snapshot. Follow parent links,
    // never "id - 1": another timeline can occupy that part of the ID space.
    Statement q(db,R"(WITH RECURSIVE path AS (
        SELECT * FROM moments WHERE id=?
        UNION ALL SELECT m.* FROM moments m JOIN path p ON p.previous=m.id
          WHERE p.image='' LIMIT 32
    ) SELECT * FROM path ORDER BY depth)");
    q.bind(id);
    Game game;
    try {
        Seq depth = 0;
        while (q.row()) {
            const auto m = readMoment(q);
            if (!game.moment) {
                intact(!m.image.empty());
                game = decode(m.image,seed);
            } else {
                intact(m.previous==game.moment && m.depth==depth+1 &&
                       m.image.empty() && visitDecision(m.decision));
                const auto basket = game.at(m.actor).basket.id;
                Action action = Sell{basket};
                if (m.decision=="miss") action = Skip{basket};
                if (m.decision=="bargain") action = Bargain{basket};
                execute(game,m.actor,action,[](const Entry& entry){ return digest(entry); });
            }
            intact(m.seal==seal(m,game));
            game.moment = m.id;
            depth = m.depth;
        }
        intact(game.moment==id);
        return game;
    } catch (const Error&) {
        intact(false);
    } catch (const Json::exception&) {
        intact(false);
    } catch (const std::out_of_range&) {
        intact(false);
    }
    throw std::logic_error("Invalid history");
}

Json summary(const Game& game) {
    auto stores = Json::array();
    Money cash = 0, wallet = 0;
    for (const auto& s : game.stores) {
        cash += s.accounts.cash;
        wallet += s.accounts.withdrawn;
        stores.push_back({{"id",s.id},{"day",s.day},{"time",timeOf(s.slot,s.capacity)},
            {"seq",s.seq},{"cash",s.accounts.cash},{"checks",s.accounts.checks}});
    }
    return {{"stage",game.stage},{"cash",cash},{"wallet",wallet},{"shops",stores}};
}

Action decision(const Entry& e, const Store& s) {
    using enum Kind;
    std::vector<Quantity> quantities;
    for (const auto& line : e.items) quantities.push_back({line.sku,line.qty});
    switch (e.kind) {
        case purchase: return Purchase{quantities};
        case sale:
            if (e.details.contains("discount")) return Bargain{s.basket.id};
            return Sell{s.basket.id};
        case miss: return Skip{s.basket.id};
        case withdraw: return Withdraw{e.owner};
        case price:
            intact(e.items.size()==1);
            return Price{e.items.front().sku,e.items.front().price};
        case rule: {
            Policy p;
            p.rule=e.details.at("rule").get<Rule>();
            for (const auto& i : e.items) p.skus.push_back(i.sku);
            return p;
        }
        case reset: return Reset{};
        case upgrade: return Expand{};
        case send: return Transfer{e.details.at("other").get<int>(),-e.delta};
        case ship: return Move{e.details.at("other").get<int>(),quantities};
        default: throw Error("DAMAGED_SAVE","Эта запись не может начинать ход.");
    }
}

bool validPath(sql::Database& db, Seq tip) {
    // Every visible step must immediately follow the preceding visible one.
    Statement rows(db,R"(SELECT a.id,m.previous,m.depth FROM active_path a
                         LEFT JOIN moments m ON a.id=m.id ORDER BY a.id)");
    Seq previous=0, depth=0;
    while (rows.row()) {
        if (rows.integer(1)!=previous || rows.integer(2)!=++depth) return false;
        previous=rows.integer(0);
    }
    return previous==tip && depth>0;
}
} // namespace shop::playback
