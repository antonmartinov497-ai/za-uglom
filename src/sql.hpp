#pragma once
#include <sqlite3.h>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace shop::sql {
enum class Access { reader, writer };

struct Failure : std::runtime_error {
    int code;
    Failure(int status, const char* message) : std::runtime_error(message), code(status) {}
};

class Database {
    sqlite3* db = nullptr;
public:
    explicit Database(const std::string& path, Access mode = Access::writer);
    Database(const Database&) = delete;
    Database& operator=(const Database&) = delete;
    ~Database();
    sqlite3* get() const { return db; }
    void exec(const char* sql);
};

class Tx {
    Database& db;
    bool active = true;
public:
    explicit Tx(Database& db, Access mode = Access::reader);
    ~Tx();
    Tx(const Tx&) = delete;
    Tx& operator=(const Tx&) = delete;
    void commit();
};

using Value = std::variant<std::int64_t, std::string>;
using Params = std::vector<Value>;

class Statement {
    sqlite3_stmt* stmt = nullptr;
    void check(int status) const;
    void set(int index, std::int64_t value);
    void set(int index, std::string_view value);
public:
    Statement(Database& db, std::string_view sql);
    ~Statement();
    Statement(const Statement&) = delete;
    Statement& operator=(const Statement&) = delete;
    void reset();
    void params(const Params& values);
    template<class... Ts> void bind(const Ts&... args) {
        reset();
        int i = 1;
        (set(i++, args), ...);
    }
    template<class... Ts> void write(const Ts&... args) {
        bind(args...);
        check(sqlite3_step(stmt) == SQLITE_DONE ? SQLITE_OK : SQLITE_ERROR);
    }
    bool row();
    bool isNull(int col) const;
    std::int64_t integer(int col) const;
    int small(int col) const;
    std::string text(int col) const;
};

} // namespace shop::sql
