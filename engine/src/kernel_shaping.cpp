// SPDX-FileCopyrightText: 2026 Monge3D contributors
// SPDX-License-Identifier: AGPL-3.0-or-later
#include "kernel_internal.hpp"
#include "kernel/interruption.hpp"

#include <BRepBuilderAPI_MakeSolid.hxx>
#include <BRepLib.hxx>
#include <BRepTools.hxx>
#include <BRepTools_Modification.hxx>
#include <BRepTools_Modifier.hxx>
#include <BRepTopAdaptor_FClass2d.hxx>
#include <BSplCLib.hxx>
#include <Geom_BSplineCurve.hxx>
#include <ShapeBuild_ReShape.hxx>
#include <ShapeFix_Shape.hxx>
#include <TColStd_Array1OfInteger.hxx>
#include <TColStd_Array1OfReal.hxx>
#include <TColgp_Array1OfPnt.hxx>
#include <TColgp_Array2OfPnt.hxx>

namespace kernel {

using namespace detail;

namespace {

gp_XYZ unitOf(const gp_XYZ& v) {
  const double length = v.Modulus();
  return length > 0.0 ? v / length : v;
}

// `v` turned by the least rotation that takes the unit `from` onto the unit `to`.
gp_XYZ turned(const gp_XYZ& v, const gp_XYZ& from, const gp_XYZ& to) {
  const gp_XYZ axis = from.Crossed(to);
  const double sine = axis.Modulus();
  const double cosine = from.Dot(to);
  if (sine < 1e-15) {
    return v;
  }
  const gp_XYZ k = axis / sine;
  return v * cosine + k.Crossed(v) * sine + k * (k.Dot(v) * (1.0 - cosine));
}

// A chain of edges by arc length, with a rotation-minimizing frame carried along
// it by double reflection, so that a curve that winds in space does not flip its
// frame where its curvature passes through zero as a Frenet frame does.
class Track {
 public:
  struct Place {
    gp_XYZ point;
    gp_XYZ tangent;
    gp_XYZ normal;
    gp_XYZ binormal;
    gp_XYZ curvature;
  };

  Track(const Curve& curve, const char* what) {
    const Curve::Impl& impl = curve.impl();
    const auto chain = chainOf(impl);
    if (!chain) {
      throw std::invalid_argument(std::string(what) + " must be one chain of curves: this one branches or is in several pieces");
    }
    std::vector<double> lengths;
    for (const std::size_t k : chain->order) {
      lengths.push_back(lengthOf(BRepAdaptor_Curve(impl.edges[k])));
      length_ += lengths.back();
    }
    if (!(length_ > Precision::Confusion())) {
      throw std::invalid_argument(std::string(what) + " has no length");
    }
    double travelled = 0.0;
    for (std::size_t n = 0; n < chain->order.size(); ++n) {
      const BRepAdaptor_Curve adaptor(impl.edges[chain->order[n]]);
      const bool reversed = chain->reversed[n];
      const int pieces = std::max(16, static_cast<int>(std::ceil(2048.0 * lengths[n] / length_)));
      for (int k = 0; k <= pieces; ++k) {
        const double arc = lengths[n] * k / pieces;
        const double from = reversed ? adaptor.LastParameter() : adaptor.FirstParameter();
        const double parameter = k == 0 ? from : GCPnts_AbscissaPoint(adaptor, reversed ? -arc : arc, from).Parameter();
        gp_Pnt point;
        gp_Vec speed;
        adaptor.D1(parameter, point, speed);
        if (speed.Magnitude() < 1e-12) {
          throw std::invalid_argument(std::string(what) + " has a point where it stops: its direction is lost there");
        }
        const gp_XYZ tangent = unitOf(speed.XYZ()) * (reversed ? -1.0 : 1.0);
        stations_.push_back({travelled + arc, point.XYZ(), tangent, gp_XYZ()});
      }
      travelled += lengths[n];
    }
    Station& first = stations_.front();
    const gp_XYZ& t = first.tangent;
    const gp_XYZ across = std::abs(t.X()) <= std::abs(t.Y()) && std::abs(t.X()) <= std::abs(t.Z()) ? gp_XYZ(1, 0, 0)
                          : std::abs(t.Y()) <= std::abs(t.Z())                                     ? gp_XYZ(0, 1, 0)
                                                                                                    : gp_XYZ(0, 0, 1);
    first.normal = unitOf(t.Crossed(across).Crossed(t));
    straight_ = true;
    for (std::size_t k = 1; k < stations_.size(); ++k) {
      const Station& a = stations_[k - 1];
      Station& b = stations_[k];
      const gp_XYZ step = b.point - a.point;
      const double c1 = step.SquareModulus();
      gp_XYZ normal;
      if (c1 < 1e-24) {
        normal = turned(a.normal, a.tangent, b.tangent);
      } else {
        const gp_XYZ rL = a.normal - step * (2.0 / c1 * step.Dot(a.normal));
        const gp_XYZ tL = a.tangent - step * (2.0 / c1 * step.Dot(a.tangent));
        const gp_XYZ v2 = b.tangent - tL;
        const double c2 = v2.SquareModulus();
        normal = c2 < 1e-24 ? rL : rL - v2 * (2.0 / c2 * v2.Dot(rL));
      }
      b.normal = unitOf(normal - b.tangent * normal.Dot(b.tangent));
      const gp_XYZ off = b.point - first.point;
      if (b.tangent.Dot(first.tangent) < 1.0 - 1e-12 || (off - first.tangent * off.Dot(first.tangent)).Modulus() > 1e-9 * length_) {
        straight_ = false;
      }
    }
  }

