import sack from "sack.vfs";
import { JSOX } from "jsox";
import * as generators from "./generators/index.mjs";

// World descriptors.
//
// A "world" here is a few dozen bytes -- id, generator type, seed, generator
// version, and any config overriding the generator's defaults. It is NOT the
// voxels. Because generation is a pure function of position, the descriptor is
// the entire durable identity of a world: hand the same descriptor to any
// instance of this service and you get the same universe back, voxel for voxel.
//
// That is why this file persists so little, and why the voxelarium server can
// treat its own sector storage as a cache that only has to hold sectors a
// player actually changed.

const STORE_PATH = globalThis.process?.env?.WORLDGEN_STORE
	|| ".data/worlds.jsox";

const vol = sack.Volume();
const worlds = new Map();

try {
	const raw = vol.read( STORE_PATH );
	const text = raw && ( typeof raw === "string" ? raw : raw.toString() );
	if( text && text.trim().length )
		for( const [ id, w ] of Object.entries( JSOX.parse( text ) ) )
			worlds.set( id, w );
} catch( err ) {
	console.warn( "worldgen: cannot read", STORE_PATH, "-", err.message,
		"- starting with no worlds" );
}

let writeFailed = false;

// The store lives in a subdirectory, which on a fresh checkout does not exist.
// That has to be made before the write rather than discovered by it: vol.write
// into a missing directory reports false on Windows and SEGFAULTS the process on
// Linux (sack_filesys_open called fileno() on fopen's NULL result -- fixed in
// SACK's winfiles.c, but a deployed build may predate the fix, and this service
// crashing on the first createWorld is not worth the dependency). mkdir makes
// intermediate directories and is quiet when the path is already there.
function ensureStoreDir() {
	const cut = Math.max( STORE_PATH.lastIndexOf( "/" ), STORE_PATH.lastIndexOf( "\\" ) );
	if( cut > 0 ) vol.mkdir( STORE_PATH.slice( 0, cut ) );
}

function flush() {
	try {
		ensureStoreDir();
		// write() REPORTS failure rather than throwing, so a false return has to
		// be turned into one or a store that never persisted stays silent.
		if( !vol.write( STORE_PATH, JSOX.stringify( Object.fromEntries( worlds ) ) ) )
			throw new Error( "write to " + STORE_PATH + " refused" );
		writeFailed = false;
	} catch( err ) {
		if( !writeFailed ) {
			writeFailed = true;
			console.warn( "worldgen: cannot write", STORE_PATH, "-", err.message,
				"- worlds will not survive a restart" );
		}
	}
}

export function create( { type = "asteroids", seed, config, name } = {} ) {
	const gen = generators.get( type );
	if( !gen )
		throw new Error( "worldgen: no generator named '" + type + "' (have "
			+ generators.list().map( g => g.name ).join( ", " ) + ")" );

	const world = {
		id               : sack.Id(),
		type,
		// An explicit seed makes a world reproducible from the descriptor alone.
		seed             : ( seed >>> 0 ) || ( Math.random() * 0x100000000 ) >>> 0,
		generatorVersion : gen.version ?? 1,
		config           : config || {},
		name             : name || type,
		// Which voxel types this world can contain. A client that trusts this
		// loads three types for an asteroid field rather than walking the whole
		// inventory a request at a time. Null means the generator would not
		// commit to a list, and the client must fall back to loading everything
		// -- better slow than rendering voxels it has no type for.
		types            : typeof gen.types === "function"
			? gen.types( config || {} ) : null,
		created          : new Date(),
	};
	worlds.set( world.id, world );
	flush();
	console.log( "worldgen: created world", world.id, world.type, "seed", world.seed );
	return world;
}

export function get( id ) {
	return worlds.get( id ) || null;
}

export function list() {
	return [ ...worlds.values() ];
}

// Forget a world. Returns the descriptor that was removed, or null if there was
// no such id.
//
// This deletes the world's entire durable IDENTITY: because generation is a
// pure function of (descriptor, position), dropping the descriptor is what makes
// the universe unreachable -- there is nothing else of it here to delete. What
// it does NOT touch is the voxelarium server's sector storage, which holds the
// sectors players edited; see the note on handleDeleteWorld in server/pawn.mjs
// for why those are left behind and what it would take to reclaim them.
export function remove( id ) {
	const world = worlds.get( id );
	if( !world ) return null;
	worlds.delete( id );
	flush();
	console.log( "worldgen: deleted world", id, world.type, world.name ?? "" );
	return world;
}

// True when a world was made by an older build of its generator, so cached
// sectors for it cannot be trusted. Callers decide what to do about it --
// regenerate, or pin the world to its old version.
export function isStale( world ) {
	const gen = generators.get( world.type );
	return !!gen && ( gen.version ?? 1 ) !== world.generatorVersion;
}
