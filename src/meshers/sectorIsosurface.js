import THREE from "../../three.loader.js"
import {
	positionLocal, normalLocal, attribute,
	mod, abs, pow, min, mix, float, uniform, select,
	texture, vec2, int,
} from "three/tsl"
import { Voxelarium } from "../Voxelarium.core.js"
import mt2 from "./marchingtetrahedra2.js"
import dmt3 from "./dualmarchingtetrahedra3.js"
import { voxelTextureArray, layerOf } from "./voxelTextureArray.js"
// NB voxelTextureArray's layerOf is a TEXTURE ARRAY layer; this one is which
// mesher owns a voxel. Only the mesh-layer test is wanted here.
import { isIsoLayer } from "../meshLayers.js"

// Isosurface meshing for a sector, over the marching-tetrahedra mesher.
//
// The mesher wants a scalar field plus a parallel material array. Voxelarium
// stores type objects in sector.data.data and a scalar in sector.data.mass, so
// this converts between the two.
//
// SIGN: solid is POSITIVE, void is NEGATIVE. The mesher negates the field on
// read (`d ? -d : -1e-30`), so d>0 is inside. Void must be -1 and never 0:
// zero becomes -1e-30 and classifies as barely solid, which leaves degenerate
// tets smeared along every boundary instead of a surface.
//
// Mass is fullness: a part-mined voxel at +0.3 pulls the crossing toward
// itself, eroding the surface inward. Uniform mass 1 reproduces block
// boundaries exactly, so an unmined world meshes to the same shape the cube
// mesher draws -- which is the correctness check for this whole path.

const VOID_FIELD = -1;

// What a rigid (cube-layer) voxel contributes to the density field.
//
// It used to contribute VOID_FIELD, on the reasoning that each mesher treats the
// other's voxels as vacuum. That is right for DRAWING and wrong for the FIELD,
// and it is why a rigid block set into smooth terrain z-fights: terrain closes
// around the hole the block leaves, so the isosurface puts a face exactly on the
// cell boundary -- which is exactly where the cube mesher puts the block's own
// face. Two coplanar surfaces, and which one wins is down to depth precision.
//
// A small POSITIVE value fixes both ends of it. Samples sit at voxel centres, so
// the crossing between a rigid sample and an air neighbour lands at
// RIGID_FIELD/(RIGID_FIELD+1) of the way out -- about 2% of a voxel from the
// centre, far inside the block, hidden behind its own faces. And against solid
// terrain there is no crossing at all, because both are positive: the terrain
// surface simply stops at the block instead of wrapping it.
//
// It has to be SMALL. At +1 the crossing would land midway between the two
// centres, i.e. precisely on the shared face plane, and the z-fighting would
// come straight back.
const RIGID_FIELD = 0.02;

// Face and edge colour per voxel type.
//
// DrawInfo decides WHERE those come from, exactly as the cube path decides it
// (geometrybuffer.js makeVoxCube): ZVOXEL_DRAWINFO_SHADER means the type is
// drawn by the shader alone, from properties.FaceColor and properties.EdgeColor
// -- it may still own an atlas tile, but that tile is its inventory icon, not
// its surface. Without the flag the texture is the surface, and the face/edge
// tinting is laid OVER it.
//
// Sampling the tile regardless is what made BlackRock read as near-black: its
// icon averages 0.03,0.04,0.07, while in the world it is a black face with
// bright blue edges at EdgePower 400.
//
// Textured types mostly carry no FaceColor, so for those the averaged tile
// stands in for the texture until the smooth path samples a texture array
// directly. That average is cached per type object, but only once it is
// non-blank: images arrive asynchronously and a sector meshes as soon as its
// types resolve, which is earlier.
const FALLBACK_FACE = [ 0.60, 0.64, 0.68 ];
const DEFAULT_EDGE  = [ 0x9f / 255, 0xd8 / 255, 0xff / 255 ];
const FALLBACK_COLORS = { face: FALLBACK_FACE, edge: DEFAULT_EDGE, hasEdge: false };
const colorCache = new Map();

// The voxel configs give colours as THREE.Vector4 (alpha carried but unused
// here); tolerate a plain object or an array too.
function rgbOf( v, fallback ) {
	if( !v ) return fallback;
	if( typeof v.x === "number" ) return [ v.x, v.y, v.z ];
	if( v.length >= 3 ) return [ v[ 0 ], v[ 1 ], v[ 2 ] ];
	return fallback;
}

