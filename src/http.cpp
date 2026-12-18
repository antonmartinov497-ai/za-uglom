#include "http.hpp"
#include "catalog.hpp"
#include "engine.hpp"
#include "ledger.hpp"
#include "queries.hpp"
#include "repository.hpp"
#include "validation.hpp"
#include <httplib.h>
#include <array>
#include <set>
#include <iostream>
#include <limits>
#include <fstream>
#include <unordered_map>
#ifdef _WIN32
#include <shellapi.h>
#endif

namespace shop {
namespace {
using httplib::Request;
using httplib::Response;
using httplib::Server;

void respond(Response& res, const Json& value, int status = 200) {
    res.status = status;
    res.set_header("Cache-Control", "no-store");
    res.set_content(value.dump(), "application/json; charset=utf-8");
}

Json body(const Request& req) {
    auto contentType = req.get_header_value("Content-Type");
    contentType = normalize(contentType.substr(0, contentType.find(';')));
    while (!contentType.empty() && (contentType.back() == ' ' || contentType.back() == '\t')) contentType.pop_back();
    require(req.get_header_value_count("Content-Type")==1 && contentType=="application/json",
            "BAD_TYPE", "Ожидается JSON.", 415);
    require(req.body.size() <= 16384, "TOO_LARGE", "Слишком большой запрос.", 413);
    std::array<std::set<std::string>,14> keys;
    auto value = Json::parse(req.body, [&](int depth, Json::parse_event_t event, Json& token) {
        require(depth <= 12, "BAD_JSON", "Слишком глубокая вложенность JSON.", 400);
        if (event == Json::parse_event_t::object_start) keys.at(depth+1).clear();
        if (event == Json::parse_event_t::key) {
            require(keys.at(depth).insert(token.get<std::string>()).second, "BAD_JSON", "Ключ JSON повторяется.", 400);
        }
        return true;
    }, false);
    require(!value.is_discarded(), "BAD_JSON", "Проверьте синтаксис JSON.", 400);
    return value;
}

Filter filterOf(const Request& req) {
    auto read = [&](const char* name, Seq fallback, Seq low, Seq high) {
        return req.has_param(name) ? number(req.get_param_value(name), low, high) : fallback;
    };
    constexpr Seq maxId = 9007199254740991LL;
    constexpr int maxDay = std::numeric_limits<int>::max();
    Filter filter;
    filter.store = static_cast<int>(read("store",1,1,2));
    filter.from = static_cast<int>(read("from",1,1,maxDay));
    filter.to = static_cast<int>(read("to",maxDay,1,maxDay));
    require(filter.from <= filter.to, "INVALID_RANGE", "Начало периода позже конца.", 400);
    filter.head = read("head",0,0,maxId);
    filter.before = read("before",0,0,maxId);
    filter.sku = req.get_param_value("sku");
    filter.kind = req.get_param_value("kind");
    filter.term = req.get_param_value("q");
    if (!filter.kind.empty()) parseKind(filter.kind);
    if (!filter.sku.empty()) product(filter.sku);
    require(filter.term.size() <= 240, "LONG_QUERY", "Слишком длинный запрос.", 400);
    return filter;
}

void api(Server& server, const std::string& path) {
    server.Get("/api/health", [](const Request&, Response& res) { respond(res, {{"ok",true}}); });
    server.Get(R"(/api/(state|journal|report|audit|receipt))", [path](const Request& req, Response& res) {
        auto filter = filterOf(req);
        sql::Database db(path, sql::Access::reader);
        sql::Tx tx(db);
        const auto route = req.matches[1].str();
        if (route == "state") {
            auto state = snapshot(db);
            state["catalog"] = catalog();
            respond(res, state);
        } else if (route == "journal") respond(res, journal(db,filter));
        else if (route == "report") respond(res, report(db,filter));
        else {
            const auto seq = req.has_param("seq") ? number(req.get_param_value("seq"),1,9007199254740991LL) : 0;
            if (route == "audit") respond(res, audit(db,filter.store,seq));
            else respond(res, asJson(getReceipt(db,filter.store,seq)));
        }
        tx.commit();
    });
    server.Get("/api/export[.]csv", [path](const Request& req, Response& res) {
        const auto filter = filterOf(req);
        {
            sql::Database db(path, sql::Access::reader);
            sql::Statement stmt(db, "SELECT 1 FROM shops WHERE id=?");
            stmt.bind(filter.store);
            require(stmt.row(), "NOT_FOUND", "Точка не открыта.", 404);
        }
        res.set_header("Content-Disposition","attachment; filename=journal.csv");
        res.set_header("Cache-Control","no-store");
        res.set_chunked_content_provider("text/csv; charset=utf-8",
            [filter,path](std::size_t, httplib::DataSink& sink) {
                try {
                    sql::Database db(path, sql::Access::reader);
                    sql::Tx tx(db);
                    exportCsv(db, filter, [&](const std::string& part) { return sink.write(part.data(), part.size()); });
                    tx.commit();
                    sink.done();
                    return true;
                } catch (const std::exception& e) {
                    std::cerr << "Export: " << e.what() << '\n';
                    return false;
                }
            });
    });
    server.Post("/api/preview", [path](const Request& req, Response& res) {
        const auto command = parseCommand(body(req));
        sql::Database db(path, sql::Access::reader);
        sql::Tx tx(db);
        const auto game = loadForCommand(db);
        tx.commit();
        respond(res, preview(game,command));
    });
    server.Post("/api/command", [path](const Request& req, Response& res) {
        const auto request = body(req);
        require(req.get_header_value_count("Idempotency-Key")==1, "INVALID_INPUT",
                "Нужен один ключ операции Idempotency-Key.",400);
        sql::Database db(path);
        respond(res, applyCommand(db, req.get_header_value("Idempotency-Key"), request));
    });
}

void files(Server& server, const std::filesystem::path& root) {
    // Whitelist the public file set at startup. No request path is forwarded
    // to the filesystem, so neither the database nor source files are served.
    std::unordered_map<std::string,std::filesystem::path> paths;
    for (const auto& entry : std::filesystem::recursive_directory_iterator(root)) {
        if (entry.is_symlink() || !entry.is_regular_file()) continue;
        const auto filename = std::filesystem::relative(entry.path(),root).generic_string();
        paths.emplace("/" + filename, entry.path());
    }
    paths["/"] = root / "index.html";
    server.Get(R"(/.*)", [paths = std::move(paths)](const Request& req, Response& res) {
        static const std::unordered_map<std::string,std::string> mime{
            {".html","text/html; charset=utf-8"},{".css","text/css; charset=utf-8"},
            {".js","text/javascript; charset=utf-8"},{".woff2","font/woff2"},
            {".png","image/png"},{".webp","image/webp"},{".svg","image/svg+xml"}};
        auto it = paths.find(req.path);
        if (it == paths.end() || !mime.contains(it->second.extension().string())) {
            respond(res, {{"error","Страница не найдена."}}, 404);
            return;
        }
        const auto& file = it->second;
        auto tag = "\"" + std::to_string(std::filesystem::last_write_time(file).time_since_epoch().count()) + "\"";
        res.set_header("Cache-Control","no-cache");
        res.set_header("ETag",tag);
        if (req.get_header_value("If-None-Match") == tag) {
            res.status = 304;
            return;
        }
        std::ifstream in(file, std::ios::binary);
        in.exceptions(std::ios::badbit);
        std::string data(std::filesystem::file_size(file), '\0');
        in.read(data.data(),static_cast<std::streamsize>(data.size()));
        res.set_content(std::move(data),mime.at(file.extension().string()));
    });
}
} // namespace

int serve(const Options& opts) {
    Server server;
    server.new_task_queue = [] { return new httplib::ThreadPool(6, 8, 64); };
    server.set_payload_max_length(16384);
    server.set_default_headers({
        {"X-Content-Type-Options","nosniff"},
        {"Referrer-Policy","no-referrer"},
        {"Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
                                   "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"}
    });
    server.set_exception_handler([](const Request&, Response& res, const std::exception_ptr& ep) {
        try {
            std::rethrow_exception(ep);
        } catch (const Error& e) {
            respond(res, {{"code",e.code},{"error",e.what()}}, e.status);
        } catch (const sql::Failure& e) {
            std::cerr << "SQLite: " << e.what() << '\n';
            if (e.code == SQLITE_BUSY || e.code == SQLITE_LOCKED) {
                res.set_header("Retry-After","1");
                respond(res, {{"code","DB_BUSY"},{"error","База занята. Повторите через секунду."}},503);
            } else if (e.code == SQLITE_FULL) {
                respond(res, {{"code","DB_FULL"},{"error","На диске нет места для сохранения. Освободите место и повторите."}},507);
            } else {
                respond(res, {{"code","DB_ERROR"},{"error","Ошибка хранилища. Проверьте файл сохранения."}},500);
            }
        } catch (const std::exception& e) {
            std::cerr << "Server: " << e.what() << '\n';
            respond(res, {{"code","INTERNAL"},{"error","Не удалось завершить запрос. Обновите данные."}},500);
        }
    });
    api(server,opts.database);
    files(server,opts.web);
    int port = opts.port;
    if (port == 0 || !server.bind_to_port("127.0.0.1",port)) {
        if (port && opts.strictPort) throw std::runtime_error("Port already in use");
        port = server.bind_to_any_port("127.0.0.1");
    }
    if (port <= 0) throw std::runtime_error("Cannot listen on loopback");
    const auto host = "127.0.0.1:" + std::to_string(port);
    const auto local = "localhost:" + std::to_string(port);
    server.set_pre_routing_handler([host,local](const Request& req, Response& res) {
        const auto name = req.get_header_value("Host");
        const auto origin = req.get_header_value("Origin");
        if ((name != host && name != local) || (!origin.empty() && origin != "http://" + name)) {
            respond(res, {{"error","Разрешены только локальные запросы."}},403);
            return Server::HandlerResponse::Handled;
        }
        return Server::HandlerResponse::Unhandled;
    });
    auto url = "http://" + host + "/";
    std::cout << "За углом  " << url << "\nДля остановки нажмите Ctrl+C.\n" << std::flush;
#ifdef _WIN32
    if (opts.openBrowser) ShellExecuteA(nullptr,"open",url.c_str(),nullptr,nullptr,SW_SHOWNORMAL);
#endif
    return server.listen_after_bind() ? 0 : 1;
}
} // namespace shop
