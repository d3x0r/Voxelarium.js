
import {l} from "./db.local.mjs"
import {Inventory} from "./Inventory.mjs"
import {code} from "./db.mjs"
import {JSOX} from "jsox"
import * as worldgen from "./worldgen.mjs"
import * as sectorStore from "./sectorStore.mjs"
import { sphere } from "./sectorSphere.mjs"

// Ceiling on what a client may ask for. A range of 8 horizontal is already
// ~770 sectors; without a cap a client could ask for a number that takes the
// server minutes to walk and megabytes to send.
const MAX_RANGE = 8;

// Sectors per generator batch. Big enough that latency stops dominating, small
// enough that the nearest ones arrive and mesh while the rest are still being
// made -- a single huge batch would deliver everything at once, after a pause.
const STREAM_BATCH = 32;

const nearThreshold = 250;
const nearThreshold2 = nearThreshold*nearThreshold;

// Artificial latency, for testing interpolation and prediction against
// something other than a loopback connection.
//
//   VOX_LATENCY_MS=120   delay every server -> client message by 120ms
//   VOX_JITTER_MS=40     plus up to 40ms of random variation
//
// Applied to ALL outbound traffic, not just position updates, because a real
// link delays everything -- a test where sector loads are instant but moves
// are slow would hide ordering bugs rather than expose them.
const LATENCY_MS = Number( process.env.VOX_LATENCY_MS ) || 0;
const JITTER_MS = Number( process.env.VOX_JITTER_MS ) || 0;

if( LATENCY_MS || JITTER_MS )
	console.log( "artificial latency:", LATENCY_MS + "ms +/-" + JITTER_MS + "ms" );

// Whether this server will delete worlds at all -- see handleDeleteWorld. Read
// once, at load, so the answer the world list advertises and the answer the
// delete handler gives cannot disagree.
const ADMIN_ENABLED = !!process.env.VOX_ADMIN_TOKEN;
console.log( ADMIN_ENABLED
	? "admin ops enabled (VOX_ADMIN_TOKEN is set)"
	: "admin ops disabled; set VOX_ADMIN_TOKEN to allow world deletion" );

l.storageSetup.then( ()=>{
	l.storage.addEncoders( [ { tag:"pwn", p:Pawn, f:pawnEncode } ] );
	l.storage.addDecoders( [ { tag:"pwn", p:Pawn, f:pawnDecode } ] );
})

const pawns = [];

export class Pawn {
	x=0;
	y=0;
	z=0;
	X=0;
	Y=0;
	Z=0;
	world_id=null;
	sector={x:0,y:0,z:0};
	id=null;
	name = 'Player One';
	nearPawns = [];
	inventory = new Inventory();
	world = null;
	
	constructor( ){
		pawns.forEach( val=>{			
			if( this.near(val )) {
				this.nearPawns.push( val );
				val.nearPawns.push(this );
			}
		} );
	}

