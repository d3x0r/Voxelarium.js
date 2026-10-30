
import {sack} from "sack.vfs";
import {BloomNHash} from  "@d3x0r/bloomnhash" ;

import {World} from "./World.mjs";
import {Inventory} from "./Inventory.mjs"
import {l} from "./db.local.mjs"
import {ObjectStorage} from "sack.vfs/object-storage"
//console.log( "sack:", sack );
const JSOX = sack.JSOX

function loadRemote() {
    try {
        return sack.Volume.readAsString( "server/remoteMethods.js" );
    } catch(err ) {
        try {
	        return sack.Volume.readAsString( "remoteMethods.js" );
        }catch(err2) {
            console.log( "failed:", err, err2 );
       	}
    }
}

export const code = loadRemote();

const pawns = new Map();

import {Pawn} from "./pawn.mjs"
//JSOX.

function onLoadConfig() {
	for( let db of l.dbs ) db.ready && db.ready()
}


class Db  {
	storage = null;
	ready = null;
	reading = null;
	JSOXStream = JSOX.begin( this.onObject.bind(this) );
	constructor() {  
	   	l.dbs.push(this);
	}
	init(cb) {
		this.read = cb;
		if( !l.storage ){
			console.log( "Server initialzied storage" );
			l.storage = new ObjectStorage( "server.os" );
			//l.storage.addEncoders( [ { tag:"pwn", p:Pawn, f:pawnEncode } ] );
			//l.storage.addDecoders( [ { tag:"pwn", p:Pawn, f:pawnDecode } ] );
			BloomNHash.hook( l.storage );
			l.storage.getRoot().then( (root)=> {
				l.rootDir = root;
	                	root.open( "dbConfig.jsox" ).then( file=>{
	                                l.configFile = file;
        		        	file.read().then( (filebuf)=>{
						if( !filebuf ) {
							console.log( "open always works?" );
	                       	        		file.write( l.config );
						} else{
	        	        			Object.assign( l.config, filebuf );
                        		                //console.log( "ASDF?", this );
        				                console.log( "Config:", filebuf );
		                			onLoadConfig();
						}
					} );
                                } ).catch( (err)=>{
		                	root.create( "dbConfig.jsox" ).then( file=>{
		                                l.configFile = file;
						console.log( "open always works?" );
	                       	        	file.write( l.config );
					} );
					console.log( "Fatal.", err );
        			} );
			});
			l.storageSetupResolve();
		}
	}
	connect(ws) {

		// The socket url arrives as "/key1/~<pawnId>/" -- note the TRAILING
		// SLASH. Splitting on "~" and using the remainder verbatim meant every
		// lookup asked for "<pawnId>/", which cannot match anything, so the
		// restore missed on every single connect and createPawn ran each time.
		// That is the whole "a new world and a new id every run" symptom, and it
		// predates the client ever sending a real id: the old "~key2" form hit
		// it identically.
		//
		// Strip any query or fragment first, then trailing slashes, then
		// percent-decode -- the id travelled through a URL, and sack ids are
		// drawn from an alphabet that includes '$'.
		const id = ws.url.split("~");
		let pawn = null;
		if( id.length === 2 ) {
			let ident = id[1].split( /[?#]/ )[ 0 ].replace( /\/+$/, "" );
			try { ident = decodeURIComponent( ident ); }
			catch( err ) { /* not escaped; use it as-is */ }
			id[1] = ident;
		}
		console.log( "connect url:", JSON.stringify( ws.url ),
			"-> parts", id.length, "ident:", JSON.stringify( id[1] ) );
		if( id.length === 2 && id[1] ) {
            //console.log( "Attempting to reload pawn?", id );
			const connectPawn = pawn_=>{
				console.log( "storage.get(", id[1], ") ->",
					pawn_ ? ( "pawn id=" + pawn_.id + " world=" + pawn_.world_id
						+ " isPawn=" + ( pawn_ instanceof Pawn ) ) : pawn_ );
				if( !pawn_ ) {
					// createPawn finishes the connection ITSELF, once it has an
					// id -- so this must not fall through to the call below.
					//
					// It used to. finishConnect ran twice for every new pawn:
					// once here with pawn.id still undefined, registering
					// l.pawns under the key `undefined`, and once more from
					// createPawn's callback. Both calls did ws.on("message"),
					// so the socket carried TWO handlers and every message from
					// a new client was processed twice -- which is why a first
					// connect produced "pawn msg: loadWorld" twice and created
					// two worlds, handing the client the first and storing the
					// second on the pawn. The next connect then came back in a
					// world the client had never seen, and the first world was
					// orphaned. A reclaimed pawn never showed any of it,
					// because that path returns before this one.
					pawn = createPawn(db);
					return;
				} else {
					pawn = pawn_;
					finishConnect( db, pawn );
					// A restored pawn has to be told it is connected exactly as
					// a fresh one is. Only createPawn used to send this, so a
					// successful restore left the client without `code` (the
					// remoteMethods protocol extension) and without an id, and
					// its onComplete never fired -- the load chain simply
					// stopped. Reclaiming a pawn looked identical to the server
					// being unreachable.
					console.log( "Reclaimed pawn", pawn.id, "world", pawn.world_id );
					pawn.send( { op:"init", code:code, name:pawn.name, id:pawn.id } );
					return;
				}
			};
			l.storage.get( id[1] ).then( connectPawn ).catch(err=>{				
				console.log( "Error getting object:", err );              		
				pawn = createPawn(db);
			} );
		} else {
            console.log( "No connection identifier..." );
			pawn = createPawn(db)
		}

		function createPawn(db) {
			const pawn = new Pawn();
			// reinit.
            pawn.store().then( id=>{
				pawn.id = id
				console.log( "Got the ID, can now write the id...",id );
				pawn.store();  // write again... 
				finishConnect( db,pawn );
				pawn.send( { op:"init", code:code, name:pawn.name, id:pawn.id } );
			} );
			return pawn;
		}
		function finishConnect(db,p) {
			p.connect(ws);
			l.pawns.set( p.id, p );
			ws.on("message", db.handleMessage.bind(db, p ) );
			// Bind the pawn into the close handler so it can be removed from
			// the registry. Without it, disconnected pawns stay listed forever
			// and every sector broadcast tries to write to their dead sockets.
			ws.on("close", db.handleClose.bind(db, p ) );
		}
	}
	userDbConnect( ws ) {
		ws.on( "expect", db.addExpectation );		
	}
	onObject( msg ) {
		db.reading.handleMessage( msg );
	}
	handleMessage(pawn,msg_){
		this.reading = pawn;
		// the callback doesn't have a dynamic parameter, so set the state above
		// (hooray for single threading)
		this.JSOXStream.write( msg_ );
	}
	handleClose(pawn,code,reason){
		console.log( "Got a closed connection:", code, reason );
		// Only drop it if this pawn has not already reconnected under a new
		// socket -- a reconnect registers the new pawn object first, and
		// deleting by id here would unregister the live one.
		if( pawn && l.pawns.get( pawn.id ) === pawn ) {
			l.pawns.delete( pawn.id );
			// Remove its marker from everyone else's view, and write its last
			// position down -- moves are broadcast but not stored, since they
			// happen many times a second and only the final one matters.
			for( const other of pawn.peers() )
				other.send( { op:"playerGone", id:pawn.id } );
			try { pawn.store(); } catch( err ) {
				console.log( "could not save pawn on disconnect:", err.message );
			}
		}
		console.log( "often we re-connect, but we'll have to re-request a token from login...");
	}
	addExpectation( info ) {
		const nextID = sack.Id();
		console.log( "Expect received?", info );
		l.expectations.set( nextID, info );
		return nextID;

	}	
}

const db = new Db();
export {db} ;