  double length() const { return length_; }

  Place at(double s) const {
    if (s <= 0.0 || s >= length_) {
      const Station& end = s <= 0.0 ? stations_.front() : stations_.back();
      const double beyond = s <= 0.0 ? s : s - length_;
      return {end.point + end.tangent * beyond, end.tangent, end.normal, end.tangent.Crossed(end.normal), gp_XYZ()};
    }
    const auto above = std::upper_bound(stations_.begin(), stations_.end(), s, [](double value, const Station& station) { return value < station.s; });
    const std::size_t i = std::min<std::size_t>(static_cast<std::size_t>(above - stations_.begin()) - 1, stations_.size() - 2);
    const Station& a = stations_[i];
    const Station& b = stations_[i + 1];
    const double h = b.s - a.s;
    const double f = (s - a.s) / h;
    const double f2 = f * f;
    const double f3 = f2 * f;
    const gp_XYZ point = a.point * (2 * f3 - 3 * f2 + 1) + a.tangent * (h * (f3 - 2 * f2 + f)) + b.point * (-2 * f3 + 3 * f2) + b.tangent * (h * (f3 - f2));
    const gp_XYZ speed = a.point * (6 * f2 - 6 * f) + a.tangent * (h * (3 * f2 - 4 * f + 1)) + b.point * (6 * f - 6 * f2) + b.tangent * (h * (3 * f2 - 2 * f));
    const gp_XYZ tangent = unitOf(speed);
    gp_XYZ normal = turned(a.normal, a.tangent, tangent);
    normal = unitOf(normal - tangent * normal.Dot(tangent));
    return {point, tangent, normal, tangent.Crossed(normal), (b.tangent - a.tangent) / h};
  }

  // The arc length of the foot of a point on the track, beyond its ends where
  // the point lies past them.
  double foot(const gp_XYZ& point) const {
    const Station& first = stations_.front();
    if (straight_) {
      return (point - first.point).Dot(first.tangent);
    }
    std::size_t nearest = 0;
    double best = std::numeric_limits<double>::max();
    for (std::size_t k = 0; k < stations_.size(); ++k) {
      const double d = (point - stations_[k].point).SquareModulus();
      if (d < best) {
        best = d;
        nearest = k;
      }
    }
    const Station& near = stations_[nearest];
    if (nearest == 0 && (point - near.point).Dot(near.tangent) <= 0.0) {
      return (point - near.point).Dot(near.tangent);
    }
    if (nearest + 1 == stations_.size() && (point - near.point).Dot(near.tangent) >= 0.0) {
      return length_ + (point - near.point).Dot(near.tangent);
    }
    double s = near.s;
    for (int k = 0; k < 30; ++k) {
      const Place place = at(s);
      const double step = (point - place.point).Dot(place.tangent);
      s = std::clamp(s + step, 0.0, length_);
      if (std::abs(step) < 1e-13 * length_) {
        break;
      }
    }
    return s;
  }

