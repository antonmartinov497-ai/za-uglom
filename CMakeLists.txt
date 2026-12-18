cmake_minimum_required(VERSION 3.22)
project(ZaUglom VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
find_package(Threads REQUIRED)
include(CTest)

if(MSVC)
  add_compile_options(/utf-8 /bigobj /MP)
  add_compile_definitions(NOMINMAX WIN32_LEAN_AND_MEAN _WIN32_WINNT=0x0A00)
endif()

add_library(sqlite STATIC third_party/sqlite/sqlite3.c)
target_include_directories(sqlite SYSTEM PUBLIC third_party/sqlite)
target_compile_definitions(sqlite PRIVATE SQLITE_THREADSAFE=1 SQLITE_OMIT_LOAD_EXTENSION
  SQLITE_DEFAULT_FOREIGN_KEYS=1 SQLITE_DQS=0 SQLITE_TRUSTED_SCHEMA=0)
target_link_libraries(sqlite PRIVATE Threads::Threads ${CMAKE_DL_LIBS})

set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS db/schema.sql db/002_snapshot.sql)
file(READ db/schema.sql SCHEMA)
file(READ db/002_snapshot.sql SNAPSHOT_MIGRATION)
configure_file(db/schema.hpp.in generated/schema.hpp @ONLY)

add_library(core STATIC
  src/catalog.cpp src/demand.cpp src/engine.cpp src/validation.cpp
  src/sql.cpp src/repository.cpp src/ledger.cpp src/queries.cpp src/audit.cpp)
target_include_directories(core PUBLIC src PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/generated")
target_include_directories(core SYSTEM PUBLIC third_party)
target_link_libraries(core PUBLIC sqlite Threads::Threads)
if(MSVC)
  target_compile_options(core PRIVATE /W4 /permissive-)
else()
  target_compile_options(core PRIVATE -Wall -Wextra -Wpedantic)
endif()

add_executable(za-uglom src/main.cpp src/http.cpp)
target_link_libraries(za-uglom PRIVATE core)
if(WIN32)
  target_link_libraries(za-uglom PRIVATE ws2_32 shell32)
endif()
add_executable(shop-demo tests/demo.cpp)
target_link_libraries(shop-demo PRIVATE core)

if(BUILD_TESTING)
  add_executable(shop-tests tests/tests.cpp)
  target_link_libraries(shop-tests PRIVATE core)
  add_test(NAME economy COMMAND shop-tests)
  add_test(NAME simulation COMMAND shop-demo --days 10)
endif()

install(TARGETS za-uglom shop-demo RUNTIME DESTINATION .)
install(DIRECTORY web DESTINATION .)
install(FILES third_party/httplib.LICENSE third_party/picosha2.LICENSE
  third_party/nlohmann/LICENSE.MIT third_party/sources.txt DESTINATION licenses)