	near(other) {
		const x = (this.x-other.x),y = (this.y-other.y),z = (this.z-other.z);
		if( x*x+y*y+z*z < nearThreshold )
			return true;
		return true; // for now everyone is near everyone else....
	}
	destruct() {
		pawns.delete( this.id );
	}
	connect(ws){
		this.ws = ws;

		// A new connection is a new client with an empty world, so forget what
		// was streamed to the previous one.
		//
		// This matters because a Pawn is not rebuilt per connection:
		// l.storage.get(id) hands back the CACHED instance, so a reconnecting
		// client gets the same object, still believing it has delivered every
		// sector it sent last time. The symptom is a client that streams
		// nothing at all and renders empty space, with the server cheerfully
		// reporting "all 73 already sent".
		this.sentSectors = null;
		this.streaming = false;
		this.needAgain = false;
	}
	handleClose( code, reason ) {
		console.log( "maybe we should stop tracking this client?" );
	}
	send(msg) {
		// Never throw on a dead socket.
		//
		// Every world/sector handler is async, so a client can disconnect
		// between asking and being answered -- during a reconnect, a reload, or
		// just closing the window. That is ordinary. It used to throw out of
		// handleStoreSector, and because the catch block then tried to send an
		// error reply down the same dead socket, it threw a SECOND time with
		// nothing left to catch it and killed the whole server. One client
		// closing its window took everyone's server with it.
		if( !this.ws ) return false;

		if( LATENCY_MS || JITTER_MS ) {
			// Order-preserving: each message is released no earlier than the
			// previous one. Independent timers with random jitter would let
			// messages overtake each other, which is a different and much
			// nastier test than latency alone.
			const wire = JSOX.stringify( msg );
			const delay = LATENCY_MS + ( JITTER_MS ? Math.random() * JITTER_MS : 0 );
			const releaseAt = Math.max( Date.now() + delay, this.nextRelease || 0 );
			this.nextRelease = releaseAt;
			setTimeout( () => {
				try { this.ws?.send( wire ); }
				catch( err ) { /* client went away while this was in flight */ }
			}, Math.max( 0, releaseAt - Date.now() ) );
			return true;
		}

		try {
			this.ws.send( JSOX.stringify( msg ) );
			return true;
		} catch( err ) {
			console.log( "pawn", this.id, "- dropping", msg?.op,
				"reply, client gone:", err.message );
			return false;
		}
	}
        setName(name ) {
        	this.name = name;
                this.store();
        }
        store() {
        	//console.log( "storing pawn...", this );
        	return l.storage.put( this, {id:this.id} )
        }

	handleMessage( msg ) {
		if( msg.op !== "init" ) console.log( "pawn msg:", msg.op );
		if( msg.op === "init" ) {
			const expect = l.expectations.get( msg.sid );
			if( !expect ) {
				console.log( "This is not an expected connection! Protocol negotiation failure." );
			}else {
				console.log( "Server Init side connecting to login info...", expect, msg );
				this.id = expect.user;
				l.expectations.delete( msg.sid );

			}
			console.log( "Load this client's state?", msg );
			if( this.id ) 
				l.storage.get( this.id ).then( (pawn)=>{
					//const pawn = new Pawn(ws );
					this.send( { op:"init", name:this.name, id:this.id } );
				} ).catch( initPawn );
			else 
		        initPawn(this);
			function initPawn(pawn){
				//console.log( "User object doesn't exist yet? ");
                                //const newPawn = 
				l.storage.put( pawn, {id:pawn.id} ).then((id)=>{
					//console.log( "got back same ID?", id, pawn.id );
				} );
				pawn.send( { op:"init", name:pawn.name, id:pawn.id } );
			}
		} else if( msg.op === "setName" ) {
			this.setName( msg.name );
		} else if( msg.op === "loadWorld" ) {
			this.handleLoadWorld( msg );
		} else if( msg.op === "load" ) {
			this.handleLoadSector( msg );
		} else if( msg.op === "store" ) {
			this.handleStoreSector( msg );
		} else if( msg.op === "need" ) {
			this.handleNeed( msg );
		} else if( msg.op === "move" ) {
			this.handleMove( msg );
		} else if( msg.op === "refresh" ) {
			this.handleRefresh( msg );
		} else if( msg.op === "worlds" ) {
			this.handleListWorlds( msg );
		} else if( msg.op === "deleteWorld" ) {
			this.handleDeleteWorld( msg );
		} else {
			console.log( "Unhandled pawn message:", msg);
		}
	}
	// Everyone else currently in the same world as this pawn.
	*peers() {
		for( const other of l.pawns.values() ) {
			if( other === this ) continue;
			if( !other.world_id || other.world_id !== this.world_id ) continue;
			yield other;
		}
	}

