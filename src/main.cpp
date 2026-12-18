#include "http.hpp"
#include "repository.hpp"
#include "validation.hpp"
#include <iostream>
#include <random>
#include <filesystem>

#ifdef _WIN32
#include <windows.h>
#endif

namespace fs = std::filesystem;
namespace {
std::string utf8(const fs::path& path) {
    auto u = path.u8string();
    return {u.begin(), u.end()};
}

int run(const std::vector<fs::path>& args) {
    shop::Options options;
    auto directory = fs::absolute(args.front()).parent_path();
    options.web = directory / "web";
    if (!fs::exists(options.web / "index.html")) options.web = fs::current_path() / "web";
    auto dbPath = directory / "data" / "game.sqlite";
    auto seed = std::random_device{}();
#ifdef _WIN32
    options.openBrowser = args.size() == 1;
#endif
    for (std::size_t n = 1; n < args.size(); ++n) {
        const auto flag = utf8(args[n]);
        auto value = [&]() -> const fs::path& {
            if (++n >= args.size()) throw std::invalid_argument("Missing value for " + flag);
            return args[n];
        };
        if (flag == "--db") dbPath = value();
        else if (flag == "--web") options.web = value();
        else if (flag == "--port") {
            options.port = static_cast<int>(shop::number(utf8(value()), 0, 65535));
            options.strictPort = true;
        } else if (flag == "--seed") {
            seed = static_cast<std::uint32_t>(shop::number(utf8(value()), 0, 4294967295LL));
        } else if (flag == "--open") options.openBrowser = true;
        else if (flag == "--help") {
            std::cout << "za-uglom [--port 0..65535] [--db FILE] [--web DIR] [--seed N] [--open]\n";
            return 0;
        } else throw std::invalid_argument("Unknown flag " + flag);
    }
    if (!fs::is_regular_file(options.web / "index.html")) throw std::runtime_error("Cannot find web/index.html. Use --web DIR.");
    dbPath = fs::absolute(dbPath);
    fs::create_directories(dbPath.parent_path());
    options.database = utf8(dbPath);
    shop::sql::Database connection(options.database);
    shop::initialize(connection, seed);
    return shop::serve(options);
}
} // namespace

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) try {
    SetConsoleOutputCP(CP_UTF8);
#else
int main(int argc, char** argv) try {
#endif
    return run(std::vector<fs::path>(argv, argv + argc));
} catch (const std::exception& e) {
    std::cerr << "Ошибка запуска — " << e.what() << '\n';
    return 1;
}
