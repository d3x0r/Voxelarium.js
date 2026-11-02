import { Protocol as Protocol_ } from "sack.vfs/server-protocol";
import { encodeVoxels, encodeDensity, isUniform, uniformType } from "../../../src/voxelCodec.mjs";
import * as generators from "./generators/index.mjs";
import * as worlds from "./worlds.mjs";

// The world generation service.
//
// Stateless with respect to voxels: it never stores a sector and never needs
// to, because every sector is reproducible from (world descriptor, position).
// Callers ask for what they need, when they need it, and cache the answer
// themselves if they want to.
//
// Ops:
//   createWorld  { type?, seed?, config?, name? } -> { op:"world", world }
//   getWorld     { id }                           -> { op:"world", world|null }
//   deleteWorld  { id }                           -> { op:"world", deleted:true, world }
//   listWorlds   {}                               -> { op:"worlds", worlds }
//   listGenerators {}                             -> { op:"generators", generators }
//   generateSector { world, x, y, z, size? }      -> { op:"sector", ... }
//
// `world` on generateSector is either a world id or a full descriptor. Passing
// the descriptor inline is the stateless path -- the service needs nothing it
// was not handed, so it can be scaled out or restarted freely.
//
// Sector payloads are voxelCodec Uint8Arrays travelling as real bytes, since
// JSOX encodes TypedArray natively. A wholly void sector -- most of an asteroid
// field -- is about eleven bytes, and `empty` is set so the caller can skip
// storing and meshing it without decoding anything.

const DEFAULT_SECTOR_SIZE = 32;

// Cap on one generateSectors call. Generation is fast, but the reply is built
// entirely in memory before being sent -- a few hundred mostly-void sectors is
// nothing, an unbounded request is a way to make the service allocate until it
// falls over. The caller walks its sphere in chunks of this size.
const MAX_BATCH = 256;

function resolveWorld( ref ) {
	if( !ref ) throw new Error( "generateSector needs a world" );
	if( typeof ref === "string" ) {
		const w = worlds.get( ref );
		if( !w ) throw new Error( "unknown world id '" + ref + "'" );
		return w;
	}
	if( !ref.type || ref.seed === undefined )
		throw new Error( "an inline world needs at least { type, seed }" );
	return ref;
}

