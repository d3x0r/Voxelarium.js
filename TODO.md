# TODO / design notes

Captured 2026-10-25. These are considered-but-not-started; each records the
reasoning as much as the task, because the reasoning is the part that is
expensive to reconstruct.

## Placed objects need to BE cubes (multiple meshes per location)

Machine blocks -- crafting benches, the lettered COPPER cubes -- cannot go
through the marching-tetrahedra mesher at all, and not just because blending
them into terrain looks wrong:

- **Their faces are not interchangeable.** A cube's top and side textures are
  different images. An isosurface has no faces, so there is nothing to assign
  them to, and no orientation in which a single triangulated surface can carry
  both correctly.
- **Parity mixes them.** The tetrahedral decomposition alternates per cell, so
  the same block meshes differently depending on where it sits in the lattice.
  A machine would change shape by being moved one voxel.

So a location needs to support **more than one mesh representation at once**:
an isosurface layer for terrain, and a cube/fixed-mesh layer for placed objects
and other things with a defined shape. Not a flag on the voxel -- two parallel
meshes over the same sector, drawn together.

Related: once a location can hold a fixed mesh, arbitrary authored shapes
(not just cubes) follow from the same mechanism.

**Wired 2026-10-27**: `src/meshLayers.js` routes by voxel type, each mesher
treats the other's voxels as vacuum, and both meshes draw together. The cube
pass no longer builds terrain at all (an asteroid sector went from 65534 cube
vertices to zero), so routing is cheaper than the hide-the-cubes approach it
replaced.

### Cross-layer culling: not worth solving

Where the two layers meet, neither culls against the other, so faces get drawn
inside solid material. There is **no good solution**, and the reason is
structural rather than missing work: the two meshes are not joined. The
isosurface can leave a gap that exposes the back of a cube, and a cube dropped
into a hole in the terrain shows as a 45-degree clipped diamond of face --
because the tet surface cuts the cell diagonally and the cube's own face does
not follow it. Culling a cube face against "is the terrain solid there" would be
wrong in both directions.

What limits it is a **world rule, not geometry**: require a rigid foundation
block before anything else can be placed. Build out from that foundation and
very few cubes ever touch the smoothed surface -- posts standing as supports, or
a single corner with a platform grown from it. The overdraw that remains is a
handful of faces per structure, which is not a cost worth distorting either
mesher to avoid.

## Placement supervisor (adjacency rules)

Nothing owns the question "may this voxel go here?". The foundation rule above
needs an answer, and so does anything else whose validity depends on its
neighbours.

**Not the reaction pass.** It could run there, but reactions tick -- so the
placement would happen, be seen, and then be taken back when physics rejected
it. A rejection has to be the answer to the placement, not a later event about
it.

Better as **voxel type attributes**, since the rule belongs to the type rather
than to the code that enforces it:

- `foundation` -- a NAME, not a boolean: what this type provides to build on.
  A name lets several types offer the same footing ("deck", "rail bed") without
  anything enumerating them, and lets one type offer footing that only some
  things accept.
- `requireFoundation` -- a LIST of names this type will accept under it. A list
  rather than one name because a machine that can sit on either a deck or bare
  rock is the normal case, not the exception.

Lower case, like `rigid` below. The capitalised attributes (DrawInfo,
EdgeColor, MiningHardness) are C++ legacy; new ones follow JS.

The same shape generalises: track and conveyor pieces need "what may I connect
to, and in which direction", which is the same adjacency question with an
orientation on it. Worth designing once rather than per feature.

### `shape` -- a mesh instead of a cube

`rigid` (the boolean now on every type, see src/voxels/voxel_<n>.js) says a
block has a fixed manufactured shape. Today the only fixed shape available is a
cube, so the boolean is really the degenerate case of a `shape : "path"`
attribute naming a mesh to load.

That makes it a refinement rather than a new concept, and the routing predicate
does not change at all: anything with a declared shape is simply not the
isosurface's. `rigid : true` stays the shorthand for "a cube".

Design it WITH the adjacency attributes above, not after them. A type carrying
its own mesh is exactly the kind that needs orientation and "what may I connect
to" -- a conveyor has a direction, and a direction is meaningless until
something knows which neighbours it may face.

Open: where it runs. The server has to be the authority (a client-side check is
advice), and the server does not currently know voxel type attributes at all --
the layer table and the type definitions are client-side data today. That is the
real prerequisite, and it is shared with the layer-aware placement work.

No implementation site yet; captured before it is lost.

## Transparent / fluid / gas voxels

Needs meshing *and* rendering worked out together. The interesting case is gas
clouds -- volumetric, soft-edged, see-through. Tried long ago in Blackvoxel
with cubes; the isosurface mesher should be substantially better suited, since
a density field is exactly what a cloud is.

