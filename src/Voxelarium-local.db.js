
import {Voxelarium} from "./Voxelarium.core.js"


import {JSOX} from "jsox"
import {packVoxelTypes, unpackVoxelType, attachWireTexture} from "./voxelWire.js"

const l = {
	playerId : localStorage.getItem( "playerId" ),
	serviceId : null,
	requiredLoad : 0,
}

function makeSocket( addr, protocol ) {
	try {
	const ws = new WebSocket( addr, protocol
			,{
				perMessageDeflate: false,
				//ca : config.caRoot
			}
		);
	return ws;
	}catch(err) {
		console.log( "Is this errror?", err );
	}
}

class Db  {
	websocket = null;
	onComplete = null;
	connected = true;
	events = {};
	on(a,b){
		if( "function" === typeof b ) {
			events[a] = b;
		} else {
			events[a](b);
		}
	}
	animate() {
		// called every half second during animation loop
		// this allows sending/retreiving external player positions.
	}
	player = {
		positionUpdate : false,
	        name: "Player One",
		
		setName(name) {
                	db.websocket.setName( name );
                }
                , events_ : {}
		, on(event,arg) {
			if( "function" === typeof arg ) {
				if( event in this.events_ ) {
					this.events_[event].push( arg );
				}else {
					this.events_[event] = [arg];
				}
			} else {
				if( event in this.events_ ) {
					this.events_[event].forEach( cb=>cb(arg) );
				}
			}
		}
	}
	world = {
        id : null,
		currentCluster : null,
		set cluster(val) {
			db.world.currentCluster = val;
		},
        loadWorld( id,cb,required ) {
            return db.websocket.loadWorld(id).then( (world)=>{
                db.world.id = world.id;
                console.log( "should load voxels from the world itself...")
                initialVoxelTypeLoad(cb,required)

            }).catch( (id)=>{
                db.world.id = id;
                initialVoxelTypeLoad(cb,required)
            })
        },
		loadSector( into ) {
			console.log( "loadsomething:", into );
			db.send( {op:"load", wid:this.id, pos:into.pos  } );	
		},
		storeSector( sector ) {
            db.send( {op:"store", wid:this.id, sector:sector.stringify() })
		},
		voxelInfo: null
	}

	constructor() {
		//
		l.playerId = "none";
		if( this.websocket ) {
			this.connect( this.websocket );
		}
	}
	connect(  info ) {

		console.log( "can use info?", info );

			l.playerId = "Player One";
			localStorage.setItem( "playerId", "Player One" );
					this.player.on( "name", this.player.name = "Player One" );
				if( this.onComplete ) {
					this.onComplete();
					this.onComplete = null;
				}
		
	}
	onOpen() {
	}
	init(cb,required) {
		if( required ) l.requiredLoad = required;
		if( this.connected )
			initialVoxelTypeLoad(cb,required);
		else
			this.onComplete = ()=>initialVoxelTypeLoad(cb,required);
	}
	send( msg_ ) {
		console.log( "send:", msg_ );
//		const msg = JSOX.stringify( msg_ );
//		this.websocket.send( msg );		
	}
	handleMessage( evt ) {	
		const msg = JSOX.parse( evt.data );
		if( msg.op === "init" ) {
			l.playerId = msg.id;
			localStorage.setItem( "playerId", msg.id );
				if( "name" in msg )
					this.player.on( "name", this.player.name = msg.name );
				try {
				var f = new Function( "JSON", "localStorage", msg.code );
				f.call( this.websocket, JSOX, localStorage );
				console.log( "Call oncomplete:", this.onComplete );
				this.connected = true;
				if( this.onComplete ) {
					this.onComplete();
					this.onComplete = null;
				}
			} catch( err ) {
				console.log( "Function compilation error:", err,"\n", msg.code );
			}		
		} else if( msg.op === "ident" ) {
			l.name = msg.name;
			db.on("name");
		} else {
			console.log( "db.websocket should be set?");
			db.pawn.handleMessage( msg );
			//db.websocket.handleMessage( msg );
		}
	}
	
	
}
const db = new Db();

Voxelarium.db = db;

export {db};










// Adopt the voxel types a stored world carries.
//
// NOTE: nothing calls this. initialVoxelTypeLoad below assigns
// `db.world.voxelInfo` a plain object, and a plain object has no .path(), so
// this would throw on its first line if it ever ran -- it is a leftover of the
// gun-backed design (src/voxelarium.gun.db.js still calls its copy). Kept and
// kept in step with the format, because it is the only description of how a
// client would take on a world's own types rather than its local ones.
function loadVoxels(cb, val){
	// Counted, not scanned: `val.voxelTypeCount` describes the stored set, while
	// what has to be waited for is the textures still decoding. The old version
	// mixed the two -- it decremented the count twice on the textured path and
	// once more after the walk -- so cb() fired partway through the load, which
	// on this path means "the world is ready" with types still missing.
	let pending = 1;                       // the walk itself; released at the end
	const done = () => { if( !--pending ) cb(); };

	db.world.voxelInfo.path( "voxelTypes" ).map().on( (data,field)=>{
		if( Voxelarium.Voxels.types[Number(field)] ) return;   // already have it locally
		const t = unpackVoxelType( data );
		if( !t ) return;
		pending++;
		attachWireTexture( t, done );      // always calls back exactly once
	});
	done();
}


