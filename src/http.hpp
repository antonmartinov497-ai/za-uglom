#pragma once
#include <filesystem>
#include <string>
namespace shop {
struct Options {
    std::filesystem::path web;
    std::string database;
    int port = 8787;
    bool openBrowser = false;
    bool strictPort = false;
};
int serve(const Options& options);
}
