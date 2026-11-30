// Positional hashing: the whole basis for stateless world generation.
//
// Blackvoxel's ZWorldGenesis does the same thing with ZLightSpeedRandom --
// RandomGen.GetNumber(rx) is keyed on the coordinate, not drawn from a stream.
// That is what makes GenerateSector a pure function of Pos_x/y/z: no seeding
// order, no accumulated state, so any sector can be produced at any time by any
// process and come out identical. Everything else in the generator service
// depends on that property, including the decision to treat storage as a cache
// rather than a source of truth.
//
// Mixing is a 3-round multiply-rotate followed by an avalanche finisher. All
// arithmetic is kept in uint32 via Math.imul and >>> 0, because a plain `*`
// loses the low bits to float64 rounding once the product passes 2^53 and the
// result stops being reproducible across engines.

const P1 = 0x9e3779b1;
const P2 = 0x85ebca77;
const P3 = 0xc2b2ae3d;
const P4 = 0x7feb352d;

function rotl( v, n ) {
	return ( ( v << n ) | ( v >>> ( 32 - n ) ) ) >>> 0;
}

export function hash3( x, y, z, seed ) {
	let h = seed >>> 0;
	h = rotl( Math.imul( h ^ ( x | 0 ), P1 ) >>> 0, 13 );
	h = rotl( Math.imul( h ^ ( y | 0 ), P2 ) >>> 0, 13 );
	h = rotl( Math.imul( h ^ ( z | 0 ), P3 ) >>> 0, 13 );
	h ^= h >>> 16;
	h = Math.imul( h, P4 ) >>> 0;
	h ^= h >>> 15;
	return h >>> 0;
}

// [0,1). The extra `salt` lets one coordinate yield several independent values
// -- a body's radius and its three jitter offsets all come from the same cell.
export function hashUnit( x, y, z, seed, salt = 0 ) {
	return hash3( x, y, z, ( seed ^ Math.imul( salt + 1, P2 ) ) >>> 0 ) / 4294967296;
}

// Trilinearly interpolated value noise on a lattice of `scale` voxels. Used to
// push body surfaces off being perfect spheres; cheap, and deterministic in the
// same way the rest of this is.
export function valueNoise( x, y, z, seed, scale ) {
	const fx = x / scale, fy = y / scale, fz = z / scale;
	const ix = Math.floor( fx ), iy = Math.floor( fy ), iz = Math.floor( fz );
	const tx = fx - ix, ty = fy - iy, tz = fz - iz;

	// Smoothstep, so the lattice does not show up as visible creases.
	const sx = tx * tx * ( 3 - 2 * tx );
	const sy = ty * ty * ( 3 - 2 * ty );
	const sz = tz * tz * ( 3 - 2 * tz );

	const c = ( dx, dy, dz ) => hash3( ix + dx, iy + dy, iz + dz, seed ) / 4294967296;

	const x00 = c( 0, 0, 0 ) * ( 1 - sx ) + c( 1, 0, 0 ) * sx;
	const x10 = c( 0, 1, 0 ) * ( 1 - sx ) + c( 1, 1, 0 ) * sx;
	const x01 = c( 0, 0, 1 ) * ( 1 - sx ) + c( 1, 0, 1 ) * sx;
	const x11 = c( 0, 1, 1 ) * ( 1 - sx ) + c( 1, 1, 1 ) * sx;

	const y0 = x00 * ( 1 - sy ) + x10 * sy;
	const y1 = x01 * ( 1 - sy ) + x11 * sy;

	return y0 * ( 1 - sz ) + y1 * sz;
}
