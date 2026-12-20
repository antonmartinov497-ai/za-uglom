#pragma once
#include "model.hpp"
#include "sql.hpp"
#include <functional>

namespace shop {
std::string normalize(std::string text);
std::string sha256(const std::string& value);
std::string digest(const Entry& e);

class Appender {
    sql::Statement operation;
    sql::Statement item;
public:
    explicit Appender(sql::Database& db);
    std::string append(const Entry& e, Seq moment);
};

inline constexpr char joinedColumns[] =
    "o.store,o.seq,o.day,o.time,o.kind,o.before,o.delta,o.after,o.owner,o.details,o.parent,o.hash,"
    "i.sku,i.qty,i.price,i.before,i.delta,i.after";
void forEachEntry(sql::Statement& rows, const std::function<void(const Entry&)>& fn);
Entry getReceipt(sql::Database& db, int store, Seq seq);
} // namespace shop
