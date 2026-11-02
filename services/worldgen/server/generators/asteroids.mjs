import { hash3, hashUnit, valueNoise } from "../hash.mjs";

// Asteroid field generator.
//
// Bodies live on a coarse lattice: space is divided into cells of
// `cellSectors` sectors on a side, and each cell either holds one body or does
// not, decided by hashing the cell coordinate. The body's centre is jittered
// inside its cell and its radius drawn from the same cell hash, so a body is
// entirely determined by which cell it belongs to -- no neighbour needs to be
// consulted, and a sector can be generated without generating anything around
// it.
//
// That lattice is also what bounds the work. A body reaches at most maxRadius
// voxels from its centre, so only cells within that distance of the sector can
// possibly contribute, and the search is a small fixed box rather than a scan
// of the field.
//
// Surfaces are pushed off true spheres by value noise on the voxel position.
// The threshold is radius * (1 - amplitude + 2*amplitude*noise), so a body
// keeps its overall size while gaining lumps and hollows at the lattice scale.

export const name = "asteroids";
export const version = 1;

export const defaults = {
	// Cell edge in sectors. This is the knob that decides how populated the
	// belt feels, and it bites harder than it looks: a cell is cellSectors^3
	// sectors of volume but holds at most ONE body, so going from 2 to 4 cuts
	// density by eight. At 4 with radius<=22 the field was 99% empty sectors --
	// astronomically truthful, unplayable.
	cellSectors : 2,
	density     : 0.5,      // fraction of cells holding a body
	minRadius   : 8,        // voxels
	maxRadius   : 26,
	roughness   : 0.35,     // 0 = spheres, 0.5 = very lumpy
	// Width, in voxels, over which density runs from +1 to -1 across the
	// surface. ~1 gives a crossing that can sit anywhere within a voxel
	// (smooth); much less than 1 snaps back toward block planes; much more
	// smears the surface into a soft blob and loses the silhouette.
	falloff     : 1.2,
	noiseScale  : 7,        // voxels per noise lattice step
	oreChance   : 0.04,     // fraction of body voxels that become ore
	oreScale    : 3,        // ore clumping, in voxels
	palette     : { void: 0, rock: 1, ore: 26 },
};

// DIAGNOSTIC: force the rock type that NEWLY GENERATED sectors use.
//
//   WORLDGEN_ROCK=next   one past the configured rock -- 1 (BlackRockType)
//                        becomes 2 (BlackRock Orange), which is obvious
//   WORLDGEN_ROCK=<id>   a specific global voxel type id
//
// This answers "did that sector come back from storage, or was it generated
// again?", which nothing else in the system can tell you by looking. A stored
// sector keeps the types it was SAVED with, so once the generator is pointed at
// a different rock the two are different colours: orange is a sector the
// generator just made, black is one that came out of storage with somebody's
// edits in it. A world that quietly re-generates over saved sectors, or a
// restored sector that is silently being replaced, shows up immediately.
//
// Deliberately an environment override rather than a world config value: the
// point is to look at an EXISTING world without creating a new one, and
// config lives in the descriptor, which is fixed at creation.
//
// It is safe with respect to the descriptor's `types` manifest -- the override
// is applied by types() as well -- and the client loads the whole inventory
// anyway, so a type outside the manifest still renders.
const ROCK_ENV = globalThis.process?.env?.WORLDGEN_ROCK;

function paletteFor( cfg ) {
	const palette = { ...defaults.palette, ...( cfg.palette || {} ) };
	if( ROCK_ENV === "next" ) palette.rock = palette.rock + 1;
	else if( ROCK_ENV ) {
		const id = Number( ROCK_ENV );
		if( Number.isFinite( id ) ) palette.rock = id;
	}
	return palette;
}

if( ROCK_ENV )
	console.log( "worldgen: WORLDGEN_ROCK=" + ROCK_ENV,
		"-> generated rock is type", paletteFor( {} ).rock,
		"(stored sectors keep whatever they were saved with)" );

