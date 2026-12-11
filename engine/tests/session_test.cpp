// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

#include <catch2/catch_test_macros.hpp>

#include "protocol/session.hpp"
#include "protocol/wire.hpp"

using model::Json;
using protocol::Opcode;
using protocol::Reader;
using protocol::Writer;

namespace {

Writer rawRequest(std::uint32_t id, std::uint16_t opcode) {
  Writer out;
  out.u32(id);
  out.u16(opcode);
  out.u16(0);
  return out;
}

Writer request(std::uint32_t id, Opcode opcode) { return rawRequest(id, static_cast<std::uint16_t>(opcode)); }

struct Response {
  std::vector<std::byte> bytes;
  std::uint32_t id = 0;
  std::uint16_t status = 0;
  // The reader refers to the bytes of this response and must not outlive it.
  Reader body() const& { return Reader(std::span(bytes).subspan(8)); }
  Reader body() && = delete;
};

Response send(protocol::Session& session, Writer out) {
  Response response{session.handle(out.take())};
  Reader header(response.bytes);
  response.id = header.u32();
  response.status = header.u16();
  return response;
}

// Calls a method and returns its result, or {"error": message} if refused.
Json call(protocol::Session& session, const std::string& method, Json params = Json::object()) {
  auto out = request(1, Opcode::Call);
  out.string(Json{{"method", method}, {"params", std::move(params)}}.dump());
  const auto response = send(session, std::move(out));
  auto body = response.body();
  const auto text = body.string();
  return response.status == 0 ? Json::parse(text) : Json{{"error", text}};
}

// A new document holding a 10 x 20 x 30 block.
std::uint32_t createBlock(protocol::Session& session) {
  const auto doc = call(session, "doc.create")["doc"].get<std::uint32_t>();
  call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", {{"dx", 10.0}, {"dy", 20.0}, {"dz", 30.0}}}});
  return doc;
}

Response tessellate(protocol::Session& session, std::uint32_t doc, protocol::Target target) {
  auto out = request(2, Opcode::Tessellate);
  out.u32(doc);
  out.u32(static_cast<std::uint32_t>(target));
  out.f64(0.1);
  return send(session, std::move(out));
}

}  // namespace

TEST_CASE("the session echoes the request id and reports its versions") {
  protocol::Session session("1.2.3");
  auto out = request(42, Opcode::Call);
  out.string(R"({"method":"hello"})");
  const auto response = send(session, std::move(out));
  CHECK(response.id == 42);
  CHECK(response.status == 0);
  auto body = response.body();
  const auto result = Json::parse(body.string());
  CHECK(result["engineVersion"] == "1.2.3");
  CHECK(result["geometryLibrary"].get<std::string>().starts_with("Open CASCADE"));
}

TEST_CASE("the session lists the program and the shared libraries loaded, by file name") {
  protocol::Session session("test");
  const Json modules = call(session, "engine.modules")["modules"];
  REQUIRE(modules.is_array());
#if defined(__linux__) || defined(_WIN32)
  REQUIRE(!modules.empty());
  std::size_t geometry = 0;
  for (const auto& module : modules) {
    const auto name = module.get<std::string>();
    CHECK(!name.empty());
    CHECK(name.find('/') == std::string::npos);
    CHECK(name.find('\\') == std::string::npos);
    if (name.starts_with("TK") || name.starts_with("libTK")) ++geometry;
  }
  const auto first = modules.front().get<std::string>();
  CHECK((first == "kernel_tests" || first == "kernel_tests.exe"));
  auto sorted = modules.get<std::vector<std::string>>();
  std::sort(sorted.begin(), sorted.end());
  CHECK(std::adjacent_find(sorted.begin(), sorted.end()) == sorted.end());
#if defined(__linux__)
  // The geometry library is linked as shared libraries on Linux.
  CHECK(geometry >= 3);
#else
  static_cast<void>(geometry);
#endif
#endif
}

TEST_CASE("a block travels through the protocol as an addressable mesh") {
  protocol::Session session("test");
  const auto response = tessellate(session, createBlock(session), protocol::Target::Solid);
  REQUIRE(response.status == 0);
  CHECK(response.bytes.size() % 4 == 0);
  auto body = response.body();
  CHECK(body.array<std::uint32_t>().size() == 18);
  CHECK(body.array<std::uint32_t>().size() == 36);
  CHECK(body.array<float>().size() == 72);
  CHECK(body.array<float>().size() == 72);
  CHECK(body.array<std::uint32_t>().size() == 36);
  CHECK(body.array<float>().size() == 72);
}

TEST_CASE("features are added, previewed, refused and undone through calls") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  const Json blend = {{"edgeIds", {1}}, {"radius", 2.0}};

  CHECK(tessellate(session, doc, protocol::Target::Preview).status == 1);
  CHECK(call(session, "feature.preview", {{"doc", doc}, {"type", "edgeBlend"}, {"params", blend}}) == Json{{"toolBodies", 0}});
  CHECK(tessellate(session, doc, protocol::Target::Preview).status == 0);
  CHECK(call(session, "doc.state", {{"doc", doc}})["stats"]["faces"] == 6);

  const auto refused =
      call(session, "feature.add", {{"doc", doc}, {"type", "edgeBlend"}, {"params", {{"edgeIds", {1}}, {"radius", 500.0}}}});
  CHECK(refused.contains("error"));

  CHECK(call(session, "feature.add", {{"doc", doc}, {"type", "edgeBlend"}, {"params", blend}})["id"] == 2);
  CHECK(tessellate(session, doc, protocol::Target::Preview).status == 1);
  auto state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["stats"]["faces"] == 7);
  CHECK(state["canUndo"] == true);
  CHECK(call(session, "doc.names", {{"doc", doc}})["edges"].size() == 15);

  call(session, "doc.undo", {{"doc", doc}});
  CHECK(call(session, "doc.state", {{"doc", doc}})["stats"]["faces"] == 6);
}