function typeColors( index ) {
	const type = Voxelarium.Voxels.types[ index ];
	if( !type ) return FALLBACK_COLORS;

	const hit = colorCache.get( type );
	if( hit ) return hit;

	const props = type.properties || {};
	// Edge colour is configuration either way -- it is what a scanner or a
	// border effect would vary, and it never comes from the texture.
	//
	// hasEdge is the important half: a type with no EdgeColor gets NO modulous
	// highlight, it does not get a default one. The cube path works the same
	// way round -- a textured voxel is drawn by addSimpleQuadTex with no edge
	// colour at all, and the modulous highlight is what it falls back to when
	// there is no texture. Handing every type a default blue put the grid on
	// copper, which reads as a global edge mode that nothing asked for.
	const hasEdge = !!props.EdgeColor;
	const edge = rgbOf( props.EdgeColor, DEFAULT_EDGE );

	if( ( props.DrawInfo & Voxelarium.ZVOXEL_DRAWINFO_SHADER ) !== 0 ) {
		// Shader-drawn: no texture read at all, and nothing async to wait for,
		// so this caches immediately.
		const out = { face: rgbOf( props.FaceColor, FALLBACK_FACE ), edge, hasEdge };
		colorCache.set( type, out );
		return out;
	}

	// Sample the ATLAS, not the type's own image.
	//
	// Calling type.image.imageSurface() here put a NATIVE call inside the mesh
	// path, and a native abort (ToLocalChecked on an empty MaybeLocal) cannot
	// be caught by the try below -- it takes the process down. The atlas
	// already holds every tile, and its DataTexture was built from
	// canvas.imageSurface(), so texture.image.data IS those pixels, already in
	// JS. No new native call.
	const atlas = Voxelarium.TextureAtlas;
	const px = atlas?.texture?.image?.data;
	const coords = type.textureCoords?.coord;

	// There are TWO atlas implementations and they store pixels differently.
	//
	//   textureAtlas.sack.image.js  (sack-gui) a DataTexture built from
	//       canvas.imageSurface(), so texture.image.data IS the pixels.
	//   textureAtlas.canvas.js      (browser)  a plain Texture over an
	//       HTMLCanvasElement. There is no image.data at all; the pixels come
	//       back through the 2D context.
	//
	// Only the first was handled, so in the browser every textured type
	// reported "atlas has no pixel data yet" and sampled grey -- permanently,
	// since no later arrival can produce a field that implementation never has.
	const ctx2d = px ? null : atlas?.context;
	// No tile yet (texture still downloading, or the blit was skipped): use the
	// fallback WITHOUT caching, so it is recomputed once the tile lands.
	if( ( !px && !ctx2d ) || !coords || !coords.size || !coords.size.x ) {
		reportTintMiss( index, type,
			( !px && !ctx2d ) ? "atlas has neither image.data nor a 2D context"
			: !coords ? "type has no textureCoords (texture never loaded?)"
			: "textureCoords has zero size (atlas full, or blit was skipped)" );
		return { face: FALLBACK_FACE, edge, hasEdge };
	}

	let tint = FALLBACK_FACE;
	try {
		const H = atlas.canvas.height;
		const x0 = Math.round( coords.position.x * atlas.canvas.width );
		const size = atlas.texture_size;

		let data, stride, y0;
		if( ctx2d ) {
			// Canvas rows are TOP-DOWN, and the tile was blitted at
			// texture_size * y_ofs, which is exactly coords.position.y * H.
			// No flip here: bottom-up is a sack-surface property, not an
			// atlas-layout one. getImageData hands back just this tile, so the
			// read is already windowed and the pitch is the tile's own.
			data = ctx2d.getImageData( x0, Math.round( coords.position.y * H ),
				size, size ).data;
			stride = size * 4;
			y0 = 0;
		} else {
			data = px;
			// Row pitch from the buffer, not from width: sack surfaces allocate
			// to pwidth, which can exceed the visible width.
			stride = ( px.length / H ) | 0;
			// Sack surfaces are stored BOTTOM-UP: tile row 0 lives at memory row
			// H - y - size. Measured, not assumed -- an orientation probe summed
			// both candidate rows and only the flipped one had any content
			// (top-down 0/0/0 vs bottom-up 1992/2475/4514). The atlas's own UVs
			// agree: they emit `1 - scalar*y_ofs` for V.
			y0 = H - Math.round( coords.position.y * H ) - size;
		}
		// The windowed read starts at the tile, the whole-surface read starts at
		// the tile's column within the row.
		const xBase = ctx2d ? 0 : x0;

		let r = 0, g = 0, b = 0, n = 0;
		for( let y = 0; y < size; y += 4 ) {
			const row = ( y0 + y ) * stride;
			for( let x = 0; x < size; x += 4 ) {
				const i = row + ( xBase + x ) * 4;
				// RGBA: the decoders run in GL colour mode, so no swap.
				r += data[ i ]; g += data[ i + 1 ]; b += data[ i + 2 ];
				n++;
			}
		}
		if( n ) tint = [ r / n / 255, g / n / 255, b / n / 255 ];

	} catch( err ) {
		// An unreadable tile is not worth failing a mesh over.
	}

	// Do NOT cache an empty sample.
	//
	// The tile's pixels can still be absent when this first runs -- textures
	// stream in, and a sector meshes as soon as its types resolve, which is
	// earlier. Caching the all-zero read froze every material at black for the
	// rest of the session, which is why a colour could appear briefly and then
	// never come back: the first mesh after the tile landed was fine, a later
	// one sampled early and poisoned the cache.
	//
	// Returning uncached means the next remesh tries again, and the
	// texture-arrival path already triggers one.
	if( tint[0] === 0 && tint[1] === 0 && tint[2] === 0 ) {
		reportTintMiss( index, type, "tile is still blank in the atlas" );
		return { face: FALLBACK_FACE, edge, hasEdge };
	}

	const out = { face: tint, edge, hasEdge };
	colorCache.set( type, out );
	if( tintLogged < 12 ) {
		tintLogged++;
		console.log( "[tint]", index, type.name || type.VoxelTypeName || "?",
			"-> face", tint.map( v => v.toFixed( 2 ) ).join( "," ),
			"edge", edge.map( v => v.toFixed( 2 ) ).join( "," ) );
	}
	return out;
}
let tintLogged = 0;

// Drop the cached face/edge colours so they are resampled.
//
// typeColors caches per type object, and a shader type caches immediately --
// so an edited FaceColor or a reloaded texture would otherwise keep showing
// the old value for the life of the process.
export function resetTypeColors() {
	colorCache.clear();
	tintMissLogged.clear();
	tintLogged = 0;
}

// Why a type has no tint yet, reported once each, so "it flickered then went
// grey" can be separated from "its texture never arrived".
const tintMissLogged = new Set();
function reportTintMiss( index, type, why ) {
	if( tintMissLogged.has( index ) || tintMissLogged.size > 12 ) return;
	tintMissLogged.add( index );
	console.log( "[tint] no tint for", index,
		type?.name || type?.VoxelTypeName || "?", "-", why );
}