// Every global voxel type this generator can ever emit, for a given config.
//
// This goes into the world descriptor so a client can load just these instead
// of walking the whole inventory: an asteroid field uses three types, against
// the several hundred in src/voxels/inventory.jsox, each of which costs its own
// HTTP request today. A generator that cannot answer this honestly should not
// implement it -- an incomplete manifest means voxels arriving as types the
// client never fetched.
export function types( config ) {
	const cfg = { ...defaults, ...( config || {} ) };
	return [ ...new Set( Object.values( paletteFor( cfg ) ) ) ]
		.sort( ( a, b ) => a - b );
}

// Salts, so one cell coordinate yields independent values.
const SALT_EXISTS = 0, SALT_JX = 1, SALT_JY = 2, SALT_JZ = 3, SALT_RADIUS = 4;

function bodyInCell( cx, cy, cz, seed, cfg, cellVoxels ) {
	if( hashUnit( cx, cy, cz, seed, SALT_EXISTS ) >= cfg.density ) return null;

	// Keep the centre off the cell walls so adjacent bodies rarely fuse.
	const margin = cfg.maxRadius * 0.5;
	const span = Math.max( 1, cellVoxels - margin * 2 );

	return {
		x : cx * cellVoxels + margin + hashUnit( cx, cy, cz, seed, SALT_JX ) * span,
		y : cy * cellVoxels + margin + hashUnit( cx, cy, cz, seed, SALT_JY ) * span,
		z : cz * cellVoxels + margin + hashUnit( cx, cy, cz, seed, SALT_JZ ) * span,
		r : cfg.minRadius + hashUnit( cx, cy, cz, seed, SALT_RADIUS )
			* ( cfg.maxRadius - cfg.minRadius ),
	};
}

