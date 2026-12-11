// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include "stage_timing.hpp"

#include <unistd.h>

#include <Interface_Check.hxx>
#include <Interface_CheckIterator.hxx>
#include <Interface_Static.hxx>
#include <Message_ProgressIndicator.hxx>
#include <Message_ProgressScope.hxx>

#include <Quantity_Color.hxx>
#include <Quantity_ColorRGBA.hxx>
#include <BRep_Builder.hxx>
#include <NCollection_DataMap.hxx>
#include <TopExp.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS_Compound.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <IGESCAFControl_Reader.hxx>
#include <IGESControl_Controller.hxx>
#include <IGESData_GlobalSection.hxx>
#include <TCollection_HAsciiString.hxx>
#include <IGESData_IGESModel.hxx>
#include <TopExp_Explorer.hxx>
#include <OSD_Exception.hxx>
#include <OSD_Signal.hxx>
#include <Precision.hxx>
#include <STEPControl_Controller.hxx>
#include <TCollection_AsciiString.hxx>
#include <TDF_AttributeSequence.hxx>
#include <TDF_Label.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDF_Tool.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <Transfer_TransientProcess.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_GraphNode.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <XSControl_TransferReader.hxx>
#include <XSControl_WorkSession.hxx>

#include <atomic>
#include <mutex>
#include <cctype>
#include <exception>
#include <filesystem>
#include <set>
#include <system_error>
#include <thread>

namespace kernel {

std::atomic<bool> detail::partsAsStepText{false};

using namespace detail;

namespace {

std::string nameOf(const TDF_Label& label) {
  Handle(TDataStd_Name) name;
  if (!label.FindAttribute(TDataStd_Name::GetID(), name)) {
    return {};
  }
  // Converted to UTF-8.
  return TCollection_AsciiString(name->Get()).ToCString();
}

std::string entryOf(const TDF_Label& label) {
  TCollection_AsciiString entry;
  TDF_Tool::Entry(label, entry);
  return entry.ToCString();
}

// The surface colour of a label, else its generic one. A curve colour is the colour of edges, which a body
// does not show.
std::optional<StepLook> colourOf(const Handle(XCAFDoc_ColorTool) & colours, const TDF_Label& label) {
  Quantity_ColorRGBA colour;
  if (colours->GetColor(label, XCAFDoc_ColorSurf, colour) || colours->GetColor(label, XCAFDoc_ColorGen, colour)) {
    // The values the file writes, which `Quantity_TOC_RGB` gives back unconverted.
    double r = 0;
    double g = 0;
    double b = 0;
    colour.GetRGB().Values(r, g, b, Quantity_TOC_RGB);
    return StepLook{{r, g, b}, static_cast<double>(colour.Alpha())};
  }
  return std::nullopt;
}

bool sameLook(const StepLook& a, const StepLook& b) {
  return std::abs(a.alpha - b.alpha) < 1e-4 && std::abs(a.colour[0] - b.colour[0]) < 1e-4 && std::abs(a.colour[1] - b.colour[1]) < 1e-4 &&
         std::abs(a.colour[2] - b.colour[2]) < 1e-4;
}

bool differs(const StepLook& look, const std::optional<StepLook>& from) { return !from || !sameLook(look, *from); }

// A solid, or a closed shell: what refuses the file when it cannot be imported, where anything else is left out.
bool closedIn(const TopoDS_Shape& shape) {
  if (shape.IsNull()) {
    return false;
  }
  bool closed = TopExp_Explorer(shape, TopAbs_SOLID).More();
  for (TopExp_Explorer shell(shape, TopAbs_SHELL); shell.More() && !closed; shell.Next()) {
    closed = BRep_Tool::IsClosed(shell.Current());
  }
  return closed;
}

// The one product holding a solid that the products below `free` place, once and where it stands; nothing
// when they place none, several, one twice or one moved. Products of curves or sheets beside it are not parts.
std::optional<TDF_Label> soleSolidProduct(const TDF_LabelSequence& free) {
  std::optional<TDF_Label> found;
  std::size_t placed = 0;
  bool moved = false;
  const std::function<void(const TDF_Label&, const gp_Trsf&)> visit = [&](const TDF_Label& label, const gp_Trsf& at) {
    if (placed > 1) {
      return;
    }
    if (XCAFDoc_ShapeTool::IsAssembly(label)) {
      TDF_LabelSequence components;
      XCAFDoc_ShapeTool::GetComponents(label, components, Standard_False);
      for (Standard_Integer k = 1; k <= components.Length(); ++k) {
        TDF_Label referred;
        if (XCAFDoc_ShapeTool::GetReferredShape(components.Value(k), referred)) {
          visit(referred, at * XCAFDoc_ShapeTool::GetLocation(components.Value(k)).Transformation());
        }
      }
    } else if (closedIn(XCAFDoc_ShapeTool::GetShape(label))) {
      ++placed;
      found = label;
      bool identity = at.TranslationPart().Modulus() < Precision::Confusion();
      for (int row = 1; row <= 3 && identity; ++row) {
        for (int column = 1; column <= 3 && identity; ++column) {
          identity = std::abs(at.Value(row, column) - (row == column ? 1.0 : 0.0)) < 1e-12;
        }
      }
      moved = !identity;
    }
  };
  for (Standard_Integer k = 1; k <= free.Length(); ++k) {
    visit(free.Value(k), gp_Trsf());
  }
  if (placed != 1 || moved) {
    return std::nullopt;
  }
  return found;
}

class Walk {
 public:
  Walk(Handle(XCAFDoc_ShapeTool) shapes, Handle(XCAFDoc_ColorTool) colours) : shapes_(std::move(shapes)), colours_(std::move(colours)) {}