 private:
  struct Station {
    double s;
    gp_XYZ point;
    gp_XYZ tangent;
    gp_XYZ normal;
  };
  std::vector<Station> stations_;
  double length_ = 0.0;
  bool straight_ = false;
};

class Carrier {
 public:
  explicit Carrier(const Solid::CurveShaping& shaping)
      : base_(*shaping.base, "the base curve"), control_(*shaping.control, "the control curve"), twist_(shaping.twist) {
    from_ = shaping.start * control_.length();
    scale_ = shaping.keepBaseLength ? 1.0 : (control_.length() - from_) / base_.length();
    const Track::Place b = base_.at(0.0);
    const Track::Place c = control_.at(from_);
    const gp_XYZ wanted = turned(b.normal, b.tangent, c.tangent);
    turn_ = std::atan2(wanted.Dot(c.binormal), wanted.Dot(c.normal));
  }

  gp_XYZ operator()(const gp_XYZ& point, bool inside = false) const {
    const double s = base_.foot(point);
    const Track::Place b = base_.at(s);
    const gp_XYZ offset = point - b.point;
    const double x = offset.Dot(b.normal);
    const double y = offset.Dot(b.binormal);
    const double z = offset.Dot(b.tangent);
    const double fraction = std::clamp(s / base_.length(), 0.0, 1.0);
    const double angle = turn_ + (twist_ ? twist_(fraction) * std::numbers::pi / 180.0 : 0.0);
    const Track::Place c = control_.at(from_ + scale_ * s);
    const gp_XYZ normal = c.normal * std::cos(angle) + c.binormal * std::sin(angle);
    const gp_XYZ binormal = c.tangent.Crossed(normal);
    const gp_XYZ across = normal * x + binormal * y;
    if (inside) {
      // Where a point stands as far from a curve as its centre of curvature, the
      // sections around it cross: the image would pass through itself.
      for (const auto& [curvature, reach] : {std::pair{b.curvature, offset - b.tangent * z}, std::pair{c.curvature, across}}) {
        const double left = 1.0 - curvature.Dot(reach);
        if (left < tightest_) {
          tightest_ = left;
          radius_ = curvature.Modulus() > 0.0 ? 1.0 / curvature.Modulus() : 0.0;
          reach_ = reach.Modulus();
        }
      }
    }
    return c.point + across + c.tangent * (z * scale_);
  }

  void refuseFolds() const {
    if (tightest_ <= 1e-6) {
      throw std::invalid_argument("a curve bends tighter than the body is wide: a radius of " + lengthText(radius_) + " where the body reaches " +
                                  lengthText(reach_) + " from it, so the body would pass through itself");
    }
  }

 private:
  Track base_;
  Track control_;
  std::function<double(double)> twist_;
  double from_ = 0.0;
  double scale_ = 1.0;
  double turn_ = 0.0;
  mutable double tightest_ = 1.0;
  mutable double radius_ = 0.0;
  mutable double reach_ = 0.0;
};

// The faces keep their parameters: each new surface is fitted over the
// parameter rectangle of its face, with its knots laid on that rectangle, so the
// curves of the edges on the faces stay as they are.
class Shaper final : public BRepTools_Modification {
 public:
  Shaper(const Carrier& carry, double tolerance) : carry_(carry), tolerance_(tolerance) {}

  double deviation() const { return deviation_; }

  bool NewSurface(const TopoDS_Face& face, Handle(Geom_Surface)& surface, TopLoc_Location& location, double& tolerance, bool& reverseWires,
                  bool& reverseFace) override {
    surface = fitted(face);
    location = TopLoc_Location();
    tolerance = BRep_Tool::Tolerance(face);
    reverseWires = false;
    reverseFace = false;
    return true;
  }

  bool NewCurve(const TopoDS_Edge& edge, Handle(Geom_Curve)& curve, TopLoc_Location& location, double& tolerance) override {
    location = TopLoc_Location();
    tolerance = BRep_Tool::Tolerance(edge);
    if (BRep_Tool::Degenerated(edge)) {
      curve.Nullify();
      return true;
    }
    double first = 0.0;
    double last = 0.0;
    const Handle(Geom_Curve) source = BRep_Tool::Curve(edge, first, last);
    if (source.IsNull()) {
      curve.Nullify();
      return true;
    }
    curve = fittedCurve(source, first, last);
    return true;
  }

