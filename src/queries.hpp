#pragma once
#include "model.hpp"
#include "sql.hpp"
#include <limits>
#include <functional>

namespace shop {
struct Filter {
    int store = 1, from = 1, to = std::numeric_limits<int>::max();
    std::string kind, sku, term;
    Seq before = 0, head = 0;
};
Json snapshot(sql::Database& db);
Json journal(sql::Database& db, const Filter& filter);
Json report(sql::Database& db, const Filter& filter);
Json audit(sql::Database& db, int store, Seq at = 0);
Json verifySave(sql::Database& db);
void exportCsv(sql::Database& db, const Filter& filter,
               const std::function<bool(const std::string&)>& send);
} // namespace shop