// Lit material for the isosurface: triplanar sampling of the per-type array
// texture, falling back to the flat per-vertex tint for any type with no layer.
//
// NOT the voxel shader: that one needs per-vertex in_Color / in_FaceColor /
// in_Modulous / in_Pow / in_Flags, which the tetrahedra mesher does not emit.
//
// (This comment used to say wiring the atlas was "the next step". It is not --
// it is wired, and reading that as a placeholder sent a search for a missing
// feature when the actual fault was voxelTextureArray() handing back null in
// the browser. Still outstanding is the per-vertex type BLENDING across a
// material boundary: types1/types2/typeDelta are emitted and unused.)
let sharedMaterial = null;
let sharedTexture = null;
export function isoMaterial( voxelUnitSize = 0.1 ) {
	// The texture node captures the texture OBJECT, so the material has to be
	// rebuilt if the array is reallocated (which happens only when the voxel
	// type table grows). Tile data landing later is just a needsUpdate on the
	// same object and needs nothing here.
	if( sharedMaterial && sharedTexture === voxelTextureArray() )
		return sharedMaterial;
	sharedMaterial = null;

	sharedMaterial = new THREE.MeshStandardNodeMaterial( {
		roughness: 0.9, metalness: 0.0,
		side: THREE.FrontSide,
		// Flat shading suits this surface: the mesher emits an independent
		// vertex per crossing, so there is no sharing for smooth normals to
		// average over anyway.
		flatShading: true,
	} );

	// The modulous grid -- the same edge/face highlight the cube material
	// draws, which is colour only.
	//
	// On cubes this comes from an in_Modulous attribute holding the position
	// within the face. An isosurface has no faces and no UVs, but it does not
	// need them: the grid is a property of the voxel lattice, so it can be
	// derived from position. positionLocal is cluster space (geometry is baked
	// there), so dividing by the voxel size gives position in voxel units and
	// the fractional part is the position within a cell.
	const unit = uniform( voxelUnitSize );
	const p = positionLocal.div( unit );

	const half = float( 0.5 ), one = float( 1 ), four = float( 4 ), qtr = float( 0.25 );
	const edgePow = uniform( 200 );        // same default as the cube mesher's in_Pow

	// Distance from the centre of the cell on each axis, as the cube material
	// does: pow( abs( 0.25 - m^2 ) * 4, pow ) peaks at the cell boundary.
	const edgeOn = ( c ) => {
		const m = mod( c.add( half ), one ).sub( half );
		return pow( abs( qtr.sub( m.mul( m ) ).mul( four ) ), edgePow );
	};

	// Weight each axis by how TANGENT it is to the surface. On a +Y face the
	// Y term would otherwise sit at the cell boundary everywhere and wash the
	// whole face out; weighting by (1 - |n.y|) drops it and leaves the X and Z
	// lines, which is exactly what the cube material draws on that face.
	const n = abs( normalLocal );
	// ...and gated per type. A type with no EdgeColor gets no grid at all: the
	// modulous highlight is what the cube path falls back to when a voxel has
	// no texture, not something laid over every surface. Copper is textured and
	// configures no edge, so for copper this is 0 and the grid disappears.
	const edgeEnable = attribute( "edgeOn", "float" );
	const g = min( one,
		edgeOn( p.x ).mul( one.sub( n.x ) )
			.add( edgeOn( p.y ).mul( one.sub( n.y ) ) )
			.add( edgeOn( p.z ).mul( one.sub( n.z ) ) ) ).mul( edgeEnable );

	// TRIPLANAR material sampling.
	//
	// An isosurface has no UVs -- there is no face to parameterise -- so the
	// texture has to come from position. Project the same layer down all three
	// axes and weight each by how much the surface faces that axis; on a flat
	// wall one projection dominates and the other two fade out, and on a bevel
	// they cross-fade, which is what keeps the strokes from smearing.
	//
	// uv is positionLocal in VOXEL units, so one texture tile covers one voxel
	// and the texture lines up with the lattice the modulous grid draws. The
	// layer is the voxel type index straight from the mesher -- no atlas
	// arithmetic, because each layer is its own 0..1 image.
	const texArray = voxelTextureArray();
	const triNormal = abs( normalLocal );
	const wsum = triNormal.x.add( triNormal.y ).add( triNormal.z ).max( float( 1e-4 ) );
	const w = triNormal.div( wsum );

	const sampleLayer = ( layer ) => {
		if( !texArray ) return null;
		// ROUND, do not truncate.
		//
		// The layer is constant across a triangle, but it still travels as an
		// interpolated float, so a fragment sees 25.999997 or 26.000003 rather
		// than 26. int() truncates, so the low side lands on layer 25 -- an
		// unrelated texture -- and the triangle comes out striped in two
		// materials along the interpolation gradient, shifting as the camera
		// moves. Adding a half before truncating makes every fragment of the
		// triangle agree.
		const l = int( layer.max( float( 0 ) ).add( float( 0.5 ) ) );
		return texture( texArray, vec2( p.z, p.y ) ).depth( l ).mul( w.x )
			.add( texture( texArray, vec2( p.x, p.z ) ).depth( l ).mul( w.y ) )
			.add( texture( texArray, vec2( p.x, p.y ) ).depth( l ).mul( w.z ) );
	};

	// Face colour per material: the array texture where the type has a layer,
	// its configured FaceColor where it does not (ZVOXEL_DRAWINFO_SHADER types,
	// which own a tile only as an inventory icon). Negative layer means "no
	// texture", so the select is what keeps BlackRock's black-face/blue-edge
	// look while copper gets its brushed strokes.
	const layerA = attribute( "matLayer", "vec2" ).x, layerB = attribute( "matLayer", "vec2" ).y;
	const colorA = attribute( "color", "vec3" ), colorB = attribute( "color2", "vec3" );
	const sA = sampleLayer( layerA ), sB = sampleLayer( layerB );
	const matA = sA ? select( layerA.lessThan( float( 0 ) ), colorA, sA.rgb ) : colorA;
	const matB = sB ? select( layerB.lessThan( float( 0 ) ), colorB, sB.rgb ) : colorB;
	const faceAttr = mix( matA, matB, attribute( "matBlend", "float" ) );

	// Edge colour stays per-vertex configuration -- it is what a scanner or a
	// border effect would vary, and it never comes from the texture. The cube
	// path draws exactly this pair (geometrybuffer.js makeVoxCube).
	const edgeColor = attribute( "edgeColor", "vec3" );

	// edge_only: the glow pass renders scene2 a SECOND time and adds the
	// bloomed result over the normal pass. The cube material exposes this
	// uniform through userData.edgeOnly so glow.renderer.js can switch it, and
	// in that pass it emits ONLY the glowing edges.
	//
	// Without it a material renders fully lit in both passes, so every sector
	// contributes its full brightness twice -- which is why the scene got
	// steadily lighter as more smooth sectors streamed in.
	const edgeOnly = uniform( 0 );
	const litColor = mix( faceAttr, edgeColor, g );
	const glowColor = edgeColor.mul( g );          // lines only, no surface
	sharedMaterial.colorNode = select( edgeOnly.greaterThan( float( 0.5 ) ),
		glowColor, litColor );

	// glow.renderer.js looks for exactly this.
	sharedMaterial.userData.edgeOnly = edgeOnly;

	// Exposed for tuning without an edit: material.uniforms.edge_pow.value etc.
	sharedMaterial.uniforms = {
		unit, edge_pow: edgePow, edge_only: edgeOnly,
	};
	sharedTexture = texArray;
	return sharedMaterial;
}

