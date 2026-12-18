#include "sql.hpp"
#include <stdexcept>
#include <limits>

namespace shop::sql {
namespace {
[[noreturn]] void fail(sqlite3* db) {
    if (!db) throw Failure(SQLITE_NOMEM, "Cannot allocate SQLite connection");
    throw Failure(sqlite3_errcode(db), sqlite3_errmsg(db));
}
}

Database::Database(const std::string& path, Access mode) {
    const auto flags = mode == Access::reader ? SQLITE_OPEN_READONLY : (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE);
    try {
        if (sqlite3_open_v2(path.c_str(), &db, flags, nullptr) != SQLITE_OK) fail(db);
        sqlite3_busy_timeout(db, 5000);
        exec("PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON");
        if (mode == Access::writer) exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL");
    } catch (...) {
        sqlite3_close_v2(db);
        throw;
    }
}
Database::~Database() { sqlite3_close_v2(db); }
void Database::exec(const char* sql) {
    if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) != SQLITE_OK) fail(db);
}

Tx::Tx(Database& database, Access mode) : db(database) {
    db.exec(mode == Access::writer ? "BEGIN IMMEDIATE" : "BEGIN");
}
void Tx::commit() {
    db.exec("COMMIT");
    active = false;
}
Tx::~Tx() {
    if (active) sqlite3_exec(db.get(), "ROLLBACK", nullptr, nullptr, nullptr);
}

Statement::Statement(Database& db, std::string_view query) {
    if (sqlite3_prepare_v2(db.get(), query.data(), static_cast<int>(query.size()), &stmt, nullptr) != SQLITE_OK) {
        fail(db.get());
    }
}
Statement::~Statement() { sqlite3_finalize(stmt); }
void Statement::check(int result) const {
    if (result != SQLITE_OK) fail(sqlite3_db_handle(stmt));
}
void Statement::reset() {
    check(sqlite3_reset(stmt));
    check(sqlite3_clear_bindings(stmt));
}
void Statement::set(int index, std::int64_t value) {
    check(sqlite3_bind_int64(stmt, index, value));
}
void Statement::set(int index, std::string_view value) {
    check(sqlite3_bind_text(stmt, index, value.data(), static_cast<int>(value.size()), SQLITE_TRANSIENT));
}
void Statement::params(const Params& values) {
    reset();
    int index = 1;
    for (const auto& value : values) std::visit([&](const auto& v) { set(index++, v); }, value);
}
bool Statement::row() {
    const int code = sqlite3_step(stmt);
    if (code == SQLITE_ROW) return true;
    if (code != SQLITE_DONE) fail(sqlite3_db_handle(stmt));
    return false;
}
bool Statement::isNull(int col) const { return sqlite3_column_type(stmt, col) == SQLITE_NULL; }
std::int64_t Statement::integer(int col) const { return sqlite3_column_int64(stmt, col); }
int Statement::small(int col) const {
    const auto n = integer(col);
    if (n > std::numeric_limits<int>::max() || n < std::numeric_limits<int>::min()) {
        throw std::overflow_error("Unexpected value in SQLite");
    }
    return static_cast<int>(n);
}
std::string Statement::text(int col) const {
    const auto* s = reinterpret_cast<const char*>(sqlite3_column_text(stmt, col));
    return s ? std::string(s, sqlite3_column_bytes(stmt, col)) : std::string{};
}
} // namespace shop::sql