function initialVoxelTypeLoad(cb,required) {
    console.log( "Loading initial voxels...")
    // A page can bring its own inventory (the dual view does -- see
    // src/dualViewVoxels.js) by setting db.voxelLoader before init().
    const load = db.voxelLoader
        || ( (done)=>Voxelarium.Voxels.load( 254, done, required ) );
    load( ()=>{
        // Declarative: id, title, attributes, texture. See src/voxelWire.js for
        // why the source-code form had to go -- and note it had to go NOW
        // regardless of taste, because the loader imports the type files as
        // modules instead of fetching their text, so `codeData` is always null
        // and this would have shipped `code: null` to every client.
        db.world.voxelInfo = packVoxelTypes( Voxelarium.Voxels.types );
        cb();
    }, required );
}


function doDefaultInit( data ) {
    if( !db.player.id ) {
        console.log( "do default init... pick a player ID and give him an initial world_id")

        db.player.id = new Date().getTime();
        db.player.world_id = 0;

        console.log( "put local.id=player.id")

        db.player.local.path("id").put( db.player.id )

        console.log( "put local.world_id=player.world_id")

        db.player.local.path("world_id").put( db.player.world_id )

        console.log( "done putting world_id")
    }else {
        console.log( "skipped redundant init")
    }
    // the val() in init will fire here; so global gets initialized in normal path...
}

function doDefaultInitTrigger() {
    console.log( "put init=true")
	  db.player.local.path( "init" ).put( true );
    console.log( "local put init has finished for inital Db Kick;" );
}

function doDefaultGlobalInitTrigger() {
    console.log( " kick global?")
    db.player.global.path( "init" ).put( true );
    console.log( "global put init has finished for inital Db Kick")

}

function playerConnect( val, field ) {
  //console.log( "player has connected", val, field );
}
/*


var defaultTimeout;
var defaultGlobalTimeout;
db.init = function( cb ) {
    // defaultTimeout = setTimeout( doDefaultInitTrigger, 250 );
    db.player.local.path("id").not( doDefaultInit ).val( (data)=>{
        console.log( "value is ", data)
        //clearTimeout( defaultTimeout );
        db.player.id = data;
        db.globalDb.path( "player" ).map( playerConnect );
        db.player.global = db.globalDb.path( "player" ).path( data );
        console.log( "going to request world_id...")
        db.player.local.path("world_id").val( (data)=> {
            console.log( "received world_id", data)
          db.player.world_id = data;
          db.world.db = db.globalDb.path( "world" ).path( db.player.world_id );
          db.player.global.map().val( playerConnect );
          db.player.global.path("position").on( playerPositionChange );
          loadWorld( cb );
        } );
        console.log( "requested world id - done with val callback")
    })
    //db.player.local.path("id").put( new Date().getTime() )
}

db.animate = function() {
    //db.player.put( {position:Voxelarium.camera.position} )
    if( !db.player.global )
        return;
    var m = Voxelarium.camera.matrix;
    var oldq = db.player._quat
    var newq = db.player.quat.setFromRotationMatrix( m );
    var oldo = db.player._origin
    var newo = db.player.origin.copy( m.origin );


    if( oldq.x !== newq.x ||
        oldq.y !== newq.y ||
        oldq.z !== newq.z ||
        oldq.w !== newq.w ||
        oldo.x !== newo.x ||
        oldo.y !== newo.y ||
        oldo.z !== newo.z )
    {
        var a = ( oldo.x - newo.x );
        var b = ( oldo.y - newo.y );
        var c = ( oldo.z - newo.z );

        var d = ( oldq.x - newq.x );
        var e = ( oldq.y - newq.y );
        var f = ( oldq.z - newq.z );
        var g = ( oldq.w - newq.w );
        //console.log( `a is ${a*a+b*b+c*c}  b is ${d*d+e*e+f*f+g*g}`)
        if( ( a*a+b*b+c*c > 0.001 )
            ||( d*d+e*e+f*f+g*g > 0.001 ) )
        {
            var pos_msg = {qx:newq.x,qy:newq.y,qz:newq.z,qw:newq.w
                            ,ox:m.origin.x,oy:m.origin.y,oz:m.origin.z}
            //console.log( "put", pos_msg )
            //db.player.local.path( "position").put( pos_msg )
            db.player.global.path( "position").put( pos_msg )
            oldq.copy( newq );
            oldo.copy( newo );
        }
    }
}


function storeSector( sector ) {
    if( !db.world.cluster )
      db.world.cluster = sector.cluster;
    addListener( sector );
    //console.log( "put sector update " )
    var string;
      this.db.path(getPath(sector)).put( string = sector.stringify() );
      console.log( "put-ed sector update ", string )
}

function loadSector( sector ) {
      addListener( sector );
      //this.db.path(getPath(sector)).on( cb );
}

//gun.get( `org.d3x0r.voxelarium.universe.${universe}.player.${self}`)

	

*/