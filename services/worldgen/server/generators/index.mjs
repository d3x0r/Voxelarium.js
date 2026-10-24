// Generator registry, keyed by world type.
//
// A world descriptor names its generator by `type`, and carries the seed and
// the generator version it was created against. Nothing here holds world state:
// a generator is (world, sectorPos) -> voxels and nothing else, which is what
// lets the service be stateless and lets the caller treat storage as a cache.
//
// `version` matters as much as the generator itself. Blackvoxel stamps
// GeneratorVersion and ZoneVersion into every sector it makes (ZWorldGenesis.h,
// GenerateSector) so that changing a generator later does not silently leave a
// world half old and half new -- stored sectors can be recognised as stale and
// regenerated. Bump a generator's version whenever its output changes for the
// same seed, or existing worlds will quietly disagree with themselves at the
// boundary between what was cached and what is newly made.

import * as asteroids from "./asteroids.mjs";

const generators = new Map();

export function register( generator ) {
	if( !generator?.name || typeof generator.generate !== "function" )
		throw new Error( "worldgen: a generator needs a name and a generate()" );
	generators.set( generator.name, generator );
	return generator;
}

export function get( type ) {
	return generators.get( type ) || null;
}

export function list() {
	return [ ...generators.values() ].map( g => ( {
		name: g.name,
		version: g.version ?? 1,
		defaults: g.defaults ?? {},
	} ) );
}

register( asteroids );

// The Blackvoxel zone generators (ZoneMap/RingNum driven terrain -- Flat2,
// BigMountainsV2, mapped terrain, water) would register here as another entry.
// They need the 128x128 zone tables and the canva bitmaps ported first; nothing
// in this service assumes a generator is procedural rather than table-driven.

export { generators };