	// What other clients need to draw this pawn.
	//
	// TIME SYNCHRONISATION CONVENTION
	//
	// Two timestamps, and they answer different questions:
	//
	//   t   the ACTOR's clock -- when that player says they moved. Useful for
	//       ordering an action against its own sender's history (e.g. ignoring
	//       a move that predates a position already applied). NOT comparable
	//       between players: their machines' clocks disagree by an unknown
	//       amount.
	//   st  THIS SERVER's clock, stamped as the message is built. Every client
	//       estimates one offset against it, so every position from every
	//       player lands on one shared timeline. That is what makes playback
	//       of two remote players mutually consistent.
	//
	// The server can stamp freely because it does not RELAY the client's
	// message -- handleMove reads the fields into the pawn and presence()
	// builds a fresh object. There is no transcode to pay for, and no wrapper
	// or separate clock-bias packet needed: the reference clock rides along
	// with the data it orders.
	presence() {
		return { id:this.id, name:this.name,
			pos:{ x:this.x, y:this.y, z:this.z },
			rot:{ x:this.X, y:this.Y, z:this.Z },
			t: this.actedAt || Date.now(),
			st: Date.now() };
	}

	handleMove( msg ) {
		if( msg.pos ) { this.x = msg.pos.x; this.y = msg.pos.y; this.z = msg.pos.z; }
		if( msg.rot ) { this.X = msg.rot.x; this.Y = msg.rot.y; this.Z = msg.rot.z; }
		// Kept as the sender stamped it, never rewritten to server time: the
		// two clocks mean different things and collapsing them would lose the
		// only record of when the player actually acted.
		this.actedAt = msg.t || Date.now();
		// Position is broadcast but NOT stored on every move -- it changes many
		// times a second and the pawn is written to object storage on world
		// assignment and name change only. It is persisted when the client
		// disconnects, which is the only moment the last position matters.
		const me = this.presence();
		for( const other of this.peers() ) other.send( { op:"player", ...me } );
	}

	// "Hey everyone, refresh."
	//
	// A development command: someone edited a voxel type or replaced a texture
	// and wants every client to rebuild what it derived from it. Sent to the
	// asker as well, since the asker is usually the editor peer and wants to
	// see the result too.
	//
	// Deliberately carries no payload and no diff. Working out what actually
	// changed, and persuading every client to apply exactly that, is a far
	// larger problem than rebuilding -- and rebuilding is seconds, during
	// development, on demand.
	handleRefresh( msg ) {
		const out = { op:"refresh" };
		let n = 1;
		this.send( out );
		for( const other of this.peers() ) { other.send( out ); n++; }
		console.log( "refresh requested by", this.id, "-> sent to", n, "client(s)" );
	}

	// Tell this pawn about everyone already here, and everyone here about it.
	// Called once the world is known, since "same world" is the filter.
	announce() {
		const me = this.presence();
		for( const other of this.peers() ) {
			this.send( { op:"player", ...other.presence() } );
			other.send( { op:"player", ...me } );
		}
	}

	// A pawn keeps the world it was last in. The client asks for one by id, or
	// with no id at all on a first run -- in which case we hand back whichever
	// world the pawn already had, and only make a new one if it truly has none.
	// Minting a world per connect is what made every launch a fresh universe.
	// The worlds this server can offer, for a client that wants to choose one
	// rather than be put back where it was. worldgen has had list() all along
	// (services/worldgen/server/worlds.mjs) and server/worldgen.mjs already
	// relays it -- this is the one hop that was missing.
	//
	// `count` is how many pawns are in each world right now, which the
	// generator cannot know; it lives here.
	async handleListWorlds( msg ) {
		try {
			const worlds = await worldgen.listWorlds();
			const here = new Map();
			for( const pawn of l.pawns.values() )
				if( pawn.world_id )
					here.set( pawn.world_id, ( here.get( pawn.world_id ) || 0 ) + 1 );
			this.send( { op:"worlds", admin: ADMIN_ENABLED,
				worlds: ( worlds || [] ).map( w => ( {
					...w, players: here.get( w.id ) || 0,
					current: w.id === this.world_id,
				} ) ) } );
		} catch( err ) {
			console.warn( "listWorlds failed for pawn", this.id, "-", err.message );
			this.send( { op:"worlds", error: err.message } );
		}
	}