TEST_CASE("a sketch is solved on request without belonging to a document") {
  protocol::Session session("test");
  const Json sketch = {{"entities",
                        {{{"id", 1}, {"type", "point"}, {"x", 1.0}, {"y", 2.0}},
                         {{"id", 2}, {"type", "point"}, {"x", 30.0}, {"y", 5.0}},
                         {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}}}},
                       {"constraints", {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}}}}};
  const auto result = call(session, "sketch.solve", {{"sketch", sketch}, {"drag", {{"point", 2}, {"x", 50.0}, {"y", 9.0}}}});
  REQUIRE(result["solved"] == true);
  CHECK(result["dof"] == 3);
  const auto& entities = result["sketch"]["entities"];
  CHECK(entities[1]["x"].get<double>() > 49.9);
  CHECK(entities[0]["y"] == entities[1]["y"]);
}

TEST_CASE("a saved part reopens in a new document and exports to STEP") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  const auto content = call(session, "doc.save", {{"doc", doc}})["content"];
  const auto reopened = call(session, "doc.load", {{"content", content}})["doc"].get<std::uint32_t>();
  CHECK(reopened != doc);
  CHECK(call(session, "doc.state", {{"doc", reopened}})["stats"]["volume"] == 6000.0);

  auto out = request(3, Opcode::ExportStep);
  out.u32(reopened);
  const auto exported = send(session, std::move(out));
  REQUIRE(exported.status == 0);
  auto body = exported.body();
  const auto step = body.array<char>();
  CHECK(std::string(step.begin(), step.end()).starts_with("ISO-10303-21;"));
}

TEST_CASE("malformed requests get an error response, never a crash") {
  protocol::Session session("test");
  CHECK(call(session, "doc.state", {{"doc", 999}}).contains("error"));
  CHECK(call(session, "no.such.method", {{"doc", createBlock(session)}}).contains("error"));
  CHECK(call(session, "feature.add", {{"doc", 1}}).contains("error"));

  auto notJson = request(8, Opcode::Call);
  notJson.string("{nope");
  const auto refused = send(session, std::move(notJson));
  CHECK(refused.id == 8);
  CHECK(refused.status == 1);

  CHECK(send(session, rawRequest(9, 999)).status == 1);
  CHECK(send(session, request(10, Opcode::Tessellate)).status == 1);

  Response nothing{session.handle({})};
  CHECK(Reader(nothing.bytes).u32() == 0);
}

TEST_CASE("a plane is resolved before a feature, and an extrusion direction is asked, through calls") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  const Json top = {{"type", "face"}, {"name", "box:1:zmax"}};
  const Json slot = {{"plane", top},
                     {"entities",
                      {{{"id", 1}, {"type", "point"}, {"x", 4.0}, {"y", -5.0}},
                       {{"id", 2}, {"type", "point"}, {"x", 6.0}, {"y", -5.0}},
                       {{"id", 3}, {"type", "point"}, {"x", 6.0}, {"y", 25.0}},
                       {{"id", 4}, {"type", "point"}, {"x", 4.0}, {"y", 25.0}},
                       {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}},
                       {{"id", 12}, {"type", "line"}, {"p1", 2}, {"p2", 3}},
                       {{"id", 13}, {"type", "line"}, {"p1", 3}, {"p2", 4}},
                       {{"id", 14}, {"type", "line"}, {"p1", 4}, {"p2", 1}}}},
                     {"constraints", Json::array()}};
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", slot}})["id"] == 2);

  const Json cut = {{"sketch", 2}, {"end", 3.0}, {"boolean", "subtract"}};
  const auto direction = call(session, "feature.direction", {{"doc", doc}, {"id", 0}, {"params", cut}});
  CHECK(direction == Json{{"direction", -1}, {"forward", false}, {"backward", true}});
  CHECK(call(session, "feature.add", {{"doc", doc}, {"type", "extrude"}, {"params", cut}})["error"]
            .get<std::string>()
            .find("nothing would be removed") != std::string::npos);
  REQUIRE(call(session, "feature.add",
               {{"doc", doc}, {"type", "extrude"}, {"params", {{"sketch", 2}, {"end", -3.0}, {"boolean", "subtract"}}}})["id"] == 3);
  CHECK(call(session, "doc.state", {{"doc", doc}})["stats"]["volume"].get<double>() == 6000.0 - 2.0 * 20.0 * 3.0);

  const auto before = call(session, "doc.plane", {{"doc", doc}, {"plane", top}, {"before", 2}});
  // The slot cut the face in two: its pieces still give its plane.
  CHECK(call(session, "doc.plane", {{"doc", doc}, {"plane", top}})["frame"] == before["frame"]);
  CHECK(before["plane"] == top);
  CHECK(before["frame"]["origin"] == Json::array({0.0, 0.0, 30.0}));
  CHECK(before["frame"]["y"] == Json::array({0.0, 1.0, 0.0}));
}

