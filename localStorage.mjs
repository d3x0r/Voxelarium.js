// A localStorage shim that actually persists, so identity survives a restart.
//
// This used to be an in-memory Map, which meant getItem("playerId") returned
// undefined on every launch no matter how faithfully setItem had been called
// the run before.
//
// The backing file is chosen by DATA_STORE, which is what makes multiple
// instances possible: each store holds its own playerId, so each instance is a
// different player with its own world.
//
//   set DATA_STORE=.data/alice.json
//   go.bat
//
// Unset, it falls back to .data/localStorage.jsox in the working directory.
//
// Storage goes through sack.Volume() rather than node:fs, and the payload is
// JSOX rather than JSON -- same as the rest of the project, and it means a
// value that is a Date or a typed array round-trips as itself instead of
// decaying to a string.

import { sack } from "@d3x0r/sack-gui";
import { JSOX } from "jsox";

const STORE_PATH = globalThis.process?.env?.DATA_STORE
	|| ".data/localStorage.jsox";

const vol = sack.Volume();
let storage = new Map();

try {
	const raw = vol.read( STORE_PATH );
	if( raw ) {
		const text = typeof raw === "string" ? raw : raw.toString();
		if( text.trim().length )
			storage = new Map( Object.entries( JSOX.parse( text ) ) );
	}
} catch( err ) {
	// A damaged or absent store should cost you your session, not your launch.
	console.warn( "localStorage:", STORE_PATH, "not read -", err.message,
		"- starting empty" );
}

let writeFailed = false;

function flush() {
	try {
		vol.write( STORE_PATH, JSOX.stringify( Object.fromEntries( storage ) ) );
		writeFailed = false;
	} catch( err ) {
		// Warn once rather than on every set, but do warn -- silently failing
		// to persist is exactly the bug this file was written to fix.
		if( !writeFailed ) {
			writeFailed = true;
			console.warn( "localStorage: cannot write", STORE_PATH, "-", err.message );
		}
	}
}

globalThis.localStorage = {
	// NB values are stored as given, NOT coerced to strings the way the browser
	// does. Existing callers rely on that -- playerId may arrive as a number
	// from the server and be read back expecting a number. JSOX preserves the
	// type through the file too.
	getItem( name ) {
		const v = storage.get( name );
		return v === undefined ? null : v;
	},
	setItem( name, val ) {
		storage.set( name, val );
		flush();
		return val;
	},
	removeItem( name ) {
		if( storage.delete( name ) ) flush();
	},
	clear() {
		storage.clear();
		flush();
	},
	key( i ) {
		return [ ...storage.keys() ][ i ] ?? null;
	},
	get length() { return storage.size; },

	// Where this instance's identity actually lives, for diagnosing "why is it
	// a new world again".
	get path() { return STORE_PATH; },
};

console.log( "localStorage:", STORE_PATH,
	storage.size ? `(${storage.size} keys)` : "(new/empty)" );