Blocked on: draw order and blending for transparent surfaces, which the current
single opaque pass does not handle.

## Asteroids as their own clusters

Each asteroid becomes a cluster rather than voxels in the world grid, so it can
carry its own transform -- notably **its own spin**. Rotating bodies fall out
for free rather than needing per-voxel motion.

Consequences to think through: raycasting and placement across cluster
boundaries, and what "adjacent" means for meshing when neighbours are moving
relative to each other.

## Explosions / bulk removal

Remove a sphere or chunk at once (several voxels), not one at a time. Wants a
**limited streaming update with a slower transition** rather than an immediate
wholesale sector replace -- both so it reads as an event rather than a pop, and
so the network cost is bounded.

## Glow bleeds through the transparent background

The glow pass shows through the semi-transparent clear, which reads as a
glittery shimmer. It currently looks like a feature but is the wrong behaviour.

Underlying cause (found 2026-10-25): `glow.renderer.js` composes
`backgroundPass.add( worldPass ).add( bloomColor )`, and each `pass()` clears
its own target with the renderer's clear colour -- so the clear is counted once
per pass and then summed. That is why `VOX_CLEAR_ALPHA` is 0.2 rather than
anything principled: it is tuned so two clears plus bloom land near sane. The
real fix is per-pass clear control -- background opaque, additive passes at
alpha 0, total exactly 1 -- which one renderer-wide clear colour cannot express.

## geometrybuffer shrink()

`expand()` does `available = (available + 1) * 2` and never shrinks, so a
sector's buffers can sit at up to 2x their *peak* need. At rest the client holds
~593 MB of `arrayBuffers` for a dozen content sectors; compacting to `used`
could reclaim a large fraction of that for one copy pass per sector.

Call it when the remesh queue drains (`flushRemeshQueue` with an empty queue) --
shrinking after every rebuild would thrash, since the next remesh expands again.

Two things it must do:
- Drop or re-point `resultedPoints`. Those hold `subarray` views, and a view
  keeps the whole backing `ArrayBuffer` alive, so leaving them pins exactly the
  memory the shrink was meant to release. (`expand()` re-points them; for a
  shrink, dropping is likely right -- they describe a finished build.)
- Leave rebinding to `markDirty()`, which already installs a fresh
  `BufferAttribute` whenever `attrib.array !== buffer[att]`.

**Do not instead discard the CPU arrays after upload.** Checked against three
0.184: `onUploadCallback` is honoured only by the WebGL paths, and the WebGPU
backend reads `attribute.array.constructor` / `.BYTES_PER_ELEMENT` when building
vertex buffer layouts (`WebGPUAttributeUtils.js` 247/269/462) and rewrites
`.array` when padding vec3 to vec4 (103/117/172). Nulling it throws the next
time a pipeline is built for that geometry. The arrays are also what three would
rebuild from after a device loss, which is a real event on WebGPU.

## Mesh quality / LOD

Two numbers that meet with a `min`, because they answer different questions:

- **material cap** -- the best quality a material may use. Machine casings and
  copper bars are rigid: cube only. Rock and ore: full.
- **distance tier** -- the best quality a sector deserves right now.

Scale: 0 cube, 1 MT2, 2 3D3. A sector then produces up to three meshes, each
builder treating everything outside its tier as empty-ish. No extra data block;
just a predicate per renderer.

**Fixed / animated meshes are NOT level 3.** Levels 0-2 are "how is a density
field surfaced"; an authored mesh is not surfaced from a field at all. Putting
it atop the same ladder makes distance walk off the end of it, i.e. machines
vanish when far. Representation is its own axis -- `{field, instance}` -- and an
instance has its own ladder: full mesh -> simplified -> impostor -> single
textured cube. Distance picks a rung within the representation.

Needs hysteresis: promote at distance X, demote at X + margin. Straight
thresholds thrash as the camera drifts, and every flip remeshes a whole shell
of sectors.

### Seams between tiers

3D3 **refines** MT2 -- same cells, same edge crossings, only the point
positions differ. So the two agree topologically and a transition is only a
positional disagreement along shared edges. Preserve that when porting 3D3: it
is what makes transitions tractable, and it is easy to lose by refining
uniformly.

Two ways to close a 2:1 seam:

- **Transition cells** (Transvoxel). The fine side emits different triangles.
  Requires neighbours to differ by at most one level, so tier assignment must be
  *balanced* (clamp against neighbours). The fine side does all the work and the
  coarse side renders unchanged -- preserve that asymmetry, or changing one
  sector's tier propagates remeshes outward. Case tables are defined for
  marching cubes and would need deriving for tetrahedra.