TEST_CASE("a solve reports redundant constraints apart from failed ones") {
  protocol::Session session("test");
  const Json sketch = {{"entities",
                        {{{"id", 1}, {"type", "point"}, {"x", 1.0}, {"y", 2.0}},
                         {{"id", 2}, {"type", "point"}, {"x", 30.0}, {"y", 5.0}},
                         {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}}}},
                       {"constraints",
                        {{{"id", 1}, {"type", "horizontal"}, {"refs", {11}}},
                         {{"id", 2}, {"type", "vdistance"}, {"refs", {1, 2}}, {"value", 0.0}}}}};
  const auto result = call(session, "sketch.solve", {{"sketch", sketch}});
  REQUIRE(result["solved"] == true);
  CHECK(result["dof"] == 3);
  CHECK(result["failed"].empty());
  CHECK(result["redundant"] == Json::array({1, 2}));
  CHECK(result["sketch"]["entities"][0]["y"] == result["sketch"]["entities"][1]["y"]);
}

TEST_CASE("the mesh of several bodies says where each body starts, and bodies are listed through calls") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  const Json second = {{"origin", {50.0, 0.0, 0.0}}, {"dx", 5.0}, {"dy", 5.0}, {"dz", 5.0}};
  CHECK(call(session, "feature.add", {{"doc", doc}, {"type", "block"}, {"params", second}})["id"] == 2);

  const auto response = tessellate(session, doc, protocol::Target::Solid);
  REQUIRE(response.status == 0);
  auto body = response.body();
  const auto faceRanges = body.array<std::uint32_t>();
  CHECK(faceRanges.size() == 36);
  CHECK(faceRanges[18] == 7);
  CHECK(body.array<std::uint32_t>().size() == 72);
  CHECK(body.array<float>().size() == 144);
  CHECK(body.array<float>().size() == 144);
  CHECK(body.array<std::uint32_t>().size() == 72);
  CHECK(body.array<float>().size() == 144);
  CHECK(body.array<std::uint32_t>() == std::vector<std::uint32_t>{1, 6, 1, 12, 7, 6, 13, 12});

  const auto bodies = call(session, "doc.bodies", {{"doc", doc}})["bodies"];
  REQUIRE(bodies.size() == 2);
  CHECK(bodies[1]["name"] == "2");
  CHECK(bodies[1]["firstFace"] == 7);
  CHECK(std::abs(bodies[1]["stats"]["volume"].get<double>() - 125.0) < 1e-9);
  const auto names = call(session, "doc.names", {{"doc", doc}});
  CHECK(names["faces"].size() == 12);
  CHECK(names["faces"][6].get<std::string>().starts_with("box:2:"));
  CHECK(names["bodies"][1]["firstEdge"] == 13);
  CHECK(names["vertices"].size() == 16);

  // The part as it was before the second block: one body.
  auto earlier = request(3, Opcode::TessellateBefore);
  earlier.u32(doc);
  earlier.u32(2);
  earlier.f64(0.1);
  const auto before = send(session, std::move(earlier));
  REQUIRE(before.status == 0);
  auto beforeBody = before.body();
  CHECK(beforeBody.array<std::uint32_t>().size() == 18);
  CHECK(call(session, "doc.names", {{"doc", doc}, {"before", 2}})["faces"].size() == 6);
  CHECK(call(session, "doc.bodies", {{"doc", doc}, {"before", 1}})["bodies"].empty());
  auto nothing = request(4, Opcode::TessellateBefore);
  nothing.u32(doc);
  nothing.u32(1);
  nothing.f64(0.1);
  const auto refused = send(session, std::move(nothing));
  CHECK(refused.status == 1);

  // STEP, STL and IGES carry every body.
  auto stl = request(5, Opcode::ExportStl);
  stl.u32(doc);
  stl.f64(0.1);
  stl.u32(1);
  stl.f64(0.0);
  stl.u32(0);
  const auto stlResponse = send(session, std::move(stl));
  REQUIRE(stlResponse.status == 0);
  auto stlBody = stlResponse.body();
  CHECK(stlBody.array<std::byte>().size() == 84 + 50 * 24);
  // Placed documents in place of the part: the second body moved 100 along x, the first left out.
  const auto smallestX = [](const std::vector<std::byte>& file) {
    float least = 1e30F;
    for (std::size_t at = 84; at + 50 <= file.size(); at += 50) {
      for (std::size_t corner = 0; corner < 3; ++corner) {
        float x = 0.0F;
        std::memcpy(&x, file.data() + at + 12 + corner * 12, 4);
        least = std::min(least, x);
      }
    }
    return least;
  };
  const auto exportOf = [&](std::uint32_t id, bool placed) {
    auto asked = request(id, Opcode::ExportStl);
    asked.u32(doc);
    asked.f64(0.1);
    asked.u32(1);
    asked.f64(0.0);
    asked.u32(placed ? 0 : 2);
    if (placed) {
      asked.u32(1);
      asked.u32(doc);
      for (const double value : {1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 100.0, 0.0, 0.0, 1.0}) {
        asked.f64(value);
      }
      asked.u32(1);
      asked.u32(1);
    }
    const auto answer = send(session, std::move(asked));
    REQUIRE(answer.status == 0);
    auto read = answer.body();
    return read.array<std::byte>();
  };
  const auto alone = exportOf(51, false);
  const auto moved = exportOf(52, true);
  CHECK(moved.size() == 84 + 50 * 12);
  CHECK(std::abs(smallestX(moved) - smallestX(alone) - 100.0F) < 1e-3F);
  auto iges = request(6, Opcode::ExportIges);
  iges.u32(doc);
  const auto igesResponse = send(session, std::move(iges));
  REQUIRE(igesResponse.status == 0);
  auto igesBody = igesResponse.body();
  CHECK(igesBody.array<char>().size() > 1000);
  auto step = request(7, Opcode::ExportStep);
  step.u32(doc);
  const auto stepResponse = send(session, std::move(step));
  REQUIRE(stepResponse.status == 0);
  auto stepBody = stepResponse.body();
  const auto text = stepBody.array<char>();
  const auto imported = call(session, "doc.create")["doc"].get<std::uint32_t>();
  CHECK(call(session, "feature.add",
             {{"doc", imported}, {"type", "importedBody"}, {"params", {{"content", std::string(text.begin(), text.end())}}}})["id"] == 1);
  CHECK(call(session, "doc.state", {{"doc", imported}})["stats"]["volume"].get<double>() > 6124.9);
}