// Border behaviour when a neighbouring sector is not loaded. See the design
// note: these are not three variants of one thing. `inside`/`outside` are pad
// VALUES; `open` is a cell range (skip the boundary cells entirely).
export const BORDER = {
	// Beyond the edge is solid: rock continues, no false cliff. Right when you
	// are inside a body digging outward.
	inside  : "inside",
	// Beyond the edge is empty: the sector caps itself. Right for a finite
	// body, where the void outside is the truth rather than a placeholder, and
	// the safer default while streaming because it is always watertight.
	outside : "outside",
	// Assert nothing: emit no geometry touching the border and let whoever
	// owns the other side draw it. NOT watertight -- collision can fall through
	// a gap that exists only because a sector has not arrived yet.
	open    : "open",
};

// Build the padded scalar field and material array for a sector.
//
// The grid is N+2 on each axis: samples at voxel centres give only (N-1)^3
// cells across N samples, so without a border ring the surface would stop one
// voxel short on every face. Sample i corresponds to voxel (i-1).
// `dropMinusRing` is the plus-edge-ownership rule below, and it is right for
// MT2 and WRONG for the dual. They need different grids, because their cells
// cover different things:
//
//   MT2 emits geometry for every CELL of the grid, so with a ring on both sides
//   its cells span voxel pairs (-1,0) ... (N-1,N) and the neighbour's first
//   cell is that same (N-1,N). Overlap; drop the minus ring and they tile.
//
//   The dual emits a face around each grid EDGE, built from the ring of CELLS
//   sharing it -- so an edge needs cells on both sides of it, and the faces it
//   can complete are a cell short at each end. With the minus ring its edges
//   cover voxel rows 0 ... N-1: exactly this sector, tiling with the neighbour
//   with neither gap nor overlap. WITHOUT it they cover 1 ... N-1, and row 0 is
//   covered by nobody -- an open strip one voxel wide along every join.
//
// Measured on a sphere across a sector boundary: as one sector the dual gives
// 30532 triangles and no boundary edges; split in two it gave 29780 and 440
// open edges, split in four 28708 and 1068. MT2 gives 11808 and zero however
// it is split.
export function buildField( sector, border = BORDER.outside, dropMinusRing = true ) {
	const cluster = sector.cluster;
	// Per axis, not one N. World sectors are cubic, but a cluster need not be:
	// the front page's text clusters are 80 x 8 x 1, one voxel deep.
	const NX = cluster.sectorSizeX, NY = cluster.sectorSizeY, NZ = cluster.sectorSizeZ;

	const types = Voxelarium.Voxels.types;
	const voidType = types[ 0 ];
	// NB voxels are read through `from`, which is this sector for the interior
	// and a neighbour for the border ring -- so there are no hoisted
	// sector.data references here to accidentally use for a border sample.

	// Index map for type objects -> indices, same approach the codec uses.
	const typeIndex = new Map();
	types.forEach( ( t, i ) => { if( t && !typeIndex.has( t ) ) typeIndex.set( t, i ); } );

	const padValue = border === BORDER.inside ? 1 : VOID_FIELD;

	// Neighbour lookup, cached per offset.
	//
	// The border ring must come from the ADJACENT SECTORS, not from a constant.
	// Padding it with a constant makes every sector cap itself at its own
	// edges, and where two sectors meet you get a crease down the join -- both
	// surfaces curving away to their own boundary instead of continuing into
	// each other. The pad mode is only the fallback for a neighbour that has
	// not arrived.
	//
	// Looked up through cluster.getSector( ..., true ) rather than
	// sector.near_sectors because the ring includes edges and corners, which
	// need diagonal neighbours; near_sectors only holds the six faces.
	const neighbours = new Map();
	const neighbourAt = ( sx, sy, sz ) => {
		const k = sx + "," + sy + "," + sz;
		if( neighbours.has( k ) ) return neighbours.get( k );
		const found = cluster.getSector(
			sector.pos.x + sx, sector.pos.y + sy, sector.pos.z + sz, true ) || null;
		neighbours.set( k, found );
		return found;
	};
	// A neighbour only counts once it has voxels to read.
	const usable = ( sx, sy, sz ) => {
		const n = neighbourAt( sx, sy, sz );
		return !!( n && n.data?.data );
	};

	// EACH SECTOR OWNS ITS PLUS EDGE; the minus edge belongs to the neighbour.
	//
	// Samples sit at voxel centres, so a cell lies BETWEEN two of them: with the
	// ring on both sides the cells span voxel pairs (-1,0), (0,1) ... (N-1,N).
	// The +x neighbour's own first cell is its (-1,0), which in world terms is
	// that same (N-1,N) -- so the cell on a shared face was meshed TWICE, once
	// by each sector, from identical samples. Measured on a live world: the two
	// meshes carried bit-identical vertices on their shared plane, 4004 of them
	// on one face of one sector, 5.1% of that sector's geometry for a single
	// face. Six faces, so roughly a third of all isosurface geometry was a
	// coincident duplicate -- paid for in memory, in fill, and in the z-fighting
	// two surfaces in the same place produce.
	//
	// Dropping the MINUS ring makes the ranges contiguous instead of
	// overlapping: this sector meshes (0,1) ... (N-1,N) and the next starts at
	// (N,N+1). Every cell is meshed exactly once, by the sector on its minus
	// side, which still reads across the join through its own plus ring.
	//
	// Only where that neighbour EXISTS, though. Nothing else will ever draw the
	// cell otherwise, so a sector at the edge of the streamed region, and every
	// sector of a finite cluster -- the front page's text is one sector, one
	// voxel deep, with no neighbours in any direction -- keeps its minus ring
	// and caps itself as before. The choice is per axis and re-made on every
	// mesh, so when the minus neighbour does arrive this sector is rebuilt
	// (see remeshSector) and gives the cell up then.
	const lowRing = dropMinusRing
		? [ !usable( -1, 0, 0 ), !usable( 0, -1, 0 ), !usable( 0, 0, -1 ) ]
		: [ true, true, true ];
	// Voxel index of grid sample 0 on each axis: -1 with a minus ring, 0 without.
	const base = [ lowRing[0] ? -1 : 0, lowRing[1] ? -1 : 0, lowRing[2] ? -1 : 0 ];
	const DX = NX + 1 + ( lowRing[0] ? 1 : 0 );
	const DY = NY + 1 + ( lowRing[1] ? 1 : 0 );
	const DZ = NZ + 1 + ( lowRing[2] ? 1 : 0 );
	const data = new Float32Array( DX * DY * DZ );
	const elem = new Uint16Array( DX * DY * DZ );

	for( let z = 0; z < DZ; z++ ) {
		for( let y = 0; y < DY; y++ ) {
			for( let x = 0; x < DX; x++ ) {
				// x fastest, then y, then z -- the order MT2 indexes with
				// (z*dim0*dim1 + y*dim0 + x).
				const di = ( z * DY + y ) * DX + x;
				const vx = x + base[0], vy = y + base[1], vz = z + base[2];

				// Border ring: read the neighbouring sector so the two surfaces
				// continue into each other instead of each capping itself.
				let from = sector, lx = vx, ly = vy, lz = vz;
				if( vx < 0 || vy < 0 || vz < 0 || vx >= NX || vy >= NY || vz >= NZ ) {
					const sx = vx < 0 ? -1 : vx >= NX ? 1 : 0;
					const sy = vy < 0 ? -1 : vy >= NY ? 1 : 0;
					const sz = vz < 0 ? -1 : vz >= NZ ? 1 : 0;
					const near = neighbourAt( sx, sy, sz );
					if( !near || !near.data?.data ) {
						// Not loaded. `open` would mean skipping the cells that
						// touch this ring; inside/outside assert a value.
						data[ di ] = padValue;
						elem[ di ] = 0;
						continue;
					}
					from = near;
					lx = vx - sx * NX; ly = vy - sy * NY; lz = vz - sz * NZ;
				}

				const si = from.getOffset( lx, ly, lz );
				const t = from.data.data[ si ];
				const m = from.data.mass[ si ];
				const ti = t && t !== voidType ? ( typeIndex.get( t ) ?? 0 ) : 0;

				// Not this mesher's layer -> solid, but barely.
				//
				// A location is meshed twice over one grid and each pass draws
				// only its own, so no triangle for a rigid block is wanted from
				// here. But "not drawn by me" is not the same as "empty": empty
				// makes the terrain close around the block and lay a face on its
				// faces. RIGID_FIELD keeps the block out of this mesh while
				// keeping the terrain out of its volume -- see the note above.
				//
				// elem stays 0: the sliver of surface this leaves inside the
				// block is hidden by the cube mesh, and it should not claim a
				// material and tint the terrain blending into it.
				if( ti && !isIsoLayer( ti, t ) ) {
					data[ di ] = RIGID_FIELD;
					elem[ di ] = 0;
					continue;
				}

				// mass IS the field when the generator supplied one: a signed
				// density over [-1,+1] whose zero crossing is the surface, so
				// it can sit anywhere inside a voxel. That sub-voxel freedom is
				// the entire reason to mesh an isosurface rather than cubes.
				//
				// A voxel may legitimately be rock at a NEGATIVE density -- the
				// eroded outer shell of a body, or something part-mined -- so
				// the type is not what decides inside from outside. Only the
				// sign does.
				if( typeof m === "number" && m !== 0 ) {
					data[ di ] = m;
					elem[ di ] = t && t !== voidType ? ( typeIndex.get( t ) ?? 0 ) : 0;
					continue;
				}

				// No density (a sector stored before density existed, or a
				// hand-filled one): fall back to a binary field from the type.
				// Correct, but the surface can then only land on cell
				// boundaries -- it will look like the cube mesher.
				if( !t || t === voidType ) {
					data[ di ] = VOID_FIELD;
					elem[ di ] = 0;
				} else {
					data[ di ] = 1;
					elem[ di ] = typeIndex.get( t ) ?? 0;
				}
			}
		}
	}

	// `base` is the voxel index of grid sample 0 per axis -- -1 where a minus
	// ring was kept, 0 where it was dropped -- so callers can turn a grid
	// coordinate back into a position. `lowRing` says which faces carry a ring,
	// which blurField needs to know what is interior.
	return { data, elem, dims: [ DX, DY, DZ ], base, lowRing, N: NX, NX, NY, NZ };
}