  // The index of the product, read on first sight; nothing when it holds no solid.
  std::optional<std::size_t> product(const TDF_Label& label) {
    const std::string entry = entryOf(label);
    if (const auto seen = seen_.find(entry); seen != seen_.end()) {
      return seen->second;
    }
    std::optional<std::size_t> index;
    StepProduct made;
    made.name = nameOf(label);
    if (XCAFDoc_ShapeTool::IsAssembly(label)) {
      made.assembly = true;
      TDF_LabelSequence components;
      XCAFDoc_ShapeTool::GetComponents(label, components, Standard_False);
      for (Standard_Integer k = 1; k <= components.Length(); ++k) {
        const TDF_Label& component = components.Value(k);
        TDF_Label referred;
        if (!XCAFDoc_ShapeTool::GetReferredShape(component, referred)) {
          continue;
        }
        const auto placed = product(referred);
        if (!placed) {
          continue;
        }
        const gp_Trsf trsf = XCAFDoc_ShapeTool::GetLocation(component).Transformation();
        if (std::abs(trsf.ScaleFactor() - 1.0) > 1e-9 || trsf.IsNegative()) {
          throw std::runtime_error("a component of " + (made.name.empty() ? std::string("the assembly") : made.name) +
                                   " is scaled or mirrored, which a component cannot be");
        }
        // Exporters name occurrences "NAUO" and a number, or nothing, which the reader writes "=>" and the entry
        // of the product: the component then takes the name of its part.
        std::string instance = nameOf(component);
        const bool numbered = instance.starts_with("NAUO") && instance.size() > 4 &&
                              std::all_of(instance.begin() + 4, instance.end(), [](unsigned char c) { return std::isdigit(c) != 0; });
        if (numbered || instance.starts_with("=>") || instance.find_first_not_of(' ') == std::string::npos) {
          instance.clear();
        }
        StepProduct::Component one{*placed, {}, std::move(instance), colourOf(colours_, component)};
        if (!one.colour) {
          if (const auto given = inContext().find(entryOf(component)); given != inContext().end()) {
            one.colour = given->second;
          }
        }
        // The writer repeats the colours of a part in the context of each of its occurrences: an occurrence that
        // only repeats them has no colour of its own.
        if (const StepProduct& referred = products_[*placed]; one.colour && !referred.assembly && !referred.colours.empty() &&
                                                              std::all_of(referred.colours.begin(), referred.colours.end(), [&](const auto& look) {
                                                                return look && one.colour && sameLook(*look, *one.colour);
                                                              })) {
          one.colour.reset();
        }
        for (std::size_t column = 0; column < 4; ++column) {
          for (std::size_t row = 0; row < 3; ++row) {
            one.matrix[column * 4 + row] = trsf.Value(static_cast<int>(row) + 1, static_cast<int>(column) + 1);
          }
        }
        one.matrix[15] = 1.0;
        made.components.push_back(std::move(one));
      }
      if (!made.components.empty()) {
        index = products_.size();
        products_.push_back(std::move(made));
      }
    } else if (auto read = part({label})) {
      read->name = std::move(made.name);
      index = products_.size();
      products_.push_back(std::move(*read));
    }
    if (!index) {
      ++empty_;
    }
    seen_[entry] = index;
    return index;
  }

