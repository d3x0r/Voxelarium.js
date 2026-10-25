// Nearest-first ordering of sector offsets around a centre.
//
// This is the request/provide order for streaming: the sector you are standing
// in must arrive before the one at the edge of view, or the world builds
// outside-in and you spend the whole time looking at a hole.
//
// Replaces src/sectorsphere.js, which was never usable -- a half-finished C#
// transliteration (`static void PartSort( uint Start, ... )` inside an object
// literal) that is not valid JavaScript and that nothing imports.
//
// Lives on the server, not the client, because the server is what has to walk
// it: it owns the per-client "already sent" set and has to consult storage for
// player-modified sectors, so it would have to traverse the order anyway. A
// client-side index would duplicate it and save nothing.
//
// Horizontal and vertical range are separate. A belt or a landscape is far
// wider than it is tall, and a cubic range spends most of its sectors on empty
// space above and below the player.

const cache = new Map();

function key( h, v ) { return h + "x" + v; }

// Returns a frozen array of { x, y, z, d2 } offsets, ordered nearest-first.
// Built once per (h,v) pair and reused -- it depends only on the radii, never
// on where the player is.
export function sphere( rangeH, rangeV ) {
	const h = Math.max( 0, rangeH | 0 );
	const v = Math.max( 0, rangeV === undefined ? rangeH : rangeV | 0 );
	const k = key( h, v );

	const hit = cache.get( k );
	if( hit ) return hit;

	const out = [];
	for( let z = -h; z <= h; z++ )
		for( let y = -v; y <= v; y++ )
			for( let x = -h; x <= h; x++ ) {
				// Ellipsoid, not a box: normalise each axis by its own radius
				// so the corners of the range are excluded rather than being
				// the furthest thing you load.
				const nx = x / ( h || 1 ), ny = y / ( v || 1 ), nz = z / ( h || 1 );
				const n2 = nx*nx + ny*ny + nz*nz;
				if( n2 > 1.0001 ) continue;
				out.push( { x, y, z, d2: x*x + y*y + z*z } );
			}

	// Nearest first. Ties broken by axis so the order is stable across runs --
	// an unstable order would make "what did I send you" sets differ between
	// server restarts for no reason.
	out.sort( ( a, b ) => a.d2 - b.d2
		|| a.y - b.y || a.z - b.z || a.x - b.x );

	const frozen = Object.freeze( out.map( Object.freeze ) );
	cache.set( k, frozen );
	return frozen;
}

// How many sectors a given range covers -- for sanity-checking a request before
// walking it. A range of 8 horizontal is already ~1700 sectors.
export function count( rangeH, rangeV ) {
	return sphere( rangeH, rangeV ).length;
}