  bool NewPoint(const TopoDS_Vertex& vertex, gp_Pnt& point, double& tolerance) override {
    point = gp_Pnt(carry_(BRep_Tool::Pnt(vertex).XYZ(), true));
    tolerance = BRep_Tool::Tolerance(vertex);
    return true;
  }

  bool NewCurve2d(const TopoDS_Edge& edge, const TopoDS_Face& face, const TopoDS_Edge&, const TopoDS_Face&, Handle(Geom2d_Curve)& curve,
                  double& tolerance) override {
    double first = 0.0;
    double last = 0.0;
    const Handle(Geom2d_Curve) drawn = BRep_Tool::CurveOnSurface(edge, face, first, last);
    if (drawn.IsNull()) {
      return false;
    }
    curve = Handle(Geom2d_Curve)::DownCast(drawn->Copy());
    tolerance = BRep_Tool::Tolerance(edge);
    return true;
  }

  bool NewParameter(const TopoDS_Vertex& vertex, const TopoDS_Edge& edge, double& parameter, double& tolerance) override {
    parameter = BRep_Tool::Parameter(vertex, edge);
    tolerance = BRep_Tool::Tolerance(vertex);
    return true;
  }

  GeomAbs_Shape Continuity(const TopoDS_Edge& edge, const TopoDS_Face& one, const TopoDS_Face& other, const TopoDS_Edge&, const TopoDS_Face&,
                           const TopoDS_Face&) override {
    return BRep_Tool::Continuity(edge, one, other);
  }

 private:
  static constexpr int finest = 257;

  // A cubic through points at uniform parameters from `first` to `last`, with
  // the not-a-knot ends, solved as a banded system: the points become its poles.
  // Why not the fitting of the geometry library: it approximates through a
  // least-squares system whose error grows with the number of points, past
  // 0.01 mm at a hundred, and refuses rows of coincident points (a pole).
  struct Knots {
    TColStd_Array1OfReal values;
    TColStd_Array1OfInteger multiplicities;
  };
  static Knots interpolated(double first, double last, TColgp_Array1OfPnt& points) {
    const int n = points.Length();
    TColStd_Array1OfReal at(1, n);
    for (int k = 1; k <= n; ++k) {
      at(k) = first + (last - first) * (k - 1) / (n - 1);
    }
    TColStd_Array1OfReal flat(1, n + 4);
    for (int k = 1; k <= 4; ++k) {
      flat(k) = first;
      flat(n + k) = last;
    }
    for (int k = 3; k <= n - 2; ++k) {
      flat(k + 2) = at(k);
    }
    TColStd_Array1OfInteger contact(1, n);
    contact.Init(0);
    int failed = 0;
    BSplCLib::Interpolate(3, flat, at, contact, points, failed);
    if (failed != 0) {
      throw std::runtime_error("no curve goes through the carried points");
    }
    Knots knots{TColStd_Array1OfReal(1, n - 2), TColStd_Array1OfInteger(1, n - 2)};
    knots.values(1) = first;
    knots.multiplicities(1) = 4;
    for (int k = 3; k <= n - 2; ++k) {
      knots.values(k - 1) = at(k);
      knots.multiplicities(k - 1) = 1;
    }
    knots.values(n - 2) = last;
    knots.multiplicities(n - 2) = 4;
    return knots;
  }

  Handle(Geom_Curve) fittedCurve(const Handle(Geom_Curve)& source, double first, double last) {
    for (int pieces = 16;; pieces = 2 * pieces) {
      interruption::check();
      TColgp_Array1OfPnt poles(1, pieces + 1);
      for (int k = 0; k <= pieces; ++k) {
        poles(k + 1) = gp_Pnt(carry_(source->Value(first + (last - first) * k / pieces).XYZ(), true));
      }
      const Knots knots = interpolated(first, last, poles);
      const Handle(Geom_BSplineCurve) made = new Geom_BSplineCurve(poles, knots.values, knots.multiplicities, 3);
      double error = 0.0;
      for (int k = 0; k < pieces; ++k) {
        const double t = first + (last - first) * (k + 0.5) / pieces;
        error = std::max(error, made->Value(t).XYZ().Subtracted(carry_(source->Value(t).XYZ())).Modulus());
      }
      if (error <= tolerance_ || pieces >= 1024) {
        settle(error, false);
        return Handle(Geom_Curve)(made);
      }
    }
  }