// sx,sy,sz are SECTOR coordinates; size is the sector edge in voxels.
// Returns a Uint16Array of global voxel type ids in x-fastest order, matching
// the client's sector storage (see setCube's loop nesting in src/sector.js).
export function generate( world, sx, sy, sz, size ) {
	const cfg = { ...defaults, ...( world.config || {} ) };
	const palette = paletteFor( cfg );
	const seed = world.seed >>> 0;

	const out = new Uint16Array( size * size * size );   // zero-filled = void
	if( palette.void !== 0 ) out.fill( palette.void );

	// Parallel signed density field. -1 is vacuum: NOT 0, which the mesher
	// treats as barely-solid and which gives the surface nowhere to sit.
	const dens = new Float32Array( size * size * size ).fill( -1 );

	// NB the lattice is measured in SECTORS, so the cell size -- and therefore
	// every body's cell, centre and radius -- depends on the `size` this call
	// was made with. Two calls for the same world with different sector sizes
	// describe two different universes, not two views of one. It holds today
	// because every caller passes 32, but `size` travels on the wire from the
	// client (pawn.handleLoadSector passes msg.size, which is per-cluster), so
	// a cluster with a different sector size in the same world would quietly
	// generate different terrain. Left as it is rather than redefined in
	// voxels: changing it would move every body in every existing world.
	const cellVoxels = cfg.cellSectors * size;

	// Sector bounds in world voxels.
	const ox = sx * size, oy = sy * size, oz = sz * size;

	// Only cells whose body could reach this sector matter.
	//
	// The reach is the LUMPIEST radius, not the plain one. A body's surface is
	// pushed out to r * (1 + roughness) by the noise -- the same figure the
	// rejection test below and the fill loop both use -- so searching only
	// maxRadius out understates it by a third: 26 against 35.06 at the defaults.
	//
	// It does not bite at those defaults, and that is luck rather than design.
	// Measured against a brute-force scan over every cell within three cells of
	// each voxel, across eight sectors and 262144 voxels, the old bound missed
	// nothing -- the jitter margin keeps a body's centre maxRadius/2 inside its
	// cell, which happens to leave about four voxels of slack. Narrow the cells
	// or raise maxRadius and that slack goes negative, and a body would then be
	// found when generating the sector it sits in and NOT found when generating
	// a sector it reaches into: the same world voxel generated two ways, which
	// is a seam that no amount of re-meshing can fix.
	const reach = cfg.maxRadius * ( 1 + cfg.roughness );
	const c0x = Math.floor( ( ox - reach ) / cellVoxels );
	const c1x = Math.floor( ( ox + size + reach ) / cellVoxels );
	const c0y = Math.floor( ( oy - reach ) / cellVoxels );
	const c1y = Math.floor( ( oy + size + reach ) / cellVoxels );
	const c0z = Math.floor( ( oz - reach ) / cellVoxels );
	const c1z = Math.floor( ( oz + size + reach ) / cellVoxels );

	const bodies = [];
	for( let cz = c0z; cz <= c1z; cz++ )
		for( let cy = c0y; cy <= c1y; cy++ )
			for( let cx = c0x; cx <= c1x; cx++ ) {
				const b = bodyInCell( cx, cy, cz, seed, cfg, cellVoxels );
				if( !b ) continue;
				// Reject bodies that cannot touch this sector: nearest point of
				// the sector box to the centre, against the lumpiest radius.
				const maxR = b.r * ( 1 + cfg.roughness );
				const nx = Math.max( ox, Math.min( b.x, ox + size ) );
				const ny = Math.max( oy, Math.min( b.y, oy + size ) );
				const nz = Math.max( oz, Math.min( b.z, oz + size ) );
				const dx = b.x - nx, dy = b.y - ny, dz = b.z - nz;
				if( dx * dx + dy * dy + dz * dz <= maxR * maxR ) bodies.push( b );
			}

	if( !bodies.length ) return { types: out, density: dens };   // wholly void

	for( const b of bodies ) {
		// Clamp the fill loop to the body's own box intersected with the sector,
		// so a small body in a corner does not cost a full sector sweep.
		const maxR = b.r * ( 1 + cfg.roughness );
		const lx0 = Math.max( 0, Math.floor( b.x - maxR ) - ox );
		const lx1 = Math.min( size - 1, Math.ceil( b.x + maxR ) - ox );
		const ly0 = Math.max( 0, Math.floor( b.y - maxR ) - oy );
		const ly1 = Math.min( size - 1, Math.ceil( b.y + maxR ) - oy );
		const lz0 = Math.max( 0, Math.floor( b.z - maxR ) - oz );
		const lz1 = Math.min( size - 1, Math.ceil( b.z + maxR ) - oz );

		for( let lz = lz0; lz <= lz1; lz++ ) {
			const wz = oz + lz, ddz = wz - b.z;
			for( let ly = ly0; ly <= ly1; ly++ ) {
				const wy = oy + ly, ddy = wy - b.y;
				const row = ( lz * size + ly ) * size;
				for( let lx = lx0; lx <= lx1; lx++ ) {
					const wx = ox + lx, ddx = wx - b.x;
					const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
					if( d2 > maxR * maxR ) continue;

					const n = valueNoise( wx, wy, wz, seed, cfg.noiseScale );
					const threshold = b.r * ( 1 - cfg.roughness + 2 * cfg.roughness * n );

					// Signed density rather than a yes/no test.
					//
					// The distance to the body's surface is already known here;
					// the old code threw it away and emitted a binary in/out,
					// which is why even a correct isosurface reproduced block
					// planes. Expressed as a signed value over a one-voxel
					// falloff, the crossing can land ANYWHERE inside a voxel --
					// that sub-voxel freedom is the whole reason to mesh an
					// isosurface instead of cubes.
					//
					// +1 well inside, -1 well outside, crossing 0 at the
					// surface. Several bodies can overlap, so take the maximum:
					// density is a union of fields, and the nearer surface wins.
					const dist = Math.sqrt( d2 );
					let density = ( threshold - dist ) / cfg.falloff;
					if( density > 1 ) density = 1;
					else if( density < -1 ) density = -1;

					const di = row + lx;
					if( density <= dens[ di ] ) continue;    // another body is closer
					dens[ di ] = density;

					// Type follows the sign: a voxel is only material once the
					// field says it has substance. Keeping the invariant
					// `type === Void  <=>  density === -1` matters because every
					// emptiness test in the client is `t === voidType`.
					if( density <= -1 ) { out[ di ] = palette.void; continue; }

					// Ore clumps rather than speckles: quantise the position so
					// neighbouring voxels draw the same value.
					const oq = cfg.oreScale;
					const isOre = hashUnit( Math.floor( wx / oq ), Math.floor( wy / oq ),
						Math.floor( wz / oq ), seed, 7 ) < cfg.oreChance;

					out[ di ] = isOre ? palette.ore : palette.rock;
				}
			}
		}
	}

	// Both planes: types for material identity, density for the surface.
	return { types: out, density: dens };
}