TEST_CASE("expressions, history and measurements are driven through calls") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  CHECK(call(session, "expression.add", {{"doc", doc}, {"name", "r"}, {"formula", "1 + 1"}, {"unit", "length"}}).empty());
  CHECK(call(session, "feature.add", {{"doc", doc}, {"type", "edgeBlend"}, {"params", {{"edgeIds", {1}}, {"radius", "r"}}}})["id"] == 2);
  auto listed = call(session, "expression.list", {{"doc", doc}})["expressions"];
  REQUIRE(listed.size() == 1);
  CHECK(listed[0]["value"] == 2.0);
  CHECK(listed[0]["usedBy"]["features"] == Json::array({2}));
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"][1]["info"]["values"]["radius"] == 2.0);
  CHECK(call(session, "expression.update", {{"doc", doc}, {"name", "r"}, {"formula", "r"}})["error"].get<std::string>().find("circle") !=
        std::string::npos);
  CHECK(call(session, "expression.rename", {{"doc", doc}, {"name", "r"}, {"to", "radius"}})["followed"] == 0);
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"][1]["params"]["radius"] == "radius");
  CHECK(call(session, "expression.remove", {{"doc", doc}, {"name", "radius"}})["error"].get<std::string>().find("feature 2 (edgeBlend)") !=
        std::string::npos);
  CHECK(call(session, "expression.update", {{"doc", doc}, {"name", "radius"}, {"formula", "3"}}).empty());

  // A dimension given as a formula is solved with the expressions of the document.
  const Json sketch = {{"entities",
                        {{{"id", 1}, {"type", "point"}, {"x", 5.0}, {"y", 0.0}}, {{"id", 2}, {"type", "line"}, {"p1", 0}, {"p2", 1}}}},
                       {"constraints",
                        {{{"id", 1}, {"type", "horizontal"}, {"refs", {2}}}, {{"id", 2}, {"type", "length"}, {"refs", {2}}, {"value", "radius * 4"}}}}};
  const auto solved = call(session, "sketch.solve", {{"doc", doc}, {"sketch", sketch}});
  CHECK(solved["solved"] == true);
  CHECK(solved["sketch"]["entities"][0]["x"] == 12.0);
  CHECK(solved["sketch"]["constraints"][1]["value"] == "radius * 4");
  CHECK(call(session, "sketch.solve", {{"sketch", sketch}})["error"].get<std::string>().find("no expression named radius") != std::string::npos);

  CHECK(call(session, "feature.dependents", {{"doc", doc}, {"id", 1}})["dependents"] == Json::array({2}));
  CHECK(call(session, "feature.makeCurrent", {{"doc", doc}, {"id", 1}}).empty());
  auto state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["current"] == 1);
  CHECK(state["features"][1]["inactive"] == true);
  CHECK(state["stats"]["faces"] == 6);
  CHECK(call(session, "feature.add", {{"doc", doc}, {"type", "chamfer"}, {"params", {{"edgeIds", {5}}, {"distance", 1.0}}}})["id"] == 3);
  CHECK(call(session, "feature.makeCurrent", {{"doc", doc}, {"id", 0}}).empty());
  state = call(session, "doc.state", {{"doc", doc}});
  CHECK(state["features"][1]["id"] == 3);
  CHECK(call(session, "feature.reorder", {{"doc", doc}, {"id", 3}, {"after", 2}}).empty());
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"][2]["id"] == 3);
  CHECK(call(session, "feature.reorder", {{"doc", doc}, {"id", 3}, {"before", 1}})["error"] ==
        "feature 3 (chamfer) uses feature 1 (block) and cannot be placed before it");

  const auto distance = call(session, "measure.distance", {{"doc", doc}, {"a", {{"type", "face"}, {"name", "box:1:xmin"}}},
                                                           {"b", {{"type", "face"}, {"name", "box:1:xmax"}}}});
  CHECK(distance["distance"] == 10.0);
  CHECK(call(session, "measure.body", {{"doc", doc}, {"before", 2}, {"density", 1.0}})["mass"] == 6000.0);
  CHECK(call(session, "measure.area", {{"doc", doc}, {"entity", {{"type", "face"}, {"name", "box:1:zmin"}}}}).contains("area"));

  // The regions of a sketch are asked before choosing which to extrude.
  Json crossing = {{"plane", {{"type", "datum"}, {"name", "XY"}}}, {"constraints", Json::array()}};
  crossing["entities"] = {{{"id", 1}, {"type", "point"}, {"x", 0.0}, {"y", 0.0}}, {{"id", 2}, {"type", "point"}, {"x", 6.0}, {"y", 0.0}},
                          {{"id", 10}, {"type", "circle"}, {"center", 1}, {"radius", 5.0}},
                          {{"id", 20}, {"type", "circle"}, {"center", 2}, {"radius", 5.0}}};
  const auto sketchId = call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", crossing}})["id"];
  const auto regions = call(session, "sketch.regions", {{"doc", doc}, {"sketch", sketchId}})["regions"];
  REQUIRE(regions.size() == 3);
  CHECK(regions[1]["curves"] == Json::array({10, 20}));
  CHECK(call(session, "sketch.regions", {{"doc", doc}, {"sketch", sketchId}, {"curves", {10}}})["regions"].size() == 1);
}