// Keep the tetrahedron split a function of WORLD position, not of this grid.
//
// Marching tetrahedra alternates how it cuts each cube, on the parity of the
// cell's coordinates -- and MT2 tests the parity of its own grid indices. That
// was fine while every sector's grid started at the same offset (voxel -1) and
// sector sizes were even, because then local parity and world parity agreed by
// luck. Dropping the minus ring moves a grid's origin by one, so a sector that
// dropped it tessellated its cubes the OPPOSITE way from the neighbour meshing
// the cell next door -- and a tessellation mismatch across a join is exactly
// what pulls a one-voxel feature apart. Measured: 84 vertices' worth of
// difference between the same sphere meshed as two sectors and as one.
//
// So shift the checkerboard by however far this grid's origin is from the
// convention MT2 assumes. The sector's own position is in it too, which makes
// this correct for odd sector sizes as well -- those were already inconsistent
// between neighbours and nothing noticed, since the world is 32 cubed.
function tetParity( sector, field ) {
	const b = field.base;
	const sum = sector.pos.x * field.NX + sector.pos.y * field.NY
		+ sector.pos.z * field.NZ + b[0] + b[1] + b[2];
	// +3 so that the all-rings-kept case (base -1,-1,-1) comes out 0, i.e.
	// unchanged from what this produced before there was a choice.
	return ( ( sum + 3 ) & 1 ) ? 1 : 0;
}

