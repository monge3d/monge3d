# Meshing spike

A throwaway measurement, not part of the engine: can Netgen (nglib 6.2.2401, as packaged by
Ubuntu 24.04) mesh real mechanical parts from their Open CASCADE B-rep, reliably and fast enough,
before the simulation module is built on it.

## Running it

```
scripts/mesh-spike [extra.step ...]
```

In the toolchain container it configures its own build tree (`build/mesh-spike`, Release, tests
off), builds only the `mesh_spike` target, writes the generated corpus, meshes every solid, and
leaves:

- `.logs/mesh-spike.jsonl`: one JSON object per solid;
- `.logs/mesh-spike.txt`: the summary table and totals (also printed);
- `.logs/mesh-spike.log`: Netgen's own progress output, to read with `grep`.

The target is optional: when CMake does not find `nglib.h` and `libnglib`, or `libnglib` does not
link `Ng_OCC_Load_BREP` (Netgen built without OCC), it prints `mesh-spike skipped: ...` and the
rest of the build is unaffected.

## Corpus

- 20 parts built with Open CASCADE by `mesh-spike --generate` (`corpus.cpp`), written to STEP
  and read back like any import: plain plate, plate with holes, block with every edge filleted,
  L bracket with an inner fillet and holes, chamfered shaft, stepped shaft with a groove, flange
  with a bolt circle, 1 mm thin-walled box, 0.5 mm thin-walled tube, filleted shelled housing,
  sphere, torus, cone frustum, counterbored block, 24-tooth gear, ribbed plate, bent swept pipe,
  cross-drilled block with a spherical pocket, 1:100 slender pin, hex bolt with a toroidal groove.
- Every STEP file under `engine/tests/` and `ui/dev/` (today `ui/dev/fixtures/rig.step`, an
  imported assembly of 3 solids), split by solid.
- Files given on the command line.

The repository holds no other STEP part; other parts can be added as arguments.

## Method

For each solid of each file:

1. B-rep volume from `BRepGProp::VolumeProperties`, bounding box diagonal from `BRepBndLib`,
   validity from `BRepCheck_Analyzer`.
2. The solid is written to a temporary `.brep` (lossless) and loaded with `Ng_OCC_Load_BREP`.
3. Meshing in a forked child process, so that a crash or a hang of Netgen is reported for that
   solid (`killed by signal N`, `timeout after S s`) instead of ending the run:
   `Ng_OCC_SetLocalMeshSize`, `Ng_OCC_GenerateEdgeMesh`, `Ng_OCC_GenerateSurfaceMesh`,
   `Ng_GenerateVolumeMesh`, then second order. Parameters: `maxh` = diagonal / 20
   (`--size-ratio`), `uselocalh` on, `elementspercurve` 2 and `elementsperedge` 2 (curvature and
   edge refinement), `grading` 0.3, surface and volume optimisation on, `minh` 0.
4. Second order: `Ng_OCC_Generate_SecondOrder` when CMake finds it in the library (mid-nodes
   projected on the geometry), otherwise `Ng_Generate_SecondOrder`; the field `second_order`
   says which ran. The configure log says which was found.
5. Measures, computed by the tool from the nodes nglib returns:
   - `mesh_volume_linear`: sum of the straight tetrahedra on the corner nodes;
   - `mesh_volume_quadratic`: the 10-node tetrahedra integrated with a degree-3 exact rule
     (the Jacobian of a quadratic tetrahedron is cubic, so this is exact);
   - `rel_diff_*` = (mesh - B-rep) / B-rep;
   - `quality_min`, `quality_mean`: shape measure 12 (3V)^(2/3) / sum of squared edge lengths of
     the straight tetrahedra (1 regular, 0 flat); `quality_below_0_1` counts the poor ones;
   - `jacobian_ratio_min`: smallest ratio of the curved Jacobian to the straight one, over the
     corners and the quadrature points (at or below 0: a curved element folds over);
   - `inverted_linear`: straight tetrahedra whose orientation disagrees with the majority;
   - `mid_node_offset_max_over_maxh`: largest distance of a mid-node from its chord midpoint,
     over `maxh`. Zero on a part with curved faces means the mid-nodes were not projected.
   - `time_linear_s` (up to the linear volume mesh), `time_s` (with second order), wall clock;
     `peak_rss_mb` from the child's `rusage` (includes the process image).

nglib exposes no element quality and no thread count: meshing runs on one thread here, as nglib
does without a task manager. Netgen's parallel meshing goes through `ngcore`'s task manager,
which the C interface does not start.

## Reading the results

A solid passes when it is meshed, no element is inverted, no curved element folds, and the
quadratic volume is within 1 % of the B-rep. The summary gives the pass rate, the distribution of
the volume error (min, median, 90th percentile, max, counts within 0.1 % and 1 %), the total
meshing time and the largest peak memory.

What to look at:

- failures and their messages: the families Netgen does not handle;
- `rel_diff_quadratic` well below `rel_diff_linear` on curved parts, and
  `mid_node_offset_max_over_maxh` above zero: the mid-nodes follow the geometry;
- `quality_min` and `jacobian_ratio_min` on the thin walls, the slender pin and the gear;
- `time_s` against the element count, for the cost of a part of realistic size.

The tool also reads results again: `mesh-spike --summary .logs/mesh-spike.jsonl`.