  // A part made of the shapes of `labels`, products that are not assemblies, with the colours the file
  // gives them; nothing when they hold no solid.
  std::optional<StepProduct> part(const std::vector<TDF_Label>& labels) {
    TopoDS_Shape shape;
    if (labels.size() == 1) {
      shape = XCAFDoc_ShapeTool::GetShape(labels.front());
    } else {
      TopoDS_Compound all;
      BRep_Builder builder;
      builder.MakeCompound(all);
      for (const TDF_Label& label : labels) {
        if (const TopoDS_Shape one = XCAFDoc_ShapeTool::GetShape(label); !one.IsNull()) {
          builder.Add(all, one);
        }
      }
      shape = all;
    }
    if (shape.IsNull()) {
      return std::nullopt;
    }
    StepProduct made;
    std::vector<TopoDS_Shape> pieces;
    try {
      const auto ready = labels.size() == 1 ? ready_.find(entryOf(labels.front())) : ready_.end();
      if (ready != ready_.end()) {
        if (ready->second.failed) {
          std::rethrow_exception(ready->second.failed);
        }
        pieces = std::move(ready->second.made.pieces);
        std::vector<std::string>& contents = ready->second.made.contents;
        if (contents.size() == 1) {
          made.content = std::move(contents.front());
        } else {
          made.pieces = std::move(contents);
        }
        held_.push_back(std::move(ready->second.made.held));
      } else {
        // Not through `stepWritable`: once the file is opened again, the text must read back to the
        // faces `holdImport` names here, one for one.
        {
          const timing::Stage rewrite("step.rewrite");
          made.content = stepText(shape);
        }
        const timing::Stage hold("step.pieces");
        HeldImport read = holdImport(shape, made.content);
        pieces = std::move(read.pieces);
        held_.push_back(std::move(read.held));
      }
    } catch (const std::runtime_error&) {
      // A product of reference geometry or open surfaces is not a part: what holds it goes on. A solid,
      // or a closed shell, that cannot be imported refuses the file.
      if (closedIn(shape)) {
        throw;
      }
      return std::nullopt;
    }
    const timing::Stage coloured("step.colours");
    // The sub-shape labels of every product, each looked up once: `FindSubShape` for each face of a part
    // of thousands of faces would search them again for every face.
    NCollection_DataMap<TopoDS_Shape, TDF_Label, TopTools_ShapeMapHasher> subs;
    NCollection_DataMap<TopoDS_Shape, std::size_t, TopTools_ShapeMapHasher> owners;
    std::vector<std::optional<StepLook>> wholes;
    for (std::size_t k = 0; k < labels.size(); ++k) {
      wholes.push_back(colourOf(colours_, labels[k]));
      TDF_LabelSequence found;
      XCAFDoc_ShapeTool::GetSubShapes(labels[k], found);
      for (Standard_Integer n = 1; n <= found.Length(); ++n) {
        if (const TopoDS_Shape sub = XCAFDoc_ShapeTool::GetShape(found.Value(n)); !sub.IsNull()) {
          subs.Bind(sub, found.Value(n));
        }
      }
      if (labels.size() > 1) {
        TopTools_IndexedMapOfShape faces;
        TopExp::MapShapes(XCAFDoc_ShapeTool::GetShape(labels[k]), TopAbs_FACE, faces);
        for (int n = 1; n <= faces.Extent(); ++n) {
          owners.Bind(faces(n), k);
        }
      }
    }
    const auto lookOf = [&](const TopoDS_Shape& sub) -> std::optional<StepLook> {
      const TDF_Label* found = subs.Seek(sub);
      return found != nullptr ? colourOf(colours_, *found) : std::nullopt;
    };
    for (const TopoDS_Shape& piece : pieces) {
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(piece, TopAbs_FACE, faces);
      std::size_t owner = 0;
      if (const std::size_t* found = faces.Extent() > 0 ? owners.Seek(faces(1)) : nullptr) {
        owner = *found;
      }
      const auto own = lookOf(piece);
      std::optional<StepLook> solid = own ? own : wholes[owner];
      std::vector<std::optional<StepLook>> looks;
      looks.reserve(static_cast<std::size_t>(faces.Extent()));
      for (int rank = 1; rank <= faces.Extent(); ++rank) {
        looks.push_back(subs.IsEmpty() ? std::nullopt : lookOf(faces(rank)));
      }
      // Faces all of one colour on a solid that has none: that colour is the solid's.
      if (!solid && !looks.empty() && looks.front() &&
          std::all_of(looks.begin(), looks.end(), [&](const auto& look) { return look && sameLook(*look, *looks.front()); })) {
        solid = looks.front();
      }
      made.colours.push_back(solid);
      const TDF_Label* item = subs.Seek(piece);
      made.solidNames.push_back(item != nullptr ? nameOf(*item) : std::string());
      made.faceCounts.push_back(static_cast<std::size_t>(faces.Extent()));
      std::map<std::size_t, StepLook> ownFaces;
      for (std::size_t rank = 1; rank <= looks.size(); ++rank) {
        if (const auto& look = looks[rank - 1]; look && differs(*look, solid)) {
          ownFaces.emplace(rank, *look);
        }
      }
      made.faceColours.push_back(std::move(ownFaces));
    }
    pieces_ = std::move(pieces);
    return made;
  }