TEST_CASE("the tool of a preview is meshed apart from the part, through its own target") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  const auto faces = [&](protocol::Target target) {
    const auto response = tessellate(session, doc, target);
    REQUIRE(response.status == 0);
    auto body = response.body();
    return body.array<std::uint32_t>().size() / 3;
  };
  CHECK(tessellate(session, doc, protocol::Target::PreviewTool).status == 1);

  const Json bore = {{"point", {5.0, 10.0, 0.0}}, {"diameter", 4.0}, {"height", 30.0}, {"boolean", "subtract"}};
  CHECK(call(session, "feature.preview", {{"doc", doc}, {"type", "cylinder"}, {"params", bore}}) == Json{{"toolBodies", 1}});
  CHECK(faces(protocol::Target::Solid) == 6);
  CHECK(faces(protocol::Target::Preview) == 7);
  CHECK(faces(protocol::Target::PreviewTool) == 3);

  // The tool mesh has its own ids and one body range, and lies where the bore will be.
  const auto response = tessellate(session, doc, protocol::Target::PreviewTool);
  auto body = response.body();
  body.array<std::uint32_t>();
  body.array<std::uint32_t>();
  const auto positions = body.array<float>();
  body.array<float>();
  body.array<std::uint32_t>();
  body.array<float>();
  CHECK(body.array<std::uint32_t>() == std::vector<std::uint32_t>{1, 3, 1, 3});
  REQUIRE(!positions.empty());
  for (std::size_t k = 0; k + 2 < positions.size(); k += 3) {
    CHECK(std::abs(positions[k] - 5.0F) < 2.001F);
    CHECK(std::abs(positions[k + 1] - 10.0F) < 2.001F);
    CHECK(positions[k + 2] > -0.001F);
    CHECK(positions[k + 2] < 30.001F);
  }

  // A feature without a tool says so; any change of the document drops the preview and its tool.
  const Json blend = {{"edgeIds", {1}}, {"radius", 2.0}};
  CHECK(call(session, "feature.preview", {{"doc", doc}, {"type", "edgeBlend"}, {"params", blend}}) == Json{{"toolBodies", 0}});
  auto refused = tessellate(session, doc, protocol::Target::PreviewTool);
  CHECK(refused.status == 1);
  CHECK(refused.body().string().find("no tool body") != std::string::npos);
  CHECK(call(session, "feature.preview", {{"doc", doc}, {"type", "cylinder"}, {"params", bore}})["toolBodies"] == 1);
  CHECK(call(session, "feature.add", {{"doc", doc}, {"type", "cylinder"}, {"params", bore}})["id"] == 2);
  CHECK(tessellate(session, doc, protocol::Target::PreviewTool).status == 1);
  auto unknown = request(2, Opcode::Tessellate);
  unknown.u32(doc);
  unknown.u32(7);
  unknown.f64(0.1);
  const auto answered = send(session, std::move(unknown));
  CHECK(answered.status == 1);
  CHECK(faces(protocol::Target::Solid) == 7);
}

TEST_CASE("a solve reports the status of points and curves unless it is told not to, and reads the sector of an angle") {
  protocol::Session session("test");
  Json sketch = {{"entities",
                  {{{"id", 1}, {"type", "point"}, {"x", 10.0}, {"y", 0.0}},
                   {{"id", 2}, {"type", "point"}, {"x", 8.0}, {"y", 6.0}},
                   {{"id", 10}, {"type", "line"}, {"p1", 0}, {"p2", 1}},
                   {{"id", 20}, {"type", "line"}, {"p1", 0}, {"p2", 2}}}},
                 {"constraints",
                  {{{"id", 1}, {"type", "fixed"}, {"refs", {1}}},
                   {{"id", 2}, {"type", "angle"}, {"refs", {10, 20}}, {"value", 120.0}, {"sector", {-1, 1}}, {"label", {3.0, 4.0}}}}}};
  auto result = call(session, "sketch.solve", {{"sketch", sketch}});
  REQUIRE(result["solved"] == true);
  CHECK(result["dof"] == 1);
  const auto& moved = result["sketch"]["entities"][1];
  CHECK(std::abs(std::atan2(moved["y"].get<double>(), moved["x"].get<double>()) - std::acos(0.5)) < 1e-7);
  CHECK(result["sketch"]["constraints"][1]["sector"] == Json::array({-1, 1}));
  CHECK(result["sketch"]["constraints"][1]["label"] == Json::array({3.0, 4.0}));
  REQUIRE(result["status"]["points"].size() == 2);
  CHECK(result["status"]["points"][0] == Json{{"id", 1}, {"dof", 0}, {"state", "fully"}});
  CHECK(result["status"]["points"][1]["dof"] == 1);
  CHECK(std::abs(result["status"]["points"][1]["direction"][0].get<double>() - 0.5) < 1e-7);
  CHECK(result["status"]["curves"] == Json::array({{{"id", 10}, {"constrained", true}, {"dof", 0}, {"state", "fully"}},
                                                   {{"id", 20}, {"constrained", false}, {"dof", 1}, {"state", "partially"}}}));

  result = call(session, "sketch.solve", {{"sketch", sketch}, {"status", false}});
  CHECK(result["solved"] == true);
  CHECK(!result.contains("status"));

  sketch["constraints"][1]["sector"] = {1};
  CHECK(call(session, "sketch.solve", {{"sketch", sketch}})["error"].get<std::string>().find("sector") != std::string::npos);
  sketch["constraints"][1]["sector"] = {1, 3};
  CHECK(call(session, "sketch.solve", {{"sketch", sketch}})["error"].get<std::string>().find("sector") != std::string::npos);
}

