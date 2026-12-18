#pragma once
#include "model.hpp"

#include <array>

namespace shop {
inline constexpr int maxDays = 180, maxQty = 1000, maxStock = 100000, maxTarget = 500, pageSize = 30;
inline constexpr Money capital = 5000, maxAmount = 1'000'000'000;
inline constexpr std::array<int, 3> visits{24, 36, 48};
inline constexpr std::array guests{"Аня", "Михаил", "Вера Петровна", "Саша", "Максим", "Лена", "Борис", "Полина"};
inline constexpr std::array stages{"Ларёк", "Магазин", "Сеть"};
struct Product {
    const char* sku;
    const char* name;
    const char* category;
    Money buy, recommended;
    int start, popularity, stage;
};
struct Upgrade { Seq checks; Money fee, funding, reserve; };
inline constexpr std::array<Upgrade, 2> upgrades{{
    {10, 3500, 0, 1000}, {45, 6500, 4500, 1000}
}};
inline constexpr std::array<Product, 12> products{{
    {"bread", "Батон", "Выпечка", 26, 45, 18, 15, 1},
    {"milk", "Молоко", "Молочное", 54, 85, 12, 14, 1},
    {"apple", "Яблоко", "Фрукты", 15, 30, 20, 12, 1},
    {"cheese", "Сыр", "Молочное", 112, 175, 7, 7, 1},
    {"juice", "Сок", "Напитки", 63, 105, 9, 9, 1},
    {"choco", "Шоколад", "Бакалея", 48, 90, 5, 8, 1},
    {"coffee", "Кофе", "Бакалея", 170, 280, 0, 7, 2},
    {"croissant", "Круассан", "Выпечка", 45, 80, 0, 10, 2},
    {"grapes", "Виноград", "Фрукты", 95, 155, 0, 8, 2},
    {"honey", "Мёд", "Бакалея", 155, 250, 0, 7, 3},
    {"lemonade", "Лимонад", "Напитки", 45, 85, 0, 11, 3},
    {"cake", "Пирожное", "Выпечка", 87, 155, 0, 9, 3}
}};
const Product& product(std::string_view sku);
const char* key(Kind kind);
const char* title(Kind kind);
Kind parseKind(std::string_view key);
std::string timeOf(int slot, int capacity);
Json catalog();
} // namespace shop