// Round off a field in place, N passes of a 7-tap average.
//
// Only useful where the field is BINARY. A generated world carries real
// densities and its surface already sits wherever the generator put it; but a
// field built from types alone is +-1, so every crossing lands exactly halfway
// between two samples -- on a cell face -- and marching tetrahedra then draws
// the same shape the cube mesher does, give or take the diagonal chamfers its
// tessellation puts on corners. Averaging gives the crossings somewhere else to
// be. It also shrinks the shape at convex corners, which is the rounding.
//
// The border ring is left alone: it is what makes the mesh watertight, and
// pulling it toward its neighbours opens the cap.
function blurField( field, passes ) {
	const [ DX, DY, DZ ] = field.dims;
	const src = field.data;
	const planeStride = DX * DY;
	// Where the interior starts depends on whether this axis kept its minus
	// ring: with one, sample 0 is ring and the interior begins at 1; without,
	// sample 0 IS interior. The plus ring is always the last sample.
	const [ lx, ly, lz ] = field.lowRing
		? field.lowRing.map( r => r ? 1 : 0 ) : [ 1, 1, 1 ];
	let a = src, b = new Float32Array( src.length );
	for( let p = 0; p < passes; p++ ) {
		b.set( a );
		for( let z = lz; z < DZ - 1; z++ )
			for( let y = ly; y < DY - 1; y++ )
				for( let x = lx; x < DX - 1; x++ ) {
					const i = ( z * DY + y ) * DX + x;
					// Average over the INTERIOR neighbours only. The border ring
					// is an assertion about what lies outside the sector, not a
					// sample of it, and averaging against it drags the whole
					// field toward that assertion. On a text cluster -- one
					// voxel deep, so both z neighbours are ring -- two passes
					// pulled every glyph negative and the letters vanished.
					let sum = a[ i ], n = 1;
					if( x > lx )     { sum += a[ i - 1 ]; n++; }
					if( x < DX - 2 ) { sum += a[ i + 1 ]; n++; }
					if( y > ly )     { sum += a[ i - DX ]; n++; }
					if( y < DY - 2 ) { sum += a[ i + DX ]; n++; }
					if( z > lz )     { sum += a[ i - planeStride ]; n++; }
					if( z < DZ - 2 ) { sum += a[ i + planeStride ]; n++; }
					b[ i ] = sum / n;
				}
		const t = a; a = b; b = t;
	}
	if( a !== src ) src.set( a );
}

// The geometryHelper dual-marching-tetrahedra expects, collecting into plain
// arrays instead of a GridGeometryBuffer.
//
// 3D3 does not return geometry -- it calls addPoint/addFace as it walks the
// field and leaves the result in whatever it was given. Everything it passes is
// what the other buffers already carry, just packed per call rather than per
// attribute array, so the adapter only has to keep it.
//
// `types1` is a FLAG, not data: 3D3 tests for it to decide whether the helper
// wants per-corner materials (six types and three deltas per face) or a single
// normal. We want the per-corner path, which is the same information MT2
// returns in types1/types2/deltas.
function dualHelper() {
	const pts = [], norms = [], faces = [];
	return {
		types1 : true,
		// ( p, texture, uv, edgeColor, faceColor, normal, pow, useTexture,
		//   flat, decal, modulous, type1, type2, typeDelta ) -> { id }
		// The caller does `p.id = returned.id + 1` and later passes `id - 1` as
		// a face corner, so this id is a plain 0-based index.
		addPoint( p, tex, uv, ec, fc, n, pow, ut, flat, dt, mod, type1, type2, typeDelta ) {
			const id = pts.length;
			pts.push( [ p[0], p[1], p[2] ] );
			norms.push( n ? [ n[0], n[1], n[2] ] : null );
			return { id };
		},
		addFace( a, b, c, n, invert, faceTypes, faceDeltas ) {
			faces.push( { a, b, c,
				t : faceTypes ? faceTypes.slice() : [ 0,0,0,0,0,0 ],
				d : faceDeltas ? faceDeltas.slice() : [ 0.5, 0.5, 0.5 ] } );
			return faces.length - 1;
		},
		markDirty() {},
		pts, norms, faces,
	};
}

// Same as meshSector, through dual marching tetrahedra instead.
//
// The two differ in where the vertices come from -- MT2 puts one on each
// crossed edge, the dual puts one per cell and joins them -- so this is the
// comparison worth looking at, not a different way of drawing the same points.
// Half a voxel, added to every 3D3 vertex. See the note at the position write.
const DUAL_SHIFT = 0.5;

