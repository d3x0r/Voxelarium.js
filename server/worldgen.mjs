import { Protocol } from "sack.vfs/client-protocol";

// Client for the world generation service (services/worldgen).
//
// Generation lives in its own process because it is pure CPU with no shared
// state -- see services/worldgen/server/hash.mjs for why that holds. The game
// server only ever asks it questions; it never tells it anything, so losing the
// connection costs availability, never consistency.
//
// Requests are matched by `tag` rather than by order, because the service makes
// no ordering promise and sectors are generated independently.

const ADDRESS = process.env.WORLDGEN_URL
	|| ( "ws://localhost:" + ( process.env.WORLDGEN_PORT || 7998 ) + "/" );

const REQUEST_TIMEOUT = Number( process.env.WORLDGEN_TIMEOUT ) || 15000;

const pending = new Map();
const outbox = [];          // requests made before the socket opened
let nextTag = 1;
let conn = null;
let connected = false;
let warnedDown = false;

function settle( tag, err, value ) {
	const entry = pending.get( tag );
	if( !entry ) return;                 // already timed out
	pending.delete( tag );
	clearTimeout( entry.timer );
	if( err ) entry.reject( err ); else entry.resolve( value );
}

function open() {
	if( conn ) return conn;

	conn = new Protocol( ADDRESS, "WORLDGEN" );

	// NB handlers take ( ws, msg ) as separate arguments. sack's Events spreads
	// an array payload into the callback when enableArrayArgs is set, and
	// client-node-protocol dispatches `this.on( msg.op, [ws,msg] )` -- so a
	// handler written as ( [ , msg ] ) destructures the WEBSOCKET and dies with
	// "object is not iterable".
	conn.on( "open", () => {
		connected = true;
		warnedDown = false;
		console.log( "worldgen: connected to", ADDRESS );
		// Anything asked for before the socket finished opening was parked
		// rather than thrown away -- sending early just logs "not in open
		// readystate" and drops the message, which would hang the request
		// until its timeout.
		const queued = outbox.splice( 0, outbox.length );
		for( const msg of queued ) {
			try { conn.send( msg ); }
			catch( err ) { settle( msg.tag, err ); }
		}
	} );

	conn.on( "close", () => {
		connected = false;
		// Fail everything in flight rather than let callers hang until their
		// own timeouts. The client-protocol reconnects on its own.
		for( const tag of [ ...pending.keys() ] )
			settle( tag, new Error( "worldgen connection closed" ) );
	} );

	// Every reply carries the tag it was asked with; `world` replies are tagged
	// too so createWorld/getWorld can share the mechanism.
	const reply = ( ws, msg ) => settle( msg?.tag, null, msg );
	conn.on( "sector", reply );
	conn.on( "sectors", reply );
	conn.on( "world", reply );
	conn.on( "worlds", reply );
	conn.on( "generators", reply );

	// One "error" event carries two unrelated things: a transport failure from
	// the socket, and an {op:"error"} reply from the service. A tag tells them
	// apart -- only the service's replies have one.
	conn.on( "error", ( ws, info ) => {
		if( info && info.tag !== undefined ) {
			settle( info.tag, new Error( info.message || "worldgen error" ) );
			return;
		}
		if( !warnedDown ) {
			warnedDown = true;
			console.warn( "worldgen: cannot reach", ADDRESS,
				"- sectors cannot be generated until it is up." );
		}
	} );

	return conn;
}

function request( op, body ) {
	const c = open();
	const tag = nextTag++;

	return new Promise( ( resolve, reject ) => {
		const timer = setTimeout( () => {
			pending.delete( tag );
			reject( new Error( "worldgen: " + op + " timed out after "
				+ REQUEST_TIMEOUT + "ms" ) );
		}, REQUEST_TIMEOUT );

		pending.set( tag, { resolve, reject, timer } );

		const msg = { op, tag, ...body };
		if( !connected ) { outbox.push( msg ); return; }

		try {
			c.send( msg );
		} catch( err ) {
			settle( tag, err );
		}
	} );
}

export function createWorld( opts = {} ) {
	return request( "createWorld", opts ).then( m => m.world );
}

// Resolves with the descriptor, or NULL when the service looked and does not
// have it. A rejection means the question could not be asked at all -- see the
// note on handleLoadWorld in server/pawn.mjs for why those two must not be
// collapsed, and the getWorld handler in the service for the half of this that
// lives over there.
export function getWorld( id ) {
	return request( "getWorld", { id } ).then( m => m.world || null );
}

export function listWorlds() {
	return request( "listWorlds", {} ).then( m => m.worlds );
}

// Resolves with the deleted descriptor. Rejects if the service does not know
// that id -- which is the one answer a caller must not read as success, since
// "already gone" and "I could not ask" look alike from here and only the
// service can tell them apart.
export function deleteWorld( id ) {
	return request( "deleteWorld", { id } ).then( m => m.world );
}

// Resolves to the service's sector reply: { data, empty, uniform, size, ... }.
export function generateSector( world, x, y, z, size ) {
	return request( "generateSector", { world, x, y, z, size } );
}

// `sectors` is an array of {x,y,z}. Resolves to the service's reply, whose
// `sectors` array carries a `data` payload per entry in the same order.
export function generateSectors( world, sectors, size ) {
	return request( "generateSectors", { world, sectors, size } );
}

export function isConnected() { return connected; }