  // Each part below `free` read into pieces and its content written, once, on several threads: what
  // `part` then takes for it. A failure is kept for `part`, which decides whether it refuses the file.
  void prepare(const TDF_LabelSequence& free) {
    std::vector<std::pair<std::string, TopoDS_Shape>> parts;
    std::set<std::string> seen;
    const std::function<void(const TDF_Label&)> visit = [&](const TDF_Label& label) {
      std::string entry = entryOf(label);
      if (!seen.insert(entry).second) {
        return;
      }
      if (XCAFDoc_ShapeTool::IsAssembly(label)) {
        TDF_LabelSequence components;
        XCAFDoc_ShapeTool::GetComponents(label, components, Standard_False);
        for (Standard_Integer k = 1; k <= components.Length(); ++k) {
          TDF_Label referred;
          if (XCAFDoc_ShapeTool::GetReferredShape(components.Value(k), referred)) {
            visit(referred);
          }
        }
      } else if (TopoDS_Shape shape = XCAFDoc_ShapeTool::GetShape(label); !shape.IsNull()) {
        parts.emplace_back(std::move(entry), std::move(shape));
      }
    };
    for (Standard_Integer k = 1; k <= free.Length(); ++k) {
      visit(free.Value(k));
    }
    // The heaviest first: the last part a thread starts is a light one.
    std::vector<std::pair<int, std::size_t>> order;
    for (std::size_t k = 0; k < parts.size(); ++k) {
      TopTools_IndexedMapOfShape faces;
      TopExp::MapShapes(parts[k].second, TopAbs_FACE, faces);
      order.emplace_back(-faces.Extent(), k);
    }
    std::sort(order.begin(), order.end());
    std::vector<Ready> made(parts.size());
    std::atomic<std::size_t> next{0};
    const auto work = [&] {
      const timing::Quiet quiet;
      for (std::size_t at = next++; at < order.size(); at = next++) {
        const std::size_t k = order[at].second;
        try {
          made[k].made = ownImport(parts[k].second);
        } catch (...) {
          made[k].failed = std::current_exception();
        }
      }
    };
    const timing::Stage pieces("step.pieces");
    std::vector<std::thread> threads;
    for (std::size_t n = 1; n < std::min(workerThreads(), parts.size()); ++n) {
      try {
        threads.emplace_back(work);
      } catch (const std::system_error&) {
        // The threads already started do the work.
        break;
      }
    }
    work();
    for (std::thread& thread : threads) {
      thread.join();
    }
    for (std::size_t k = 0; k < parts.size(); ++k) {
      ready_.emplace(std::move(parts[k].first), std::move(made[k]));
    }
  }

  StepAssembly finish(std::size_t root) {
    // The root first; the others keep their order.
    std::vector<std::size_t> order{root};
    for (std::size_t k = 0; k < products_.size(); ++k) {
      if (k != root) {
        order.push_back(k);
      }
    }
    std::vector<std::size_t> at(products_.size());
    for (std::size_t k = 0; k < order.size(); ++k) {
      at[order[k]] = k;
    }
    StepAssembly result;
    for (const std::size_t k : order) {
      result.products.push_back(std::move(products_[k]));
      for (StepProduct::Component& component : result.products.back().components) {
        component.product = at[component.product];
      }
    }
    result.empty = empty_;
    result.held = std::make_shared<std::vector<std::shared_ptr<const void>>>(std::move(held_));
    return result;
  }

  // The pieces of the part read last, as `importStep` numbers their faces and edges.
  const std::vector<TopoDS_Shape>& pieces() const { return pieces_; }

  std::size_t add(StepProduct product) {
    products_.push_back(std::move(product));
    return products_.size() - 1;
  }

