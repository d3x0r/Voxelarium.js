import { Voxelarium } from "./Voxelarium.core.js"

// Give a glyph a SIGNED DISTANCE instead of an on/off field.
//
// A TI-99/4A character is an 8x8 bitmap, and a bitmap has no diagonals -- it
// has stairs. Meshed from a binary field every one of those steps is a
// separate 1x1 feature with void on both sides of it, so marching tetrahedra
// (either one) has no choice but to draw each step as its own lump. That is the
// blobby chain of beads you get on a letter's diagonal stroke, and no amount of
// smoothing the MESH fixes it: the information that the steps are one straight
// edge is simply not in the field.
//
// It is in the DISTANCES, though. Replace "solid or not" with "how far from the
// edge", and a staircase of pixels whose distances run 0.5, 1.5, 0.5, 1.5 ...
// has a zero crossing that lies along the true diagonal, because the crossing
// between two samples is interpolated. That is the grey-scale fill: not a
// coverage estimate per pixel, but the distance field the coverage would
// approximate.
//
// Written into `mass`, which is where the isosurface reads its field from (see
// sectorIsosurface.buildField -- a non-zero mass IS the field). The voxel TYPES
// are left exactly as they were, so the cube mesher is unaffected and a page
// can switch meshers without rebuilding its text.
//
// 2D on purpose: these clusters are one voxel deep, and the depth is a slab
// that the border ring already caps. Distances are measured in the XY plane.
// `bias` dilates the glyph: the field is a signed distance, so adding a
// constant to it moves the surface outward by that much, everywhere and
// evenly.
//
// It is here because of what marching tetrahedra does to a THIN feature. Each
// cell is split into tets by a parity -- (x+y+z)&1 in MT2's inner loop -- and
// the two orientations cut a cell along opposite diagonals. A stroke one pixel
// wide has no waist to spare: where it runs along the parity's own diagonal it
// meshes solidly, and where it runs across it the surface can pinch off between
// two tets and the stroke breaks. An X breaks on one of its two arms and not
// the other, which is the giveaway that it is the parity and not the glyph.
//
// Half a pixel of dilation gives the waist something to lose. It fattens the
// whole glyph, which is the trade: thin strokes stay connected, counters (the
// hole in an A) get smaller.
export function antialiasTextCluster( cluster, radius = 3, bias = 0 ) {
	for( const sector of cluster.SectorList )
		antialiasTextSector( sector, radius, bias );
}

export function antialiasTextSector( sector, radius = 3, bias = 0 ) {
	const cluster = sector.cluster;
	const NX = cluster.sectorSizeX, NY = cluster.sectorSizeY, NZ = cluster.sectorSizeZ;
	const voidType = Voxelarium.Voxels.types[ 0 ];

	const solidAt = ( x, y, z ) => {
		if( x < 0 || y < 0 || x >= NX || y >= NY ) return false;
		const t = sector.data.data[ sector.getOffset( x, y, z ) ];
		return !!t && t !== voidType;
	};

	for( let z = 0; z < NZ; z++ ) {
		for( let y = 0; y < NY; y++ ) {
			for( let x = 0; x < NX; x++ ) {
				const solid = solidAt( x, y, z );

				// Distance to the nearest cell of the OPPOSITE kind. Brute
				// force over a small window: a glyph is eight pixels tall, so
				// the window is the whole interesting neighbourhood anyway, and
				// a transform would cost more to read than to run.
				let best = radius + 1;
				for( let dy = -radius; dy <= radius; dy++ ) {
					for( let dx = -radius; dx <= radius; dx++ ) {
						// Outside the sector counts as empty, so a stroke that
						// runs to the edge still gets a face there.
						if( solidAt( x + dx, y + dy, z ) === solid ) continue;
						const d = Math.sqrt( dx*dx + dy*dy );
						if( d < best ) best = d;
					}
				}

				// -0.5 puts the zero at the pixel BOUNDARY, which is where the
				// binary field put it: a solid cell against an empty one reads
				// +0.5 and -0.5, crossing at the midpoint, so a straight edge
				// lands exactly where it did before. Only the diagonals move.
				let v = ( best - 0.5 ) * ( solid ? 1 : -1 ) + bias;
				if( v > 1 ) v = 1;
				if( v < -1 ) v = -1;
				// Never exactly zero -- the isosurface reads 0 as "no field,
				// derive from the type", which would undo this for that cell.
				if( v === 0 ) v = solid ? 1e-3 : -1e-3;

				sector.data.mass[ sector.getOffset( x, y, z ) ] = v;
			}
		}
	}
}