TEST_CASE("the documents of a session are saved together and restored under the same ids in another session") {
  protocol::Session first("test");
  const auto plain = createBlock(first);
  const auto blended = createBlock(first);
  call(first, "feature.add", {{"doc", blended}, {"type", "edgeBlend"}, {"params", {{"edgeIds", {1}}, {"radius", 2.0}}}});
  const auto volumeOf = [](protocol::Session& session, std::uint32_t doc) {
    return call(session, "doc.state", {{"doc", doc}})["stats"]["volume"].get<double>();
  };
  const double sharp = volumeOf(first, plain);
  const double rounded = volumeOf(first, blended);
  CHECK(rounded < sharp);

  const Json saved = call(first, "session.save", {{"history", true}});
  REQUIRE(saved["documents"].size() == 2);
  CHECK(saved["documents"][0]["doc"] == plain);
  CHECK(saved["documents"][1]["doc"] == blended);
  CHECK(saved["nextDocument"] == 3);
  CHECK(saved["documents"][1]["undo"].size() == 2);
  CHECK(saved["documents"][0]["content"] == call(first, "doc.save", {{"doc", plain}})["content"]);
  CHECK(!call(first, "session.save")["documents"][1].contains("undo"));

  protocol::Session second("test");
  const auto stale = createBlock(second);
  CHECK(call(second, "session.restore", saved)["documents"] == Json::array({plain, blended}));
  CHECK(volumeOf(second, plain) == sharp);
  CHECK(volumeOf(second, blended) == rounded);
  CHECK(stale == plain);
  CHECK(call(second, "doc.state", {{"doc", blended}})["canUndo"] == true);
  call(second, "doc.undo", {{"doc", blended}});
  CHECK(volumeOf(second, blended) == sharp);
  call(second, "doc.redo", {{"doc", blended}});
  CHECK(volumeOf(second, blended) == rounded);
  CHECK(call(second, "doc.create")["doc"] == 3);

  // Without the history the parts come back and undo has nothing to go to.
  protocol::Session third("test");
  call(third, "session.restore", call(first, "session.save"));
  CHECK(volumeOf(third, blended) == rounded);
  CHECK(call(third, "doc.state", {{"doc", blended}})["canUndo"] == false);

  // A save that cannot be read is refused whole: the session keeps what it had.
  Json broken = saved;
  broken["documents"][1]["content"] = "{}";
  CHECK(call(third, "session.restore", broken).contains("error"));
  broken = saved;
  broken["documents"][1]["doc"] = plain;
  CHECK(call(third, "session.restore", broken)["error"].get<std::string>().find("given twice") != std::string::npos);
  CHECK(volumeOf(third, blended) == rounded);
  CHECK(call(third, "session.restore", {{"documents", Json::array()}})["documents"].empty());
  CHECK(call(third, "doc.state", {{"doc", plain}}).contains("error"));
}