class Protocol extends Protocol_ {
	constructor() {
		super( { port: Number( process.env.WORLDGEN_PORT ) || 7998 } );

		this.on( "connect", ( ws ) => {
			console.log( "worldgen: client connected" );
		} );

		// Every reply echoes `tag`. Callers match replies by tag rather than by
		// arrival order -- this service answers out of order by design, and a
		// reply without a tag matches nothing and strands the request until its
		// timeout rather than failing loudly.
		this.on( "createWorld", ( ws, msg ) => {
			try {
				ws.send( { op: "world", tag: msg.tag, world: worlds.create( msg ) } );
			} catch( err ) {
				ws.send( { op: "error", tag: msg.tag, of: "createWorld",
					message: err.message } );
			}
		} );

		// A world that is not here answers `world: null`, NOT an error.
		//
		// The distinction is load-bearing on the caller's side: pawn.mjs
		// deliberately treats a null as "it really is gone, make a replacement"
		// and a rejection as "I could not ask, keep what the pawn has", because
		// conflating them once destroyed worlds during a worldgen blip. This
		// used to reply with an error, which turns into a rejection in
		// server/worldgen.mjs -- so "I looked, it isn't there" was indis-
		// tinguishable from a dropped connection, the replacement path was
		// unreachable, and a pawn pointing at a world that no longer exists
		// could never be moved off it. Nothing noticed while worlds were only
		// ever created; admin deletion is what makes a world actually vanish.
		//
		// An error reply here is now reserved for a real failure to answer.
		this.on( "getWorld", ( ws, msg ) => {
			ws.send( { op: "world", tag: msg.tag, world: worlds.get( msg.id ) } );
		} );

		// Replies on the "world" op, like createWorld and getWorld, so it needs
		// no new reply route in the caller -- `deleted` is what tells them apart.
		this.on( "deleteWorld", ( ws, msg ) => {
			const world = worlds.remove( msg.id );
			if( world ) ws.send( { op: "world", tag: msg.tag, deleted: true,
				id: msg.id, world } );
			else ws.send( { op: "error", tag: msg.tag, of: "deleteWorld",
				id: msg.id, message: "no such world" } );
		} );

		this.on( "listWorlds", ( ws, msg ) => {
			ws.send( { op: "worlds", tag: msg.tag, worlds: worlds.list() } );
		} );

		this.on( "listGenerators", ( ws, msg ) => {
			ws.send( { op: "generators", tag: msg.tag, generators: generators.list() } );
		} );

		this.on( "generateSector", ( ws, msg ) => {
			// `tag` is echoed back untouched so a caller with several requests
			// in flight can match replies without tracking order. The service
			// makes no ordering promise.
			try {
				const world = resolveWorld( msg.world );
				const gen = generators.get( world.type );
				if( !gen )
					throw new Error( "world '" + ( world.id ?? "inline" )
						+ "' names generator '" + world.type + "', which is not registered" );

				const size = msg.size || DEFAULT_SECTOR_SIZE;
				// Generators return { types, density }. A generator that only
				// produces types still works -- density is then absent and the
				// client derives a binary field from the types, which is the
				// pre-density behaviour.
				const made = gen.generate( world, msg.x | 0, msg.y | 0, msg.z | 0, size );
				const voxels = made.types || made;
				const data = encodeVoxels( voxels );
				const dens = made.density ? encodeDensity( made.density ) : null;

				ws.send( {
					op    : "sector",
					tag   : msg.tag,
					world : world.id ?? null,
					x: msg.x | 0, y: msg.y | 0, z: msg.z | 0,
					size,
					// Generated, not player-modified. The caller uses this to
					// decide whether the sector is worth persisting.
					generated : true,
					generatorVersion : gen.version ?? 1,
					// Uniform sectors need no mesh and no storage row.
					empty : isUniform( data ),
					uniform : uniformType( data ),
					data,
					dens,
				} );
			} catch( err ) {
				console.warn( "worldgen: generateSector failed -", err.message );
				ws.send( { op: "error", of: "generateSector", tag: msg.tag,
					x: msg.x, y: msg.y, z: msg.z, message: err.message } );
			}
		} );

		// Batch form. Streaming asks for a shell of sectors at once, and one
		// round trip per sector would make latency, not generation, the cost --
		// a sector takes well under a millisecond to make.
		//
		// Deliberately takes an explicit LIST rather than a centre and radius:
		// the caller has already filtered out sectors it has stored or has
		// previously sent, so it cannot just ask for a sphere. Computing the
		// sphere here too would duplicate that index and save nothing.
		this.on( "generateSectors", ( ws, msg ) => {
			try {
				const world = resolveWorld( msg.world );
				const gen = generators.get( world.type );
				if( !gen )
					throw new Error( "world '" + ( world.id ?? "inline" )
						+ "' names generator '" + world.type + "', which is not registered" );

				const size = msg.size || DEFAULT_SECTOR_SIZE;
				const list = Array.isArray( msg.sectors ) ? msg.sectors : [];
				if( list.length > MAX_BATCH )
					throw new Error( "batch of " + list.length + " exceeds the "
						+ MAX_BATCH + " sector limit" );

				const sectors = list.map( ( p ) => {
					const made = gen.generate( world, p.x | 0, p.y | 0, p.z | 0, size );
					const voxels = made.types || made;
					const data = encodeVoxels( voxels );
					return { x: p.x | 0, y: p.y | 0, z: p.z | 0,
						data,
						dens: made.density ? encodeDensity( made.density ) : null,
						empty: isUniform( data ), uniform: uniformType( data ) };
				} );

				ws.send( { op: "sectors", tag: msg.tag, world: world.id ?? null,
					size, generatorVersion: gen.version ?? 1, sectors } );
			} catch( err ) {
				console.warn( "worldgen: generateSectors failed -", err.message );
				ws.send( { op: "error", tag: msg.tag, of: "generateSectors",
					message: err.message } );
			}
		} );

		this.on( "close", ( ws, code, reason ) => {
			console.log( "worldgen: client gone", code, reason ?? "" );
		} );
	}
}

export const protocol = new Protocol();