 private:
  // The colours the file gives to occurrences in a context, by the entry of the deepest component of the
  // context, read once. Asking the library for the colour of each occurrence instead finds it by walking every
  // user of its part, which is quadratic in the occurrences of a part. A product keeps one colour per
  // component, so a colour is only taken where every product between the top of the context and that
  // component has one user: elsewhere it would colour the other occurrences too.
  const std::map<std::string, StepLook>& inContext() {
    if (!inContext_) {
      std::map<std::string, StepLook> found;
      TDF_LabelSequence all;
      shapes_->GetShapes(all);
      for (Standard_Integer k = 1; k <= all.Length(); ++k) {
        TDF_LabelSequence components;
        XCAFDoc_ShapeTool::GetComponents(all.Value(k), components, Standard_False);
        for (Standard_Integer c = 1; c <= components.Length(); ++c) {
          TDF_AttributeSequence held;
          XCAFDoc_ShapeTool::GetAllComponentSHUO(components.Value(c), held);
          for (Standard_Integer h = 1; h <= held.Length(); ++h) {
            Handle(XCAFDoc_GraphNode) node = Handle(XCAFDoc_GraphNode)::DownCast(held.Value(h));
            if (node.IsNull()) {
              continue;
            }
            const TDF_Label coloured = node->Label();
            TDF_Label deepest = components.Value(c);
            bool alone = true;
            while (alone && node->NbChildren() == 1) {
              TDF_Label referred;
              TDF_LabelSequence users;
              alone = XCAFDoc_ShapeTool::GetReferredShape(deepest, referred) && XCAFDoc_ShapeTool::GetUsers(referred, users, Standard_False) == 1;
              node = node->GetChild(1);
              deepest = node->Label().Father();
            }
            if (const std::optional<StepLook> look = colourOf(colours_, coloured); look && alone && node->NbChildren() == 0 && deepest != components.Value(c)) {
              found.emplace(entryOf(deepest), *look);
            }
          }
        }
      }
      inContext_ = std::move(found);
    }
    return *inContext_;
  }

  Handle(XCAFDoc_ShapeTool) shapes_;
  Handle(XCAFDoc_ColorTool) colours_;
  std::map<std::string, std::optional<std::size_t>> seen_;
  std::optional<std::map<std::string, StepLook>> inContext_;
  std::vector<StepProduct> products_;
  std::vector<std::shared_ptr<const void>> held_;
  std::vector<TopoDS_Shape> pieces_;
  std::size_t empty_ = 0;
  struct Ready {
    OwnImport made;
    std::exception_ptr failed;
  };
  std::map<std::string, Ready> ready_;
};

}  // namespace

std::string stepLengthUnit(std::string_view content) {
  // An inch is a CONVERSION_BASED_UNIT named INCH (any case); a degree is one too, so the name is read.
  constexpr std::string_view unit = "CONVERSION_BASED_UNIT";
  for (std::size_t at = content.find(unit); at != std::string_view::npos; at = content.find(unit, at + unit.size())) {
    std::string name;
    for (std::size_t k = at + unit.size(); k < content.size() && name.size() < 6 && content[k] != ','; ++k) {
      if (std::isalpha(static_cast<unsigned char>(content[k])) != 0) {
        name += static_cast<char>(std::toupper(static_cast<unsigned char>(content[k])));
      }
    }
    if (name == "INCH" || name == "INCHES") {
      return "in";
    }
  }
  return "mm";
}

namespace {

// Hands the position of the transfer to a callback; never asks it to stop. The callback belongs to the thread
// that built the indicator: a report from any other is ignored.
class TransferProgress : public Message_ProgressIndicator {
 public:
  explicit TransferProgress(std::function<void(double)> report) : report_(std::move(report)), owner_(std::this_thread::get_id()) {}

 protected:
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {
    if (std::this_thread::get_id() == owner_) {
      report_(GetPosition());
    }
  }

