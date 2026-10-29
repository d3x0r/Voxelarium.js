// Shipped to the client at init and eval'd there (see db.mjs `code` and the
// `new Function( "JSON", "localStorage", msg.code )` call in Voxelarium.db.js).
// `this` is the websocket. This is the protocol extension point: anything added
// here becomes available on the client socket without shipping a new client.
console.log( "Extending socket." );
const send_ = this.send.bind(this);

this.setName = function( name ) {
	this.send( {op:'setName',name:name } );
}

this.handleMessage = function( msg ) {
	if( msg.op === "world" ) {
		// The old test was `if( msg.id ) reject else resolve( msg.world )`,
		// which resolved with undefined whenever the server reported a failure
		// -- and the caller then read .id off it and threw. Decide on `error`
		// and on whether a world actually came back.
		if( !l.world ) return;
		const waiter = l.world;
		l.world = null;
		if( msg.error || !msg.world )
			waiter.rej( new Error( msg.error || "server returned no world" ) );
		else
			waiter.res( msg.world );
	}else if( msg.op === "sector" ) {
		// Used to be an empty block, which is half of why sectors never came
		// back: even once the server replied, the reply was dropped here.
		const key = msg.pos
			? (msg.cid||"-")+":"+msg.pos.x+","+msg.pos.y+","+msg.pos.z : "?";
		const waiter = l.sectors.get( key );
		if( !waiter ) {
			// Unsolicited: another client in this world edited this sector and
			// the server pushed it to us. Hand it to whoever installed the
			// hook (Voxelarium.db sets this once the socket is up) -- this file
			// is eval'd with only JSOX and localStorage in scope, so it cannot
			// reach Voxelarium itself.
			if( this.onSectorPush ) this.onSectorPush( msg );
			else console.log( "sector arrived that nothing asked for:", key );
			return;
		}
		l.sectors.delete( key );
		if( msg.error ) waiter.rej( new Error( msg.error ) );
		else waiter.res( msg );
	}else if( msg.op === "player" || msg.op === "playerGone" ) {
		// Another client's presence. Same reason as the sector push: this file
		// cannot reach Voxelarium, so it calls out through a hook.
		if( this.onPlayer ) this.onPlayer( msg );
	}else if( msg.op === "worlds" ) {
		// The world list, for the front page's chooser. One outstanding ask at
		// a time, like `world` above.
		if( !l.worlds ) return;
		const waiter = l.worlds;
		l.worlds = null;
		if( msg.error ) waiter.rej( new Error( msg.error ) );
		else waiter.res( msg.worlds || [] );
	}else if( msg.op === "stored" ) {
		if( msg.error )
			console.log( "server refused a sector write:", msg.pos, msg.error );
	}
}

this.loadWorld = function(id ) {
	const e = {p:null,res:null,rej:null}
	const p = new Promise( (res,rej) =>{
		e.res = res; e.rej = rej;
	})
	e.p = p;
	l.world = e;
	this.send( {op:"loadWorld", id:id})
	return p;
}

// Every world this server can offer, each with a live player count and a
// `current` flag for the one this pawn is already in.
this.listWorlds = function() {
	const e = {p:null,res:null,rej:null};
	e.p = new Promise( (res,rej)=>{ e.res=res; e.rej=rej; } );
	l.worlds = e;
	this.send( {op:"worlds"} );
	return e.p;
}

// Make a world and move this pawn into it. Resolves the same way loadWorld
// does, with the new world -- it IS a loadWorld, with the one flag that says
// "not the one I was in".
this.createWorld = function( name, type ) {
	const e = {p:null,res:null,rej:null};
	e.p = new Promise( (res,rej)=>{ e.res=res; e.rej=rej; } );
	l.world = e;
	this.send( {op:"loadWorld", create:true, name:name, type:type} );
	return e.p;
}

// Ask for one sector. Resolves with the server's reply, whose `data` is a
// voxelCodec payload (src/voxelCodec.mjs) -- decode with decodeVoxels.
// `modified` says whether it came from storage (a player edited it) or from
// the generator; `empty` marks a uniform sector that needs no mesh.
this.loadSector = function( wid, pos, cid, size, generated ) {
	// Keyed by cluster too: sector coordinates are cluster-local, so every body
	// has a 0,0,0 and they would otherwise share one pending slot.
	const key = (cid||"-")+":"+pos.x+","+pos.y+","+pos.z;
	const existing = l.sectors.get( key );
	// Several meshing passes can want the same sector before it lands; one
	// request, one reply, everyone waits on the same promise.
	if( existing ) return existing.p;

	const e = {p:null,res:null,rej:null};
	e.p = new Promise( (res,rej)=>{ e.res=res; e.rej=rej; } );
	l.sectors.set( key, e );
	this.send( {op:"load", wid:wid, pos:pos, cid:cid, size:size,
		generated:generated } );
	return e.p;
}

// `dens` is the quantised signed density (src/voxelCodec.mjs encodeDensity).
//
// It was missing, and the whole rest of the path already had it: the server
// reads msg.dens and sectorStore persists it, load replies carry it back, and
// bytesToSector decodes it. Only this one message dropped it -- so a voxel
// partly mined to density -0.4 came back as a flat -1 or +1 rebuilt from its
// type, and every analog edit was quietly rounded to a whole cube on reload.
this.storeSector = function( wid, pos, data, generatorVersion, cid, dens ) {
	this.send( {op:"store", wid:wid, pos:pos, data:data,
		generatorVersion:generatorVersion, cid:cid, dens:dens } );
}

this.send = (msg)=>{
	if( "string" === typeof msg )
		send_(msg);
    else
        // `JSON` here is NOT the global: this file is eval'd as
        // new Function("JSON","localStorage",code) and invoked with JSOX as
        // that first argument (Voxelarium.db.js handleMessage). So this is
        // JSOX.stringify, which matters -- sector payloads are Uint8Array and
        // JSOX encodes TypedArray natively, where real JSON would flatten a
        // 571-byte sector into an object of numbered keys.
        send_( JSON.stringify( msg ) )
};

const l = {
	data : null,
	world : null,
	worlds : null,
	sectors : new Map(),
};
