#include "ledger.hpp"
#include "catalog.hpp"
#include <picosha2.h>

namespace shop {
// SQLite's built-in lower() is ASCII-only. Fold Russian explicitly and
// normalize both variants of е, without depending on the machine locale.
std::string normalize(std::string text) {
    for (std::size_t n = 0; n < text.size(); ++n) {
        const auto first = static_cast<unsigned char>(text[n]);
        if (first >= 'A' && first <= 'Z') text[n] = static_cast<char>(first + 32);
        if (n + 1 == text.size() || (first != 0xd0 && first != 0xd1)) continue;
        const auto second = static_cast<unsigned char>(text[n + 1]);
        if ((first == 0xd0 && second == 0x81) || (first == 0xd1 && second == 0x91)) {
            text[n] = '\xd0';
            text[n + 1] = '\xb5';
        } else if (first == 0xd0 && second >= 0x90 && second <= 0xaf) {
            text[n] = second < 0xa0 ? '\xd0' : '\xd1';
            text[n + 1] = static_cast<char>(second < 0xa0 ? second + 32 : second - 32);
        }
        ++n;
    }
    return text;
}

std::string sha256(const std::string& value) {
    return picosha2::hash256_hex_string(value);
}

std::string digest(const Entry& e) {
    // Positional envelope with canonical, sorted JSON keys for the details.
    return sha256(Json::array({e.parent,e.store,e.seq,e.day,e.time,key(e.kind),e.before,e.delta,
                              e.after,e.owner,e.items,e.details}).dump());
}

Appender::Appender(sql::Database& db)
    : operation(db, "INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)"),
      item(db, "INSERT INTO event_items VALUES (?,?,?,?,?,?,?,?,?,?)") {}

std::string Appender::append(const Entry& e, Seq moment) {
    auto hash = digest(e);
    auto search = std::to_string(e.seq) + " " + title(e.kind);
    if (e.details.contains("reason")) search += " " + e.details.at("reason").get<std::string>();
    if (e.details.contains("pair")) search += " " + e.details.at("pair").get<std::string>();
    if (e.details.contains("guest")) search += " " + std::string(guests.at(e.details.at("guest").get<int>()));
    for (const auto& line : e.items) search += " " + std::string(product(line.sku).name);

    operation.write(e.store,e.seq,e.day,e.time,key(e.kind),e.before,e.delta,e.after,e.owner,
                    e.details.dump(),normalize(search),e.parent,hash,moment);
    int position = 0;
    for (const auto& i : e.items) {
        item.write(e.store,e.seq,position++,i.sku,i.qty,i.price,i.before,i.delta,i.after,moment);
    }
    return hash;
}

// The SQL order always puts a receipt's lines next to each other. Streaming
// this join bounds the memory needed for a replay and avoids N+1 queries.
void forEachEntry(sql::Statement& rows, const std::function<void(const Entry&)>& fn) {
    Entry e;
    while (rows.row()) {
        if (e.seq != rows.integer(1) || e.store != rows.small(0)) {
            if (e.seq) fn(e);
            e.store = rows.small(0);
            e.seq = rows.integer(1);
            e.day = rows.small(2);
            e.time = rows.text(3);
            e.kind = parseKind(rows.text(4));
            e.before = rows.integer(5);
            e.delta = rows.integer(6);
            e.after = rows.integer(7);
            e.owner = rows.integer(8);
            e.details = Json::parse(rows.text(9));
            e.parent = rows.text(10);
            e.hash = rows.text(11);
            e.items.clear();
        }
        if (!rows.isNull(12)) {
            e.items.push_back({rows.text(12),rows.small(13),rows.integer(14),rows.small(15),
                               rows.small(16),rows.small(17)});
        }
    }
    if (e.seq) fn(e);
}

Entry getReceipt(sql::Database& db, int store, Seq seq) {
    sql::Statement rows(db, std::string("SELECT ") + joinedColumns +
        " FROM operations o LEFT JOIN items i USING(store,seq) WHERE o.store=? AND o.seq=? ORDER BY i.position");
    rows.bind(store, seq);
    Entry e;
    forEachEntry(rows, [&](const Entry& entry) { e = entry; });
    require(e.seq > 0, "NOT_FOUND", "Нет такой операции.", 404);
    return e;
}
} // namespace shop
