import { Protocol as Protocol_ } from "sack.vfs/server-protocol";
import { encodeVoxels, isUniform, uniformType } from "../../../src/voxelCodec.mjs";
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
//   getWorld     { id }                           -> { op:"world", world }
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

		this.on( "getWorld", ( ws, msg ) => {
			const world = worlds.get( msg.id );
			if( world ) ws.send( { op: "world", tag: msg.tag, world } );
			else ws.send( { op: "error", tag: msg.tag, of: "getWorld", id: msg.id,
				message: "no such world" } );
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
				const voxels = gen.generate( world, msg.x | 0, msg.y | 0, msg.z | 0, size );
				const data = encodeVoxels( voxels );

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
				} );
			} catch( err ) {
				console.warn( "worldgen: generateSector failed -", err.message );
				ws.send( { op: "error", of: "generateSector", tag: msg.tag,
					x: msg.x, y: msg.y, z: msg.z, message: err.message } );
			}
		} );

		this.on( "close", ( ws, code, reason ) => {
			console.log( "worldgen: client gone", code, reason ?? "" );
		} );
	}
}

export const protocol = new Protocol();