 private:
  std::function<void(double)> report_;
  std::thread::id owner_;
};

}  // namespace

namespace {

// The semantic PMI records of a STEP text, as its instances name them: dimensions, datum features and
// geometric tolerances, a tolerance on a dimension not counted apart. An instance is "#<n>=" after the
// start, a ';' or white space.
std::size_t semanticPmiIn(std::string_view content) {
  std::size_t count = 0;
  for (std::size_t at = content.find('#'); at != std::string_view::npos; at = content.find('#', at + 1)) {
    if (at > 0 && content[at - 1] != ';' && std::isspace(static_cast<unsigned char>(content[at - 1])) == 0) {
      continue;
    }
    std::size_t next = at + 1;
    while (next < content.size() && std::isdigit(static_cast<unsigned char>(content[next])) != 0) {
      ++next;
    }
    next = content.find_first_not_of(' ', next);
    if (next == at + 1 || next == std::string_view::npos || content[next] != '=') {
      continue;
    }
    const std::size_t name = content.find_first_not_of(" (\r\n", next + 1);
    if (name == std::string_view::npos) {
      break;
    }
    const std::size_t end = content.find_first_of("( \r\n", name);
    const std::string_view type = content.substr(name, end == std::string_view::npos ? std::string_view::npos : end - name);
    if (type.starts_with("DIMENSIONAL_SIZE") || type.starts_with("DIMENSIONAL_LOCATION") || type == "DATUM_FEATURE" ||
        (type.ends_with("_TOLERANCE") && type != "PLUS_MINUS_TOLERANCE")) {
      ++count;
    }
  }
  return count;
}

// A library error raised while the reader transferred a file whose PMI it was reading.
struct PmiTransferFailure : std::runtime_error {
  using std::runtime_error::runtime_error;
};

std::optional<StepAssembly> readStepAssemblyWith(const std::string& content, std::string& why, const std::function<void(double)>& progress, bool readPmi,
                                                 std::size_t semantic);

}  // namespace

std::optional<StepAssembly> readStepAssembly(const std::string& content, std::string& why, const std::function<void(double)>& progress) {
  std::size_t semantic = 0;
  {
    const timing::Stage scanning("step.scan");
    semantic = semanticPmiIn(content);
  }
  try {
    return readStepAssemblyWith(content, why, progress, true, semantic);
  } catch (const PmiTransferFailure&) {
    // The library's PMI reader fails on some annotations it cannot place (a leader on a degenerate
    // plane): the shapes are read again without the PMI, which are then counted as skipped. A fault or a
    // refusal of the engine is not retried.
    return readStepAssemblyWith(content, why, progress, false, semantic);
  }
}

std::string igesLengthUnit(int flag, std::string_view name) {
  // Flag 3 gives the unit by name, which the file spells INCH, INCHES or IN in any case.
  std::string upper;
  for (const char c : name) {
    if (std::isalpha(static_cast<unsigned char>(c)) != 0) {
      upper += static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    }
  }
  return flag == 1 || (flag == 3 && (upper == "INCH" || upper == "INCHES" || upper == "IN")) ? "in" : "mm";
}

StepAssembly readIges(const std::string& content, std::string& units, const std::function<void(double)>& progress) {
  static std::atomic<unsigned> counter{0};
  const auto file = std::filesystem::temp_directory_path() / ("kernel-" + std::to_string(::getpid()) + "-i" + std::to_string(counter++) + ".igs");
  {
    std::ofstream out(file, std::ios::binary);
    out << content;
    out.close();
    if (!out) {
      std::error_code ignored;
      std::filesystem::remove(file, ignored);
      throw std::runtime_error("the IGES file could not be written to the temporary folder: the disk may be full");
    }
  }
  const Handle(XCAFApp_Application) application = XCAFApp_Application::GetApplication();
  Handle(TDocStd_Document) document;
  application->NewDocument("BinXCAF", document);
  const auto close = [&] {
    std::filesystem::remove(file);
    closeXcaf(document);
  };
  try {
    StepAssembly result = guarded("importIges", [&] {
      IGESControl_Controller::Init();
      std::optional<IGESCAFControl_Reader> reader(std::in_place);
      reader->SetColorMode(Standard_True);
      reader->SetNameMode(Standard_True);
      reader->SetLayerMode(Standard_False);
      if (reader->ReadFile(file.string().c_str()) != IFSelect_RetDone || reader->IGESModel().IsNull()) {
        throw std::runtime_error("this is not an IGES file that can be read");
      }
      // The reader converts every length to millimetres; the unit is the one the part is shown in.
      const IGESData_GlobalSection& section = reader->IGESModel()->GlobalSection();
      units = igesLengthUnit(section.UnitFlag(), section.UnitName().IsNull() ? std::string_view() : std::string_view(section.UnitName()->ToCString()));
      bool transferred = false;
      if (progress) {
        const Handle(TransferProgress) indicator = new TransferProgress(progress);
        transferred = reader->Transfer(document, indicator->Start());
      } else {
        transferred = reader->Transfer(document);
      }
      if (!transferred) {
        throw std::runtime_error("the IGES file contains no shape that can be read");
      }
      reader.reset();
      const Handle(XCAFDoc_ShapeTool) shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
      Walk walk(shapes, XCAFDoc_DocumentTool::ColorTool(document->Main()));
      TDF_LabelSequence free;
      shapes->GetFreeShapes(free);
      std::vector<TDF_Label> labels;
      bool faces = false;
      bool edges = false;
      for (Standard_Integer k = 1; k <= free.Length(); ++k) {
        labels.push_back(free.Value(k));
        const TopoDS_Shape shape = XCAFDoc_ShapeTool::GetShape(free.Value(k));
        faces = faces || (!shape.IsNull() && TopExp_Explorer(shape, TopAbs_FACE).More());
        edges = edges || (!shape.IsNull() && TopExp_Explorer(shape, TopAbs_EDGE).More());
      }
      auto only = labels.empty() ? std::nullopt : walk.part(labels);
      if (!only) {
        throw std::runtime_error(faces   ? "the IGES file contains no solid: its faces do not close into a volume"
                                 : edges ? "the IGES file contains no solid: it holds only curves"
                                         : "the IGES file contains no solid");
      }
      only->name = labels.size() == 1 ? nameOf(labels.front()) : std::string();
      StepAssembly one = walk.finish(walk.add(std::move(*only)));
      one.single = true;
      return one;
    });
    close();
    return result;
  } catch (...) {
    close();
    throw;
  }
}

namespace {

std::optional<StepAssembly> readStepAssemblyWith(const std::string& content, std::string& why, const std::function<void(double)>& progress, bool readPmi,
                                                 std::size_t semantic) {
  why.clear();
  std::optional<timing::Stage> scanning(std::in_place, "step.scan");
  // Refused by the plain reader, which says why.
  if (tessellatedOnly(content)) {
    return std::nullopt;
  }
  // Only an assembly links products by this entity: a file without it is read through XCAF only when it
  // gives colours, which the plain reader leaves.
  // A colour the writer has a name for (red, blue...) is written by that name, not as RGB values.
  const bool coloured = content.find("COLOUR_RGB") != std::string::npos || content.find("DRAUGHTING_PRE_DEFINED_COLOUR") != std::string::npos;
  const bool structured = content.find("NEXT_ASSEMBLY_USAGE_OCCURRENCE") != std::string::npos;
  // Semantic PMI: dimensions, datum features and geometric tolerances, all of whose entities hold these words.
  // DIMENSIONAL_EXPONENTS defines units, not PMI: a file it alone marks would read its annotations' presentation for nothing.
  const bool marked = semantic > 0;
  const bool annotated = readPmi && marked;
  const bool named = !structured && namesSolids(content);
  if (!structured && !coloured && !marked && !named) {
    return std::nullopt;
  }
  scanning.reset();
  static std::atomic<unsigned> counter{0};
  const auto file = std::filesystem::temp_directory_path() / ("kernel-" + std::to_string(::getpid()) + "-a" + std::to_string(counter++) + ".step");
  {
    const timing::Stage tempFile("step.tempfile");
    std::ofstream(file, std::ios::binary) << content;
  }
  const Handle(XCAFApp_Application) application = XCAFApp_Application::GetApplication();
  Handle(TDocStd_Document) document;
  application->NewDocument("BinXCAF", document);
  const auto close = [&] {
    const timing::Stage closing("step.close");
    std::filesystem::remove(file);
    closeXcaf(document);
  };
  try {
    std::optional<StepAssembly> result = guarded("importStep", [&]() -> std::optional<StepAssembly> {
      // The reader holds the file's entities, several times the size of its text: it is let go once its
      // shapes, names and colours are in the document.
      std::optional<STEPCAFControl_Reader> reader(std::in_place);
      stepReaderSettings();
      reader->SetColorMode(Standard_True);
      reader->SetNameMode(Standard_True);
      reader->SetLayerMode(Standard_False);
      reader->SetPropsMode(Standard_False);
      reader->SetSHUOMode(Standard_True);
      reader->SetGDTMode(annotated);
      {
        const timing::Stage read("step.read");
        if (reader->ReadFile(file.string().c_str()) != IFSelect_RetDone) {
          throw std::runtime_error("this is not a STEP file that can be read");
        }
      }
      // The file may still read as one part, as it did before assemblies were read.
      bool transferred = false;
      {
        const timing::Stage transfer("step.transfer");
        try {
          if (progress) {
            const Handle(TransferProgress) indicator = new TransferProgress(progress);
            transferred = reader->Transfer(document, indicator->Start());
          } else {
            transferred = reader->Transfer(document);
          }
        } catch (const OSD_Signal&) {
          throw;
        } catch (const OSD_Exception&) {
          throw;
        } catch (const Standard_Failure& failure) {
          if (!annotated) {
            throw;
          }
          throw PmiTransferFailure(std::string("importStep: ") + failure.GetMessageString());
        }
      }
      if (!transferred) {
        if (!structured) {
          return std::nullopt;
        }
        why = "the reader transferred no shape of its " + std::to_string(reader->ChangeReader().NbRootsForTransfer()) + " roots";
        const Interface_CheckIterator fails = reader->ChangeReader().WS()->TransferReader()->TransientProcess()->CheckList(Standard_True);
        for (fails.Start(); fails.More(); fails.Next()) {
          if (fails.Value()->NbFails() > 0) {
            why += std::string(": ") + fails.Value()->CFail(1);
            break;
          }
        }
        return std::nullopt;
      }
      {
        const timing::Stage release("step.release");
        reader.reset();
      }
      Walk walk(XCAFDoc_DocumentTool::ShapeTool(document->Main()), XCAFDoc_DocumentTool::ColorTool(document->Main()));
      TDF_LabelSequence free;
      XCAFDoc_DocumentTool::ShapeTool(document->Main())->GetFreeShapes(free);
      bool assembly = false;
      for (Standard_Integer k = 1; k <= free.Length(); ++k) {
        assembly = assembly || XCAFDoc_ShapeTool::IsAssembly(free.Value(k));
      }
      // An assembly that places one part once where it stands, beside products of no solid, is that part.
      const std::optional<TDF_Label> sole = assembly ? soleSolidProduct(free) : std::nullopt;
      // A product with no assembly, or products side by side as older files write a part of several bodies,
      // are one part.
      if (sole || (!assembly && (coloured || marked || named) && free.Length() >= 1)) {
        std::vector<TDF_Label> labels;
        if (sole) {
          labels.push_back(*sole);
        } else {
          for (Standard_Integer k = 1; k <= free.Length(); ++k) {
            labels.push_back(free.Value(k));
          }
        }
        auto only = walk.part(labels);
        if (!only) {
          return std::nullopt;
        }
        only->name = nameOf(labels.front());
        if (only->name.empty() && sole) {
          only->name = nameOf(free.Value(1));
        }
        std::size_t skipped = readPmi ? 0 : semantic;
        std::vector<StepPmi> pmi = annotated ? readStepPmi(document, walk.pieces(), skipped) : std::vector<StepPmi>{};
        StepAssembly one = walk.finish(walk.add(std::move(*only)));
        one.pmi = std::move(pmi);
        one.pmiSkipped = skipped;
        // A file that gives no colour or name to its solids and holds no PMI is imported as it was before: its own text, whole.
        // The part an assembly places alone is its own text, without the products left out.
        const StepProduct& part = one.products.front();
        const bool gives = std::any_of(part.colours.begin(), part.colours.end(), [](const auto& look) { return look.has_value(); }) ||
                           std::any_of(part.faceColours.begin(), part.faceColours.end(), [](const auto& faces) { return !faces.empty(); }) ||
                           (named && std::any_of(part.solidNames.begin(), part.solidNames.end(), [](const std::string& name) { return name.find_first_not_of(' ') != std::string::npos; }));
        if (!sole && !gives && one.pmi.empty() && one.pmiSkipped == 0) {
          return std::nullopt;
        }
        one.single = true;
        return one;
      }
      if (!assembly) {
        if (!structured) {
          return std::nullopt;
        }
        why = "none of its " + std::to_string(free.Length()) + " top-level products holds others";
        return std::nullopt;
      }
      if (!partsAsStepText) {
        walk.prepare(free);
      }
      std::vector<std::size_t> roots;
      const timing::Stage walking("step.walk");
      for (Standard_Integer k = 1; k <= free.Length(); ++k) {
        if (const auto root = walk.product(free.Value(k))) {
          roots.push_back(*root);
        }
      }
      if (roots.empty()) {
        throw std::runtime_error("the STEP file contains no solid");
      }
      // The PMI of an assembly's parts is not read: each is counted.
      const std::size_t notRead = annotated ? countStepPmi(document) : readPmi ? 0 : semantic;
      if (roots.size() == 1) {
        StepAssembly one = walk.finish(roots.front());
        one.pmiSkipped = notRead;
        return one;
      }
      // Several free products are held by an assembly of their own, unnamed, each where it is.
      StepProduct top;
      top.assembly = true;
      for (const std::size_t root : roots) {
        StepProduct::Component one{root, {}, {}};
        one.matrix = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        top.components.push_back(std::move(one));
      }
      StepAssembly all = walk.finish(walk.add(std::move(top)));
      all.pmiSkipped = notRead;
      return all;
    });
    close();
    return result;
  } catch (...) {
    close();
    throw;
  }
}

}  // namespace

void detail::stepReaderSettings() {
  static std::once_flag once;
  std::call_once(once, [] {
    STEPControl_Controller::Init();
    // Off by default: the names of the solids of a part's representation, given to their sub-shape labels.
    Interface_Static::SetIVal("read.stepcaf.subshapes.name", 1);
    Interface_Static::SetIVal("read.step.tessellated", 0);
  });
}

}  // namespace kernel