	// Destroy a world. For admin.html; nothing in the game asks for this.
	//
	// Gated on VOX_ADMIN_TOKEN, and REFUSED when that is unset rather than
	// allowed. There is no user database yet -- nothing here can tell an
	// administrator from a visitor -- the game server is reachable from wherever
	// it is hosted, and "delete any world" is as destructive as this protocol
	// gets, so the default has to be off. A shared secret is not real
	// authentication and is not meant to be; it is the smallest thing that keeps
	// the op from existing until someone deliberately turns it on, and it should
	// be replaced when the user-database service lands.
	//
	// Occupied worlds are refused too. Evicting live players is a different
	// feature -- they would need somewhere to go and to be told why -- and
	// deleting the ground from under someone is not a thing to do by accident.
	// The player count travels with the world list, so the page sees it coming.
	//
	// WHAT THIS DOES NOT DELETE: the sectors players edited. Those live in this
	// server's object storage under flat "sec/<world>/<cluster>/x,y,z" keys with
	// no per-world index (see server/sectorStore.mjs -- flat keys are what make
	// a lookup one get with no tree to walk), so they cannot be enumerated and
	// are left behind. They are unreachable, since nothing points at the id any
	// more, but they are not reclaimed. Doing it properly needs an index of
	// which sectors a world has stored, which is a storage-layout decision and
	// not something to improvise inside a delete handler.
	async handleDeleteWorld( msg ) {
		const fail = ( message )=> {
			console.warn( "deleteWorld refused for pawn", this.id, "-", message );
			this.send( { op:"worldDeleted", id: msg.id, error: message } );
		};

		if( !ADMIN_ENABLED )
			return fail( "world deletion is off on this server"
				+ " - set VOX_ADMIN_TOKEN to enable it" );
		if( msg.token !== process.env.VOX_ADMIN_TOKEN )
			return fail( "bad admin token" );
		if( !msg.id ) return fail( "no world id" );

		let players = 0;
		for( const pawn of l.pawns.values() )
			if( pawn.world_id === msg.id ) players++;
		if( players )
			return fail( players + ( players === 1 ? " player is" : " players are" )
				+ " in that world" );

		try {
			const world = await worldgen.deleteWorld( msg.id );
			console.log( "pawn", this.id, "deleted world", msg.id, world?.name ?? "",
				"- its stored sectors are orphaned, not reclaimed" );
			this.send( { op:"worldDeleted", id: msg.id, ok:true, world } );
		} catch( err ) {
			fail( err.message );
		}
	}

	async handleLoadWorld( msg ) {
		try {
			// `create` asks for a NEW world rather than the one this pawn was
			// last in. Without it there is no way to ask: a null id means "give
			// me mine back", and a pawn that already has a world could never
			// get a second one.
			let id = msg.create ? null : ( msg.id || this.world_id );

			let world = null;
			if( id ) {
				// Confirm the generator service still knows it before handing
				// the client an id that will fail on every sector request.
				//
				// "It said no" and "I could not ask" are NOT the same answer,
				// and treating them alike destroyed worlds. getWorld REJECTS
				// when the worldgen link is down or times out
				// (server/worldgen.mjs fails everything in flight on close),
				// and a catch that turned that into null sent this straight
				// down the replacement path: a pawn that connected during a
				// blip -- and the log shows blips, "worldgen: client gone 1006"
				// -- had its perfectly good world swapped for a brand new one,
				// and the new id was then STORED over it. That is the world
				// churn, the orphaned asteroid worlds, and a player's edits
				// left behind in a world nothing points at any more.
				//
				// So: a world back means use it, a null answer means it really
				// is gone and a replacement is right, and a rejection means we
				// do not know -- which is never grounds for discarding what the
				// pawn already had.
				try {
					world = await worldgen.getWorld( id );
				} catch( err ) {
					console.warn( "pawn", this.id, "could not reach worldgen for",
						id, "-", err.message, "- keeping the world, no replacement" );
					this.send( { op:"world", error: "world service unavailable" } );
					return;
				}
				if( !world ) {
					console.warn( "pawn", this.id, "referenced unknown world", id,
						"- creating a replacement" );
					id = null;
				}
			}

			if( !id ) {
				world = await worldgen.createWorld( { type: msg.type || "asteroids",
					name: msg.name } );
				console.log( "pawn", this.id, "assigned new world", world.id );
			}

			if( this.world_id !== world.id ) {
				this.world_id = world.id;
				this.store();          // so a restart rejoins this same world
			}

			this.send( { op:"world", world } );
			// Only now is "who else is in my world" answerable.
			this.announce();
		} catch( err ) {
			console.warn( "loadWorld failed for pawn", this.id, "-", err.message );
			this.send( { op:"world", error:err.message } );
		}
	}