  Handle(Geom_Surface) fitted(const TopoDS_Face& face) {
    const Handle(Geom_Surface) source = BRep_Tool::Surface(face);
    double u0 = 0.0;
    double u1 = 0.0;
    double v0 = 0.0;
    double v1 = 0.0;
    BRepTools::UVBounds(face, u0, u1, v0, v1);
    if (!(u1 - u0 > Precision::PConfusion() && v1 - v0 > Precision::PConfusion())) {
      throw std::runtime_error("a face has no extent to carry");
    }
    const BRepTopAdaptor_FClass2d classifier(face, Precision::PConfusion());
    const auto inside = [&](double u, double v) { return classifier.Perform(gp_Pnt2d(u, v)) != TopAbs_OUT; };
    const auto image = [&](double u, double v, bool in) { return gp_Pnt(carry_(source->Value(u, v).XYZ(), in)); };
    int rows = 9;
    int columns = 9;
    for (;;) {
      interruption::check();
      const auto uAt = [&](double i) { return u0 + (u1 - u0) * i / (rows - 1); };
      const auto vAt = [&](double j) { return v0 + (v1 - v0) * j / (columns - 1); };
      // Each row through its points along v, then each column of their poles along u.
      TColgp_Array2OfPnt poles(1, rows, 1, columns);
      std::optional<Knots> alongV;
      for (int i = 0; i < rows; ++i) {
        TColgp_Array1OfPnt row(1, columns);
        for (int j = 0; j < columns; ++j) {
          row(j + 1) = image(uAt(i), vAt(j), inside(uAt(i), vAt(j)));
        }
        alongV.emplace(interpolated(v0, v1, row));
        for (int j = 1; j <= columns; ++j) {
          poles(i + 1, j) = row(j);
        }
      }
      std::optional<Knots> alongU;
      for (int j = 1; j <= columns; ++j) {
        TColgp_Array1OfPnt column(1, rows);
        for (int i = 1; i <= rows; ++i) {
          column(i) = poles(i, j);
        }
        alongU.emplace(interpolated(u0, u1, column));
        for (int i = 1; i <= rows; ++i) {
          poles(i, j) = column(i);
        }
      }
      const Handle(Geom_BSplineSurface) made =
          new Geom_BSplineSurface(poles, alongU->values, alongV->values, alongU->multiplicities, alongV->multiplicities, 3, 3);
      double errorU = 0.0;
      double errorV = 0.0;
      double between = 0.0;
      const auto missed = [&](double u, double v) { return inside(u, v) ? made->Value(u, v).Distance(image(u, v, false)) : 0.0; };
      for (int r = 0; r < rows; ++r) {
        for (int c = 0; c < columns; ++c) {
          if (r + 1 < rows) {
            errorU = std::max(errorU, missed(uAt(r + 0.5), vAt(c)));
          }
          if (c + 1 < columns) {
            errorV = std::max(errorV, missed(uAt(r), vAt(c + 0.5)));
          }
          if (r + 1 < rows && c + 1 < columns) {
            between = std::max(between, missed(uAt(r + 0.5), vAt(c + 0.5)));
          }
        }
      }
      const double error = std::max({errorU, errorV, between});
      const bool refineU = rows < finest && (errorU > tolerance_ || (between > tolerance_ && errorV <= tolerance_));
      const bool refineV = columns < finest && (errorV > tolerance_ || (between > tolerance_ && errorU <= tolerance_));
      if (error <= tolerance_ || (!refineU && !refineV)) {
        settle(error, true);
        return Handle(Geom_Surface)(made);
      }
      rows = refineU ? 2 * rows - 1 : rows;
      columns = refineV ? 2 * columns - 1 : columns;
    }
  }

  void settle(double error, bool face) {
    if (error > 10.0 * tolerance_) {
      throw std::runtime_error(std::string(face ? "a face" : "an edge") + " cannot be carried within the tolerance: its image strays " + lengthText(error) +
                               " from the closest fit; raise the tolerance or ease the control curve");
    }
    deviation_ = std::max(deviation_, error);
  }