export function meshSectorDual( sector, opts = {} ) {
	const border = opts.border || BORDER.outside;
	const cluster = sector.cluster;
	const s = cluster.voxelUnitSize;

	// Ring on BOTH sides -- see the note on dropMinusRing. The dual's faces are
	// already a cell short at each end, so the symmetric grid is what makes its
	// coverage come out as exactly this sector's voxels.
	const field = buildField( sector, border, false );
	if( opts.blur > 0 ) blurField( field, opts.blur );

	// 3D3 is a SIGNED DISTANCE mesher: negative is inside. Voxelarium's field
	// is a DENSITY: positive is inside. Convert at the seam.
	//
	// The two conventions are opposite and 3D3 is self-consistent about its own
	// -- the crossing code negates on read so that its `d > 0` means inside
	// ("d is > 0 and e < 0 which puts e outside and d inside"), and the face
	// orientation reads the raw value with "inside (data < 0) corners". Both
	// agree that the input is an SDF. Handed a density instead, every tet is
	// classified the wrong way round, and the surface comes out correct in
	// POSITION but wound inside-out: measured on a sphere of radius 10 in one
	// sector, marching tetrahedra gave a signed volume of +4167.9 against a
	// true 4188.8, and the dual gave -4162.4. Right magnitude, wrong sign --
	// every triangle facing in.
	//
	// MT2 does the same conversion, just on its own read (`d ? -d : -1e-30`).
	// Done in place because buildField hands back a fresh array each call and
	// nothing below this reads field.data.
	for( let i = 0; i < field.data.length; i++ ) field.data[ i ] = -field.data[ i ];

	const helper = dualHelper();
	dmt3( field.data, field.dims, {
		geometryHelper : helper,
		elements : { data: field.elem },
		smoothShade : !!opts.smoothShade,
		// Same reason as meshSector: 3D3 splits cubes on the parity of its own
		// grid indices, so two dual sectors whose grids start at different
		// offsets would tessellate inconsistently where they meet.
		parity : tetParity( sector, field ),
	} );
	if( !helper.faces.length ) return null;

	const ox = sector.pos.x * field.NX * s;
	const oy = sector.pos.y * field.NY * s;
	const oz = sector.pos.z * field.NZ * s;

	const n = helper.faces.length * 3;
	const position = new Float32Array( n * 3 );
	const color1 = new Float32Array( n * 3 );
	const color2 = new Float32Array( n * 3 );
	const edges  = new Float32Array( n * 3 );
	const layers = new Float32Array( n * 2 );
	const blend  = new Float32Array( n );
	const edgeOn = new Float32Array( n );

	// Per corner, 3D3 hands over the two materials of the crossed edge and how
	// far along it the vertex sits -- the same triple MT2 reports per vertex,
	// so the material resolution below is the same as meshSector's.
	const weight = new Map();
	const addCorner = ( t1, t2, f, into, scale ) => {
		if( t1 ) into.set( t1, ( into.get( t1 ) || 0 ) + f * scale );
		if( t2 ) into.set( t2, ( into.get( t2 ) || 0 ) + ( 1 - f ) * scale );
	};

	for( let fi = 0; fi < helper.faces.length; fi++ ) {
		const face = helper.faces[ fi ];
		const idx = [ face.a, face.b, face.c ];

		weight.clear();
		for( let c = 0; c < 3; c++ )
			addCorner( face.t[ c*2 ], face.t[ c*2 + 1 ], face.d[ c ], weight, 1 );
		let mA = 0, wA = -1, mB = 0, wB = -1;
		for( const [ m, w ] of weight ) {
			if( w > wA ) { mB = mA; wB = wA; mA = m; wA = w; }
			else if( w > wB ) { mB = m; wB = w; }
		}
		if( !mB ) mB = mA;

		const cA = typeColors( mA ), cB = typeColors( mB );
		const lA = layerOf( mA ), lB = layerOf( mB );
		const ec = cA.edge;
		const eon = cA.hasEdge ? 1 : 0;

		for( let c = 0; c < 3; c++ ) {
			const v = helper.pts[ idx[ c ] ];
			const o = fi * 3 + c;
			if( !v ) continue;
			// `base` is the voxel index of grid sample 0 on each axis, which
			// is -1 only where the minus ring was kept -- see buildField.
			// Hard-coding -0.5 here assumed it always was.
			// DUAL_SHIFT: 3D3 reports a vertex relative to its cell's CORNER
			// where MT2 reports it relative to the sample, so the dual's output
			// lands half a voxel low on every axis.
			//
			// Measured by evaluating the DENSITY FIELD at each mesh's vertices
			// -- a vertex that sits on the surface reads 0 -- over one real
			// sector: MT2 averaged 0.0017, while the dual averaged a fully
			// saturated 1.0 as written, and 0.0041 once shifted by exactly +0.5
			// on all three axes. -0.5 leaves it at 1.0 and +1 gives 0.93, so it
			// is this and not a near miss.
			//
			// NB the field test is the one that can see this; comparing the two
			// meshes' vertices to each other cannot. Their vertices sample the
			// surface at different places by construction (MT2 one per crossed
			// EDGE, the dual one per CELL), so a nearest-vertex distance between
			// them reads about half a voxel whether or not either is correct.
			position[ o*3 + 0 ] = ox + ( v[0] + field.base[0] + 0.5 + DUAL_SHIFT ) * s;
			position[ o*3 + 1 ] = oy + ( v[1] + field.base[1] + 0.5 + DUAL_SHIFT ) * s;
			position[ o*3 + 2 ] = oz + ( v[2] + field.base[2] + 0.5 + DUAL_SHIFT ) * s;

			color1[ o*3 + 0 ] = cA.face[0];
			color1[ o*3 + 1 ] = cA.face[1];
			color1[ o*3 + 2 ] = cA.face[2];
			color2[ o*3 + 0 ] = cB.face[0];
			color2[ o*3 + 1 ] = cB.face[1];
			color2[ o*3 + 2 ] = cB.face[2];
			edges[ o*3 + 0 ] = ec[0];
			edges[ o*3 + 1 ] = ec[1];
			edges[ o*3 + 2 ] = ec[2];

			layers[ o*2 + 0 ] = lA;
			layers[ o*2 + 1 ] = lB;

			let b = 0;
			if( mB !== mA ) {
				weight.clear();
				addCorner( face.t[ c*2 ], face.t[ c*2 + 1 ], face.d[ c ], weight, 1 );
				const a = weight.get( mA ) || 0, bb = weight.get( mB ) || 0;
				if( a + bb > 0 ) b = bb / ( a + bb );
			}
			blend[ o ] = b;
			edgeOn[ o ] = eon;
		}
	}

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( "position", new THREE.BufferAttribute( position, 3 ) );
	geometry.setAttribute( "color", new THREE.BufferAttribute( color1, 3 ) );
	geometry.setAttribute( "color2", new THREE.BufferAttribute( color2, 3 ) );
	geometry.setAttribute( "edgeColor", new THREE.BufferAttribute( edges, 3 ) );
	geometry.setAttribute( "matLayer", new THREE.BufferAttribute( layers, 2 ) );
	geometry.setAttribute( "matBlend", new THREE.BufferAttribute( blend, 1 ) );
	geometry.setAttribute( "edgeOn", new THREE.BufferAttribute( edgeOn, 1 ) );
	geometry.computeVertexNormals();

	return geometry;
}