	// "I am here, I can see this far" -- the streaming entry point.
	//
	// The client says where it is and how far it wants; the server decides what
	// to send and in what order. The server is the right owner because it alone
	// knows all three things that matter: the nearest-first order, which
	// sectors this client already has, and which sectors are player-modified
	// (storage) rather than generated.
	async handleNeed( msg ) {
		const wid = msg.wid || this.world_id;
		if( !wid ) return;

		const cid = msg.cid || null;
		const size = msg.size || 32;
		const rangeH = Math.min( MAX_RANGE, Math.max( 0, msg.rangeH | 0 ) );
		const rangeV = Math.min( MAX_RANGE, Math.max( 0, ( msg.rangeV ?? msg.rangeH ) | 0 ) );

		// Sector the client is standing in.
		const cx = Math.floor( ( msg.pos?.x ?? 0 ) / size );
		const cy = Math.floor( ( msg.pos?.y ?? 0 ) / size );
		const cz = Math.floor( ( msg.pos?.z ?? 0 ) / size );

		// One walk at a time per pawn. Without this, a client sending `need`
		// twice a second while the first walk is still awaiting storage would
		// stack overlapping walks that all resend the same sectors.
		if( this.streaming ) { this.needAgain = true; return; }
		this.streaming = true;

		try {
			do {
				this.needAgain = false;
				await this.streamSphere( wid, cid, size, cx, cy, cz, rangeH, rangeV );
			} while( this.needAgain );
		} catch( err ) {
			console.warn( "stream failed for pawn", this.id, "-", err.message );
		} finally {
			this.streaming = false;
		}
	}

