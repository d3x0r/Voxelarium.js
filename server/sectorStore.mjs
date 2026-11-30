import { l } from "./db.local.mjs";

// Durable storage for sectors a player has CHANGED.
//
// The important design point, and the reason the old code's problem was never
// really "saving failed": because generation is a pure function of position
// (services/worldgen/server/hash.mjs), an untouched sector does not need to be
// stored at all -- it can be reproduced exactly, forever, from the world's
// seed. Writing generated sectors would mean persisting an entire universe to
// record the fact that nobody has been there.
//
// So this holds only player edits, and a miss is not an error: it means "ask
// the generator". A fresh world is zero rows, and it grows only where someone
// has actually dug.
//
// Keys are flat strings rather than a nested index so a lookup is one storage
// get with no tree to walk or keep consistent.

// Keyed by cluster as well as world. Sector coordinates are CLUSTER-LOCAL, so
// every body in a world has a sector at 0,0,0 -- two asteroids would otherwise
// overwrite each other's origin sector. Clusters without an id are ephemeral
// (title text, menu items) and never reach this module at all.
function key( worldId, clusterId, x, y, z ) {
	return "sec/" + worldId + "/" + ( clusterId || "-" )
		+ "/" + ( x | 0 ) + "," + ( y | 0 ) + "," + ( z | 0 );
}

// Resolves to { data, generatorVersion, modified } or null when this sector has
// never been edited.
export async function load( worldId, clusterId, x, y, z ) {
	if( !l.storage ) return null;
	try {
		const rec = await l.storage.get( key( worldId, clusterId, x, y, z ) );
		return rec || null;
	} catch( err ) {
		// A miss and a failure are different things, and conflating them is how
		// you get silent data loss: a failure that reads as a miss would be
		// regenerated and then overwritten by the next edit. Say so, and treat
		// it as a miss only because there is nothing better to do mid-request.
		console.warn( "sectorStore: read failed for", key( worldId, clusterId, x, y, z ),
			"-", err.message );
		return null;
	}
}

// `data` is a voxelCodec Uint8Array.
export async function store( worldId, clusterId, x, y, z, data, generatorVersion, dens ) {
	if( !l.storage ) throw new Error( "sectorStore: object storage is not open yet" );
	const id = key( worldId, clusterId, x, y, z );
	await l.storage.put( {
		id,
		world : worldId,
		cluster : clusterId || null,
		x: x | 0, y: y | 0, z: z | 0,
		data,
		// Signed density, quantised (src/voxelCodec.mjs). Must persist: once a
		// voxel can be rock at density -0.4, that number is not derivable from
		// the type, so a mined surface would snap back to block planes on
		// reload without it. Null for sectors stored before density existed --
		// the client falls back to deriving a binary field from types.
		dens: dens || null,
		generatorVersion : generatorVersion ?? null,
		modified : new Date(),
	}, { id } );
	return id;
}

export { key };