- **Snap the boundary dual points** to the line the coarse side would produce,
  keeping the high-res triangulation. Simpler, no tables. Leaves T-junctions:
  geometrically coincident, but they pinhole if the positions differ by a few
  ULPs. Safe only if the snapped point is computed from the *same inputs with
  the same operations* as the coarse crossing -- lerp the coarse sample pair,
  never "compute fine then project onto the coarse line". Take boundary normals
  from the coarse field too, or the denser seam shading shows as a faint line.

Undecided -- needs an executive decision, not more analysis.

### Voxel mip-mapping for far sectors

Downsample the field, not just the mesh. For 2^3 cells: density is a plain
average, type is the mode (most common non-void). That split works because
density carries the form and type only carries the look. An eighth the cells,
so ~8x cheaper to mesh, and it composes with the tier (far = mip + MT2).

Caveat: a mip boundary is a *harder* crack problem than MT2<->3D3, because the
underlying field genuinely differs rather than just the point placement. No
amount of boundary pinning fixes it; that case wants skirts, or keeping the
boundary ring at the finer resolution.

### Asteroids as clusters removes the problem (for asteroids)

If an asteroid is its own cluster, tier becomes a property of the object --
one asteroid, one tier from its distance -- so there are no internal
transitions and neighbouring asteroids never share a face. All the seam
machinery above is then a *planet* problem, deferred until there are planets.
Good argument for sequencing clusters-per-asteroid first; it is wanted anyway
for spin.

## Threading

The reactor (voxel ticks -- furnaces heating, fuel burning, metals melting) is
a pure transform over the field and an obvious worker candidate; previously ran
~2M voxel updates/sec distributed across threads. Changes it makes then
schedule meshing work.

The data shapes already suit it: density `Float32Array` and types `Uint16Array`
drop into a `SharedArrayBuffer` with no copying. The design work is the
boundary -- a tick at a sector edge reads neighbours and meshing needs the N+2
ring, so workers overlap on reads. Fine for reads under a SAB; writes need a
discipline (double-buffer per tick, or partition so no two workers write
adjacent sectors in the same pass).

## Cheap sub-edits

MT2 is cell-local, so a single voxel edit only invalidates a few cells. The
obstacle is the pipeline rebuilding whole sector buffers, not the mesher. What
is missing is a stable cell -> vertex-range map and a way to patch a range when
the triangle count changes -- a per-cell slab with a free list. Non-indexed
geometry helps here (fixed 3 vertices per triangle, nothing shared to
invalidate).

This matters more than it looks: the reactor means *continuous* small changes,
so anything that assumes a sector meshes once and settles is wrong.

## Fluids / gas (see also the transparent item above)

Must mesh as a pass after solids -- a draw-order constraint, not a meshing one.
Same isosurface machinery, separate mesh so ordering is controllable: depth
test on, depth write off, drawn after opaques, sorted back to front.

A void inside water correctly produces a second surface -- the isosurface
surfaces every boundary of the field, and a bubble has one. That is a
non-refractive bubble, and it comes free; a cube mesher has to be told to emit
inner faces.

Multiple intermingling gases means one density field per gas, each isosurfaced
independently. That is where parallel layers earn their keep, and where sorting
stops being optional.

### Tet parity -- the seam problem underneath the seam problem

`marchingtetrahedra2.js:333` picks the decomposition by `const alt =
(x+y+z)&1`, the standard checkerboard: neighbouring cells use mirrored tet
splits so a shared face is cut by the SAME diagonal. That is what makes the
mesh watertight cell to cell.

Consequences:

- **It defeats vertex snapping at a 2:1 seam on its own.** Parity is a function
  of absolute cell coordinates, and a mip changes the coordinate scale -- a
  coarse cell at (x/2,y/2,z/2) has no fixed parity relation to the four fine
  cells on its face, so the mismatch is systematic. Mismatched parity splits the
  shared face by OPPOSITE diagonals, and the two surfaces then cross inside the
  quad. Every boundary vertex can be in exactly the right place and it still
  cracks, because the triangulations disagree rather than the points.
  So the boundary needs its TRIANGULATION controlled: transition cells, or a
  parity-independent decomposition in the boundary ring (Kuhn 6-tet along a
  consistent body diagonal is the same for every cell regardless of coordinate,
  at slightly more triangles, confined to one ring).

- **INVARIANT: sector size must be even.** buildField meshes in sector-local
  coordinates, so local parity differs from world parity by a constant -- that
  is harmless only because every sector shifts identically, which holds while
  sectorSize is even (currently 32). An odd sector size would make adjacent
  sectors choose opposite decompositions and crack along every sector boundary,
  with nothing in the code explaining why.

- **It is another reason machine blocks cannot be tet-meshed.** A cube-shaped
  block is triangulated differently depending on its lattice parity, so its
  silhouette changes when it is moved one voxel.