	// `sentSectors` records what was DELIVERED, never what was merely intended.
	//
	// It used to be marked the moment a sector was picked up by the walk, before
	// storage had been consulted and long before the generator had answered --
	// and it is the record that makes a sector never be offered again. So any
	// sector lost between those two points was lost PERMANENTLY, for the life of
	// the connection: a generateSectors batch that rejected (a worldgen blip, a
	// timeout, one bad sector failing the whole batch), a send onto a socket that
	// had gone away, a walk abandoned half way through because the client
	// vanished. The server had already written them down as sent. That is why
	// holes never filled in no matter how long you waited -- nothing was going to
	// try again, and only a reconnect clears the set.
	//
	// Now a key is added only once a message for it has actually gone out, and a
	// batch that fails leaves its sectors unmarked so the next `need` picks them
	// up. `queued` keeps the walk from asking for the same sector twice while a
	// batch is in flight, which is the one thing marking-early was doing usefully.
	async streamSphere( wid, cid, size, cx, cy, cz, rangeH, rangeV ) {
		const offsets = sphere( rangeH, rangeV );
		const sent = this.sentSectors || ( this.sentSectors = new Set() );
		const queued = new Set();
		let nStored = 0, nGenerated = 0, nLost = 0;
		const t0 = Date.now();

		const keyOf = ( x, y, z ) => ( cid || "-" ) + ":" + x + "," + y + "," + z;

		// One ordered pipeline, in WALK order, carrying both kinds of sector.
		//
		// Stored sectors used to be sent the moment the walk met them, while
		// generated ones waited for a batch of 32 -- so a stored sector at the
		// edge of the sphere overtook generated sectors right next to the
		// player, and what arrived was a scattered list rather than the
		// nearest-first order the walk had carefully produced. The sphere index
		// is strictly nearest-first (verified: zero out-of-order steps over its
		// 73 offsets at 3/2); the scattering was entirely here, in the sending.
		//
		// So a stored sector is now parked in the same list with its message
		// already built, a generated one with `msg` still null, and the flush
		// fills in the blanks and then sends the whole batch IN ORDER. Batching
		// the generator calls is preserved; only the ordering changes.
		let pending = [];

		const flush = async () => {
			if( !pending.length ) return;
			const batch = pending; pending = [];

			const toGenerate = batch.filter( e => !e.msg );
			if( toGenerate.length ) {
				let reply = null;
				try {
					reply = await worldgen.generateSectors( wid,
						toGenerate.map( e => ( { x:e.x, y:e.y, z:e.z } ) ), size );
				} catch( err ) {
					// Leave them unmarked -- not delivered, so still owed. The
					// STORED entries in this batch are unaffected and still go.
					console.warn( "generate batch of", toGenerate.length, "failed for",
						this.id, "-", err.message, "- will be re-offered" );
				}
				const answered = new Map();
				for( const s of reply?.sectors || [] )
					answered.set( keyOf( s.x, s.y, s.z ), s );
				for( const e of toGenerate ) {
					const s = answered.get( e.k );
					if( !s ) continue;              // unanswered: stays owed
					e.generated = true;
					e.msg = { op:"sector", wid, cid, pos:{ x:e.x, y:e.y, z:e.z },
						data:s.data, dens:s.dens, empty:s.empty,
						modified:false, push:true };
				}
			}

			for( const e of batch ) {
				queued.delete( e.k );
				if( !e.msg ) { nLost++; continue; }
				if( this.send( e.msg ) ) {
					sent.add( e.k );
					if( e.generated ) nGenerated++; else nStored++;
				} else nLost++;
			}
		};

		for( const o of offsets ) {
			if( !this.ws ) break;                  // client went away mid-walk
			const x = cx + o.x, y = cy + o.y, z = cz + o.z;
			const k = keyOf( x, y, z );
			if( sent.has( k ) || queued.has( k ) ) continue;

			// A player-modified sector overrides whatever the generator would
			// make, so storage has to be consulted before batching. It joins the
			// same ordered list rather than jumping the queue -- see flush.
			const stored = await sectorStore.load( wid, cid, x, y, z );
			queued.add( k );
			pending.push( stored
				? { x, y, z, k, msg:{ op:"sector", wid, cid, pos:{ x, y, z },
					data:stored.data, dens:stored.dens, modified:true, push:true } }
				: { x, y, z, k, msg:null } );
			if( pending.length >= STREAM_BATCH ) await flush();
		}
		await flush();
		if( nStored || nGenerated )
			console.log( "streamed", nStored + nGenerated, "sectors to", this.id,
				"(" + nStored + " stored, " + nGenerated + " generated) in",
				( Date.now() - t0 ) + "ms"
				+ ( nLost ? " - " + nLost + " not delivered, still owed" : "" ) );
		else if( nLost )
			console.log( "stream: nothing delivered to", this.id, "-", nLost,
				"sector(s) still owed" );
		else
			console.log( "stream: nothing new for", this.id,
				"- all", offsets.length, "already sent" );
	}

	// Stored sectors win over generated ones: storage holds only what a player
	// changed, so a hit means "someone edited this" and a miss means "nobody
	// has, so the generator's answer is still correct".
	async handleLoadSector( msg ) {
		const wid = msg.wid || this.world_id;
		const pos = msg.pos || {};
		const { x = 0, y = 0, z = 0 } = pos;

		if( !wid ) {
			this.send( { op:"sector", pos, error:"no world" } );
			return;
		}

		try {
			const stored = await sectorStore.load( wid, msg.cid, x, y, z );
			if( stored ) {
				this.send( { op:"sector", wid, pos, cid:msg.cid,
					data:stored.data, dens:stored.dens, modified:true } );
				return;
			}

			// A miss only means "ask the generator" for a GENERATED cluster --
			// the world. For a built thing (a ship, an asteroid being
			// assembled) unbuilt space is empty, and generating into it would
			// put world rock inside the hull.
			if( !msg.generated ) {
				this.send( { op:"sector", wid, pos, cid:msg.cid,
					empty:true, modified:false } );
				return;
			}

			// Sector dimensions are per-cluster, so the client's size travels
			// with the request rather than being assumed to be 32.
			const gen = await worldgen.generateSector( wid, x, y, z, msg.size );
			this.send( { op:"sector", wid, pos, cid:msg.cid,
				data:gen.data, dens:gen.dens, empty:gen.empty, modified:false } );
		} catch( err ) {
			// An unreachable generator must not leave the client waiting on a
			// sector that will never arrive -- it stalls the load chain exactly
			// like the old stub did. Answer with a failure it can react to.
			console.warn( "load sector", x, y, z, "failed -", err.message );
			this.send( { op:"sector", wid, pos, cid:msg.cid, error:err.message } );
		}
	}