// Mesh a sector into a THREE.BufferGeometry positioned in CLUSTER space, to
// match what the cube mesher produces (it bakes Sector_Display_* into vertex
// positions, so sector meshes need a parent and no transform).
//
// Coordinate mapping: sample i is voxel (i-1), whose centre sits at
// (i-1+0.5)*voxelSize. So a mesher output coordinate g maps to
// (g - 0.5) * voxelSize. That is what makes the isosurface land on the same
// planes as the cube mesher's faces -- without it the surface sits half a
// voxel off, which is the bias to watch for if this ever looks shifted.
export function meshSector( sector, opts = {} ) {
	const border = opts.border || BORDER.outside;
	const cluster = sector.cluster;
	const s = cluster.voxelUnitSize;

	const field = buildField( sector, border );
	if( opts.blur > 0 ) blurField( field, opts.blur );
	const result = mt2( field.data, field.dims,
		{ elements: { data: field.elem }, parity: tetParity( sector, field ) } );

	const verts = result.vertices;
	if( !verts.length ) return null;

	// Sector origin in cluster space, same expression the cube mesher uses.
	// Per axis, because a cluster need not be cubic -- see buildField.
	const ox = sector.pos.x * field.NX * s;
	const oy = sector.pos.y * field.NY * s;
	const oz = sector.pos.z * field.NZ * s;

	// NON-INDEXED, one vertex per triangle corner.
	//
	// Not for the normals (flat shading would have been reason enough) but for
	// the MATERIAL LAYERS. A layer index cannot be interpolated: a triangle
	// whose corners carry layers 1 and 26 would sample every layer in between
	// across its face, painting a band of unrelated textures. Expanding the
	// triangles lets each one carry a constant layer pair, so only the blend
	// factor -- a float, which interpolates correctly -- varies across it.
	//
	// `faces` is an array of [a,b,c] triples, not a flat index list.
	const faces = result.faces;
	const t1 = result.types1, t2 = result.types2, td = result.deltas;
	const n = faces.length * 3;

	const position = new Float32Array( n * 3 );
	const color1 = new Float32Array( n * 3 );   // material A, flat colour
	const color2 = new Float32Array( n * 3 );   // material B, flat colour
	const edges  = new Float32Array( n * 3 );
	const layers = new Float32Array( n * 2 );   // array-texture layer, -1 = none
	const blend  = new Float32Array( n );       // 0 = all A, 1 = all B
	const edgeOn = new Float32Array( n );       // 1 only where EdgeColor is configured

	// Material weight per voxel type across one triangle, reused per face.
	const weight = new Map();
	// Contribution of one corner: each non-void end of the crossed edge, by how
	// far along the crossing sits. deltas is the position along the edge -- at 1
	// the vertex sits on the `types1` end, at 0 on the `types2` end.
	//
	// Void contributes nothing. Every vertex is on a crossing, so one end is
	// void by definition; counting it dragged every surface halfway toward the
	// fallback grey no matter what it was made of.
	const addCorner = ( i, into, scale ) => {
		const i1 = t1 ? t1[ i ] : 0, i2 = t2 ? t2[ i ] : 0;
		const f = td ? td[ i ] : 0.5;
		if( i1 ) into.set( i1, ( into.get( i1 ) || 0 ) + f * scale );
		if( i2 ) into.set( i2, ( into.get( i2 ) || 0 ) + ( 1 - f ) * scale );
	};

	for( let fi = 0; fi < faces.length; fi++ ) {
		const face = faces[ fi ];

		// The triangle's two dominant materials, over all three corners.
		weight.clear();
		addCorner( face[0], weight, 1 );
		addCorner( face[1], weight, 1 );
		addCorner( face[2], weight, 1 );
		let mA = 0, wA = -1, mB = 0, wB = -1;
		for( const [ m, w ] of weight ) {
			if( w > wA ) { mB = mA; wB = wA; mA = m; wA = w; }
			else if( w > wB ) { mB = m; wB = w; }
		}
		if( !mA ) mA = 0;
		if( !mB ) mB = mA;              // single material: both ends the same

		const cA = typeColors( mA ), cB = typeColors( mB );
		const lA = layerOf( mA ), lB = layerOf( mB );
		// Edge colour and whether there IS an edge both follow the dominant
		// material -- it is configuration, and a seam between two types is not
		// worth a second edge attribute.
		const ec = cA.edge;
		const eon = cA.hasEdge ? 1 : 0;

		for( let c = 0; c < 3; c++ ) {
			const vi = face[ c ];
			const o = fi * 3 + c;
			const v = verts[ vi ];
			// `base` is the voxel index of grid sample 0 on each axis, which
			// is -1 only where the minus ring was kept -- see buildField.
			// Hard-coding -0.5 here assumed it always was.
			position[ o*3 + 0 ] = ox + ( v[0] + field.base[0] + 0.5 ) * s;
			position[ o*3 + 1 ] = oy + ( v[1] + field.base[1] + 0.5 ) * s;
			position[ o*3 + 2 ] = oz + ( v[2] + field.base[2] + 0.5 ) * s;

			color1[ o*3 + 0 ] = cA.face[0];
			color1[ o*3 + 1 ] = cA.face[1];
			color1[ o*3 + 2 ] = cA.face[2];
			color2[ o*3 + 0 ] = cB.face[0];
			color2[ o*3 + 1 ] = cB.face[1];
			color2[ o*3 + 2 ] = cB.face[2];
			edges[ o*3 + 0 ] = ec[0];
			edges[ o*3 + 1 ] = ec[1];
			edges[ o*3 + 2 ] = ec[2];

			layers[ o*2 + 0 ] = lA;
			layers[ o*2 + 1 ] = lB;

			// This corner's own mix, expressed on the triangle's (A,B) basis.
			let b = 0;
			if( mB !== mA ) {
				weight.clear();
				addCorner( vi, weight, 1 );
				const a = weight.get( mA ) || 0, bb = weight.get( mB ) || 0;
				if( a + bb > 0 ) b = bb / ( a + bb );
			}
			blend[ o ] = b;
			edgeOn[ o ] = eon;
		}
	}

	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute( "position", new THREE.BufferAttribute( position, 3 ) );
	geometry.setAttribute( "color", new THREE.BufferAttribute( color1, 3 ) );
	geometry.setAttribute( "color2", new THREE.BufferAttribute( color2, 3 ) );
	geometry.setAttribute( "edgeColor", new THREE.BufferAttribute( edges, 3 ) );
	geometry.setAttribute( "matLayer", new THREE.BufferAttribute( layers, 2 ) );
	geometry.setAttribute( "matBlend", new THREE.BufferAttribute( blend, 1 ) );
	geometry.setAttribute( "edgeOn", new THREE.BufferAttribute( edgeOn, 1 ) );
	// Non-indexed, so this gives true face normals.
	geometry.computeVertexNormals();

	return geometry;
}