TEST_CASE("points, curves and datums are described and drawn through the protocol, and the work coordinate system is set through calls") {
  protocol::Session session("test");
  const auto doc = call(session, "doc.create")["doc"].get<std::uint32_t>();
  const auto add = [&](const char* type, Json params) {
    return call(session, "feature.add", {{"doc", doc}, {"type", type}, {"params", std::move(params)}});
  };
  CHECK(add("circle", {{"radius", 5.0}})["id"] == 1);
  CHECK(add("datumPlane", {{"plane", {{"type", "datum"}, {"name", "XY"}}}, {"distance", 4.0}})["id"] == 2);
  CHECK(add("point", {{"at", {1.0, 2.0, 3.0}}})["id"] == 3);

  const Json described = call(session, "doc.wireframe", {{"doc", doc}});
  REQUIRE(described["curves"].size() == 1);
  CHECK(described["curves"][0]["edges"][0]["id"] == 1073741825U);
  CHECK(!described["curves"][0]["edges"][0].contains("first"));
  CHECK(described["planes"].size() == 1);
  CHECK(described["points"][0]["ref"] == Json{{"type", "feature"}, {"id", 3}});
  CHECK(call(session, "doc.wireframe", {{"doc", doc}, {"before", 2}})["planes"].empty());

  const auto wireframe = [&](std::uint32_t target, std::uint32_t feature, double deflection) {
    auto out = request(3, Opcode::TessellateWireframe);
    out.u32(doc);
    out.u32(target);
    out.u32(feature);
    out.f64(deflection);
    return send(session, std::move(out));
  };
  {
    const auto response = wireframe(0, 0, 0.01);
    REQUIRE(response.status == 0);
    CHECK(response.bytes.size() % 4 == 0);
    auto body = response.body();
    const Json drawn = Json::parse(body.string());
    const auto positions = body.array<float>();
    const auto count = drawn["curves"][0]["edges"][0]["count"].get<std::size_t>();
    CHECK(drawn["curves"][0]["edges"][0]["first"] == 0);
    CHECK(count > 30);
    CHECK(positions.size() == count * 3);
    CHECK(std::abs(std::hypot(positions[0], positions[1]) - 5.0F) < 1e-4F);
  }
  {
    const auto response = wireframe(3, 3, 0.01);
    REQUIRE(response.status == 0);
    auto body = response.body();
    CHECK(Json::parse(body.string())["points"].empty());
  }
  CHECK(wireframe(1, 0, 0.01).status == 1);
  CHECK(wireframe(7, 0, 0.01).status == 1);
  CHECK(wireframe(0, 0, 0.0).status == 1);

  // A curve being defined is previewed with the part, without a body to show.
  const Json line = {{"points", {{0.0, 0.0, 0.0}, {0.0, 0.0, 9.0}}}};
  CHECK(call(session, "feature.preview", {{"doc", doc}, {"id", 0}, {"type", "line"}, {"params", line}})["toolBodies"] == 0);
  {
    const auto response = wireframe(1, 0, 0.01);
    REQUIRE(response.status == 0);
    auto body = response.body();
    const Json drawn = Json::parse(body.string());
    CHECK(drawn["curves"].size() == 2);
    CHECK(drawn["curves"][1]["type"] == "line");
    CHECK(body.array<float>().size() == (drawn["curves"][0]["edges"][0]["count"].get<std::size_t>() + 2) * 3);
  }
  CHECK(tessellate(session, doc, protocol::Target::Preview).status == 1);
  CHECK(call(session, "doc.wireframe", {{"doc", doc}})["curves"].size() == 1);
  call(session, "feature.clearPreview", {{"doc", doc}});
  CHECK(wireframe(1, 0, 0.01).status == 1);

  // References by id above the base designate edges of curves.
  const Json length = call(session, "measure.length", {{"doc", doc}, {"entity", {{"type", "edge"}, {"id", 1073741825U}}}});
  CHECK(std::abs(length["length"].get<double>() - 10.0 * std::acos(-1.0)) < 1e-9);
  const Json away = call(session, "measure.distance",
                         {{"doc", doc}, {"a", {{"type", "feature"}, {"id", 3}}}, {"b", {{"type", "feature"}, {"id", 2}}}});
  CHECK(std::abs(away["distance"].get<double>() - 1.0) < 1e-12);

  CHECK(call(session, "wcs.get", {{"doc", doc}})["wcs"]["origin"] == Json::array({0.0, 0.0, 0.0}));
  const Json moved = call(session, "wcs.set", {{"doc", doc}, {"origin", {{"type", "feature"}, {"id", 3}}}, {"rotation", {0.0, 0.0, 90.0}}});
  CHECK(moved["wcs"]["origin"] == Json::array({1.0, 2.0, 3.0}));
  CHECK(std::abs(moved["wcs"]["x"][1].get<double>() - 1.0) < 1e-12);
  CHECK(call(session, "doc.state", {{"doc", doc}})["wcs"] == moved["wcs"]);
  CHECK(add("point", {{"at", {1.0, 0.0, 0.0}}, {"relativeTo", "wcs"}})["id"] == 4);
  CHECK(call(session, "doc.wireframe", {{"doc", doc}})["points"][1]["at"] == Json::array({1.0, 3.0, 3.0}));
  CHECK(call(session, "wcs.set", {{"doc", doc}, {"csys", {{"type", "feature"}, {"id", 9}}}})["error"].get<std::string>().find("missing or suppressed") !=
        std::string::npos);
  call(session, "doc.undo", {{"doc", doc}});
  call(session, "doc.undo", {{"doc", doc}});
  CHECK(call(session, "wcs.get", {{"doc", doc}})["wcs"]["origin"] == Json::array({0.0, 0.0, 0.0}));

  // The documents of a session come back with their points, curves, datums and work coordinate system.
  call(session, "doc.redo", {{"doc", doc}});
  const Json saved = call(session, "session.save");
  protocol::Session other("test");
  call(other, "session.restore", saved);
  CHECK(call(other, "doc.wireframe", {{"doc", doc}}) == call(session, "doc.wireframe", {{"doc", doc}}));
  CHECK(call(other, "wcs.get", {{"doc", doc}})["wcs"]["origin"] == Json::array({1.0, 2.0, 3.0}));
}