  const Carrier& carry_;
  double tolerance_;
  double deviation_ = 0.0;
};

}  // namespace

Solid Solid::shapedByCurve(const CurveShaping& shaping, double* deviation) const {
  if (shaping.base == nullptr || shaping.control == nullptr) {
    throw std::invalid_argument("select the base curve and the control curve");
  }
  if (!(shaping.tolerance > 0.0)) {
    throw std::invalid_argument("the distance tolerance of a global shaping is a positive length");
  }
  if (!(shaping.start >= 0.0 && shaping.start < 1.0)) {
    throw std::invalid_argument("the start of the base on the control curve is from 0 to 100 percent of its length, short of its end");
  }
  return guarded("globalShaping", [&] {
    const Carrier carry(shaping);
    const Handle(Shaper) shaper = new Shaper(carry, shaping.tolerance);
    BRepTools_Modifier modifier(impl_->shape);
    modifier.Perform(shaper);
    if (!modifier.IsDone()) {
      throw std::runtime_error("the body could not be carried onto the control curve");
    }
    carry.refuseFolds();
    TopoDS_Shape made = modifier.ModifiedShape(impl_->shape);
    BRepLib::SameParameter(made, 1e-7, true);
    BRepLib::UpdateTolerances(made);

    NCollection_DataMap<TopoDS_Shape, std::string, TopTools_ShapeMapHasher> names;
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(impl_->shape, TopAbs_FACE, faces);
    for (int k = 1; k <= faces.Extent(); ++k) {
      names.Bind(modifier.ModifiedShape(faces(k)), impl_->faceNames[static_cast<std::size_t>(k) - 1]);
    }
    if (!BRepCheck_Analyzer(made).IsValid()) {
      ShapeFix_Shape fix(made);
      fix.Perform();
      const TopoDS_Shape fixed = fix.Shape();
      NCollection_DataMap<TopoDS_Shape, std::string, TopTools_ShapeMapHasher> renamed;
      for (NCollection_DataMap<TopoDS_Shape, std::string, TopTools_ShapeMapHasher>::Iterator it(names); it.More(); it.Next()) {
        renamed.Bind(fix.Context()->Value(it.Key()), it.Value());
      }
      names.Exchange(renamed);
      made = fixed;
      if (!BRepCheck_Analyzer(made).IsValid()) {
        throw std::runtime_error("the shaped body is not valid: ease the control curve or tighten the tolerance");
      }
    }
    if (countSubshapes(made, TopAbs_FACE) != faces.Extent()) {
      throw std::runtime_error("the shaped body lost or split faces");
    }

    const bool solid = shaping.solid.value_or(!sheet());
    if (solid && sheet()) {
      TopExp_Explorer shells(made, TopAbs_SHELL);
      if (!shells.More()) {
        throw std::invalid_argument("the sheet has no shell to close into a solid");
      }
      const TopoDS_Shell shell = TopoDS::Shell(shells.Current());
      shells.Next();
      if (shells.More() || !BRep_Tool::IsClosed(shell)) {
        throw std::invalid_argument("the sheet is not closed: it cannot be a solid; choose Body Type Sheet");
      }
      TopoDS_Solid closed = BRepBuilderAPI_MakeSolid(shell).Solid();
      BRepLib::OrientClosedSolid(closed);
      made = closed;
    } else if (!solid && !sheet()) {
      TopoDS_Compound sheets;
      BRep_Builder builder;
      builder.MakeCompound(sheets);
      int count = 0;
      TopoDS_Shape only;
      for (TopExp_Explorer shells(made, TopAbs_SHELL); shells.More(); shells.Next()) {
        builder.Add(sheets, shells.Current());
        only = shells.Current();
        ++count;
      }
      made = count == 1 ? only : TopoDS_Shape(sheets);
    }

    auto impl = std::make_unique<Impl>();
    impl->shape = made;
    TopTools_IndexedMapOfShape shaped;
    TopExp::MapShapes(made, TopAbs_FACE, shaped);
    for (int k = 1; k <= shaped.Extent(); ++k) {
      const std::string* name = names.Seek(shaped(k));
      impl->faceNames.push_back(name != nullptr ? *name : impl_->faceNames[static_cast<std::size_t>(k) - 1]);
    }
    if (deviation != nullptr) {
      *deviation = shaper->deviation();
    }
    return Solid(std::move(impl));
  });
}

}  // namespace kernel