	async handleStoreSector( msg ) {
		const wid = msg.wid || this.world_id;
		const pos = msg.pos || {};
		const { x = 0, y = 0, z = 0 } = pos;

		if( !wid || !msg.data ) {
			console.warn( "store sector ignored: missing",
				!wid ? "world id" : "data" );
			return;
		}

		try {
			await sectorStore.store( wid, msg.cid, x, y, z, msg.data,
				msg.generatorVersion, msg.dens );
			this.send( { op:"stored", wid, pos, cid:msg.cid } );

			// Push the new contents to everyone else in this world so they see
			// the change without reloading. Only after the write succeeds --
			// broadcasting an edit we failed to persist would show other
			// clients something that does not survive a restart.
			//
			// `push: true` marks it as unsolicited: the receiver has no pending
			// request to match it against.
			let sent = 0;
			for( const other of l.pawns.values() ) {
				if( other === this ) continue;
				if( other.world_id !== wid ) continue;
				if( other.send( { op:"sector", wid, pos, cid:msg.cid,
					data:msg.data, dens:msg.dens, modified:true, push:true } ) ) sent++;
			}
			if( sent ) console.log( "pushed sector", x, y, z, "to", sent, "other client(s)" );
		} catch( err ) {
			console.warn( "store sector", x, y, z, "failed -", err.message );
			this.send( { op:"stored", wid, pos, cid:msg.cid, error:err.message } );
		}
	}

	encode(s){
        	const z = `{id:${s.stringify(this.id)},name:${s.stringify(this.name)}
				,world:${s.stringify(this.world_id)}
				,pos:{x:${this.x},y:${this.y},z:${this.z}},rot:{x:${this.X},y:${this.Y},z:${this.Z}}}`
        	//console.log( "WTF?", this, z );
		return z;
	}

	joinWorld( world ) {

	}

}

function pawnEncode(stringifer){
	return this.encode(stringifer);
}


// JSOX revival calls this once per field with ( fieldName, value ) and `this`
// set to the object being rebuilt. The RETURN VALUE becomes that field's value,
// so returning `this` from a field case assigned the pawn to its own field --
// after a cross-process load, pawn.id and pawn.name were both the Pawn object,
// circular. The server then sent that as the client's id, the client stored it,
// and the next connect looked up a pawn by garbage: a brand new identity every
// run. It never showed in-process because storage.get returns the cached
// instance without decoding.
//
// Field cases assign what they need and return undefined; only the final
// `c === undefined` case returns `this`, which is what yields the object.
function pawnDecode( c, b) {
	switch( true ) {
	case c === "name":
        	this.name = b;
        	return;
	case c === "pos":
        	this.x = b.x;
        	this.y = b.y;
        	this.z = b.z;
        	return;
	case c === "rot":
		// Was writing x/y/z -- the POSITION fields -- so restoring a pawn
		// overwrote where it stood with how it was facing. The encoder writes
		// rot from X/Y/Z, so the decoder has to read back into X/Y/Z.
        	this.X = b.x;
        	this.Y = b.y;
        	this.Z = b.z;
        	return;
	case c === "world":
		// Restoring this is the difference between rejoining your world and
		// being handed a new one. The encoder has always written it; only the
		// decoder declined to read it back.
        	this.world_id = b;
        	return;
	case c === "id":
        	this.id = b;
        	return;
        case c === undefined:
        	// final chance - get to replace the whole object.
        	return this;
        default:
        	console.log( "Didn't handle field:", c, b );
        }
	console.log( "DECODE:", this, c, b );
}