TEST_CASE("a feature added after a given one is inserted there in one step, and the document reverts to a count of steps") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  const auto ids = [&] {
    std::vector<std::uint32_t> found;
    const Json state = call(session, "doc.state", {{"doc", doc}});
    for (const auto& feature : state["features"]) {
      found.push_back(feature["id"].get<std::uint32_t>());
    }
    return found;
  };
  const auto steps = [&] { return call(session, "doc.steps", {{"doc", doc}})["steps"].get<std::size_t>(); };
  const auto sketchOnTop = [](double x) {
    return Json{{"plane", {{"type", "face"}, {"name", "box:1:zmax"}}},
                {"entities",
                 {{{"id", 1}, {"type", "point"}, {"x", x}, {"y", 2.0}},
                  {{"id", 2}, {"type", "point"}, {"x", x + 2.0}, {"y", 2.0}},
                  {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}}}},
                {"constraints", Json::array()}};
  };
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", sketchOnTop(1.0)}})["id"] == 2);
  const std::size_t before = steps();

  const auto inserted = call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"after", 1}, {"params", sketchOnTop(5.0)}});
  REQUIRE(inserted.value("error", "").empty());
  CHECK(inserted["id"] == 3);
  CHECK(ids() == std::vector<std::uint32_t>{1, 3, 2});
  CHECK(call(session, "doc.state", {{"doc", doc}})["current"] == 0);
  CHECK(steps() == before + 1);

  call(session, "doc.undo", {{"doc", doc}});
  CHECK(ids() == std::vector<std::uint32_t>{1, 2});
  call(session, "doc.redo", {{"doc", doc}});
  CHECK(ids() == std::vector<std::uint32_t>{1, 3, 2});

  // Refused: nothing moves, no step recorded.
  CHECK(!call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"after", 42}, {"params", sketchOnTop(5.0)}}).value("error", "").empty());
  CHECK(ids() == std::vector<std::uint32_t>{1, 3, 2});
  CHECK(steps() == before + 1);

  // Reverting leaves no step behind for Undo to bring the feature back with.
  REQUIRE(call(session, "doc.revert", {{"doc", doc}, {"steps", before}}).value("error", "").empty());
  CHECK(ids() == std::vector<std::uint32_t>{1, 2});
  CHECK(steps() == before);
  call(session, "doc.undo", {{"doc", doc}});
  CHECK(ids() == std::vector<std::uint32_t>{1});
}

TEST_CASE("the steps made since a count are joined into one that Undo goes back by") {
  protocol::Session session("test");
  const auto doc = createBlock(session);
  const auto steps = [&] { return call(session, "doc.steps", {{"doc", doc}})["steps"].get<std::size_t>(); };
  const auto sketch = [](double x) {
    return Json{{"plane", {{"type", "face"}, {"name", "box:1:zmax"}}},
                {"entities", {{{"id", 1}, {"type", "point"}, {"x", x}, {"y", 2.0}}, {{"id", 2}, {"type", "point"}, {"x", x + 2.0}, {"y", 2.0}}, {{"id", 11}, {"type", "line"}, {"p1", 1}, {"p2", 2}}}},
                {"constraints", Json::array()}};
  };
  const std::size_t before = steps();
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", sketch(1.0)}}).value("error", "").empty());
  REQUIRE(call(session, "feature.add", {{"doc", doc}, {"type", "sketch"}, {"params", sketch(5.0)}}).value("error", "").empty());
  CHECK(steps() == before + 2);
  REQUIRE(call(session, "doc.join", {{"doc", doc}, {"steps", before}}).value("error", "").empty());
  CHECK(steps() == before + 1);
  call(session, "doc.undo", {{"doc", doc}});
  CHECK(steps() == before);
  CHECK(call(session, "doc.state", {{"doc", doc}})["features"].size() == 1);
}

TEST_CASE("TessellateParts gives the mesh of each document as Tessellate does, in one reply") {
  // Two sessions built alike: one meshes each part alone first, the other all
  // of them in one request, so neither reads a mesh the other one made.
  struct Parts {
    protocol::Session session{"test"};
    std::uint32_t block = 0;
    std::uint32_t empty = 0;
    std::uint32_t pin = 0;
    Parts() {
      block = createBlock(session);
      empty = call(session, "doc.create")["doc"].get<std::uint32_t>();
      pin = call(session, "doc.create")["doc"].get<std::uint32_t>();
      call(session, "feature.add",
           {{"doc", pin}, {"type", "cylinder"}, {"params", {{"point", {0.0, 0.0, 0.0}}, {"diameter", 6.0}, {"height", 15.0}}}});
    }
  };
  Parts alone;
  Parts together;

  const auto one = [&](std::uint32_t doc) {
    const auto reply = tessellate(alone.session, doc, protocol::Target::Solid);
    REQUIRE(reply.status == 0);
    return std::vector<std::byte>(reply.bytes.begin() + 8, reply.bytes.end());
  };
  const auto blockBytes = one(alone.block);
  const auto pinBytes = one(alone.pin);
  CHECK(pinBytes.size() > blockBytes.size());

  const auto parts = [&](std::uint32_t id, const std::vector<std::uint32_t>& docs, double linear, double angular) {
    auto out = request(id, Opcode::TessellateParts);
    out.u32(static_cast<std::uint32_t>(docs.size()));
    for (const auto doc : docs) {
      out.u32(doc);
    }
    out.f64(linear);
    out.f64(0.0);
    out.f64(angular);
    return send(together.session, std::move(out));
  };
  const auto batch = parts(3, {together.block, together.empty, together.pin, together.block}, 0.1, 0.5);
  REQUIRE(batch.status == 0);
  std::vector<std::byte> expected = blockBytes;
  expected.insert(expected.end(), std::size_t{7} * 4, std::byte{0});
  expected.insert(expected.end(), pinBytes.begin(), pinBytes.end());
  expected.insert(expected.end(), blockBytes.begin(), blockBytes.end());
  CHECK(std::vector<std::byte>(batch.bytes.begin() + 8, batch.bytes.end()) == expected);

  CHECK(parts(4, {999}, 0.1, 0.5).status == 1);
  CHECK(parts(5, {together.block}, 0.1, 0.0).status == 1);
  CHECK(parts(6, {together.block}, std::numeric_limits<double>::infinity(), 0.5).status == 1);
}
