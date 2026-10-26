import {Voxelarium} from "./src/Voxelarium.core.js"
import {JSOX} from "jsox"
import config from "./config.jsox";


const style = document.createElement( "link" );
style.rel = "stylesheet";
//style.href = "/node_modules/@d3x0r/popups/styles.css";
style.href = "/node_modules/@d3x0r/popups/dark-styles.css";
document.head.insertBefore( style, document.head.childNodes[0] || null );


let loggedIn = false;
/*
const loginForm = popups.makeLoginForm( async (loginType)=>{
	// type === 1 if created
	// loginType === false if guest
	// loginType === true if user login
	console.log( "parameter is guest?:", loginType );
	//console.log( "login form event" );
	//debugger;
	Voxelarium.login.hide();
	const info = await login.connection.request( "d3x0r.org", "Voxelarium(js)" );
	// info returns my name (as given from (the service?))
	console.log( "service information:", info );
	if( info ) {
		loggedIn = true;  // allow socket to close. (maybe even CLOSE it?)
		Voxelarium.db.connect( info.svc ); // no port specified...  should have an expectation too
	} else {
		popups.Alert( "Service failed to be found" );
		Voxelarium.login.show();
	}

} , { useForm:"http://localhost:"+loginPort+"/login/loginForm.html"
	, useSashForm:null//"http://localhost:"+loginPort+"/login/pickSashForm.html"
	, sashScript : null//"http://localhost:"+loginPort+"/login/pickSashForm.js"
	, wsLoginClient:login.connection} );

const loginSocket = login.openSocket( "ws://localhost:"+loginPort+""/*, "login" * / );
loginSocket.then( (ws)=>{

	ws.on( "close", reconnect );
	function reconnect(code,reason){
		if( !loggedIn )
		login.openSocket( "ws://localhost:"+loginPort+""/*, "login" * / ).then( (ws)=>{
			//loginForm.setSocket( ws );
			ws.on( "close", reconnect );
			return ws;
		})
	}
	
		
	Voxelarium.login = loginForm;

})
*/

const readies = [];
Voxelarium.onready = function(cb) {
	readies.push(cb);
}

if( typeof Voxelarium === "undefined" ){
    this.Voxelarium = {};
//	var Voxelarium;
}
globalThis.Voxelarium = window.Voxelarium = Voxelarium;

// "1"/"true"/"yes" enable; anything else, or unset, falls back to the default.
// Guarded for the browser, where there is no process.
function envFlag( name, dflt ) {
	const v = globalThis.process?.env?.[ name ];
	if( v === undefined ) return dflt;
	return v === "1" || v === "true" || v === "yes";
}
Object.assign( Voxelarium, { VERSION : "0.0.1",
	  Settings : {
	     VR : envFlag( "VOX_VR", false ),
	     AltSpace : envFlag( "VOX_ALTSPACE", false ),
	      use_basic_material : envFlag( "VOX_BASIC_MATERIAL", false ),
	      use_vive : envFlag( "VOX_VIVE", false ),
	      // Mesh sectors as an isosurface (marching tetrahedra) instead of
	      // cubes. The cube mesh is still built and simply hidden, so this
	      // swaps the look without changing what the world is made of.
	      smooth_mesh : envFlag( "VOX_SMOOTH", false ),
	  }
	}
);

// The updateVoxelariumSettings() hook below cannot fire under ESM: the HTML
// pages defined that function as a peer <script> before these loaded, but an
// imported module is fully evaluated *before* the importing module's body
// runs, so Voxelarium-Editor.js assigns it to globalThis strictly after this
// point. It is kept for the browser pages, where the ordering still works.
//
// Environment variables are the mechanism that works in both: see go-vr.bat.
// `process` is guarded because this file is shared with the browser.
if( typeof updateVoxelariumSettings === 'function' ){
  updateVoxelariumSettings();
}

Object.freeze( Voxelarium.Settings );

import THREE from "./three.loader.js"

import  "./three.js/personalFill.js"

import {db} from "./src/Voxelarium.db.js"


// does a canned login form, and on successful login requests the service.

if(0)
import( "@d3x0r/user-database-remote/service").then( (module)=>{

	const {requestService} = module;
	requestService( "d3x0r.org", "Voxelarium(js)", (token)=>{
		db.connect( token );
		console.log( "Got key for service... start connecting to service..." );
	} );

} ).catch( (err)=>{

	db.connect( {name:"single-user", svc:{addr:{port:location.port}, key:["key1", "key2"]}} );

} );
else 	db.connect( {name:"single-user", svc:{addr:{port:location.port}, key:["key1", "key2"]}} );


//if( Voxelarium.Settings.AltSpace )
//   var altspace = import( "./AltSpaceVR/dist/altspace.js" );

Voxelarium.Stats = function(){};  //(!Voxelarium.Settings.VR)?import( './three.js/js/stats.min.js' ):

/*
if( Voxelarium.Settings.VR ) {
  import( './three.js/AltSpace_WebVR_fill.js');

  if( Voxelarium.Settings.AltSpace )
  import( './three.js/js/controls/AltSpaceControls.js' );
  else
  import( './three.js/js/controls/VRControls.js' );
  import( './three.js/js/effects/VREffect.js' );

  import( './three.js/js/vr/ViveController.js' );
  //import( './three.js/js/vr/PaintViveController.js' );
  import( './src/VoxelariumViveController.js' );
  import( './three.js/js/vr/WebVR.js' );
  import( './three.js/js/loaders/OBJLoader.js' );
}
*/

Voxelarium.clock = new THREE.Timer()

Voxelarium.controls = { orbit:null
	, natural : null
	, game : null 
	, core : null 
	, setDOM(dom ) {
		Voxelarium.controls.orbit.setDOM(dom);
		Voxelarium.controls.game.setDOM(dom);
		Voxelarium.controls.natural.setDOM(dom);
		Voxelarium.controls.core.setDOM(dom);
		Voxelarium.controls.core.enable();
	}
	, update(delta) {
		Voxelarium.controls.core.update(delta);
	}
}


//if( !Voxelarium.Settings.use_basic_material )
import {myPerspective} from './three.js/my_perspective.js'
import {glow} from "./three.js/glow.renderer.js";

// Post-processing now lives in three.js/glow.renderer.js (TSL PostProcessing chain).
// The old three.js.post/* shim is no longer imported; it predates WebGPURenderer.
import( "./three.js/js/renderers/Projector.js" )








//--- fonts ---
Voxelarium.Fonts = {};
import( "./src/fonts/TI99.js")
//import( "./src/fonts/msyh1.js")

import( "./src/constants.js")
import( "./src/bitstream.js")  // read and write bits

import( "./src/sector.js")
import( "./src/cluster.js")
import( "./src/world.js")

import( "./src/geometrybasicbuffer.js")
import( "./src/geometrybuffer.js").then( (module)=>Voxelarium.GeometryBuffer = module.GridGeometryBuffer );
import( "./src/geometrymaterial.js")
import( "./src/geometrybuffer.mono.js")
import( "./src/geometrymaterial.mono.js")

await import( "./src/textureAtlas.sack.image.js").catch( ()=>import( "./src/textureAtlas.canvas.js") )

import( "./src/voxelSelector.js")

import( "./src/sorting.tree.js")
import( "./src/mesher.basic.js")

import( "./src/voxels.js" )  // must be after atlas


import( "./src/voxel_inventory.js")  // must be after voxels

function tick() {
	if( Voxelarium.GeometryShader && Voxelarium.GeometryBuffer && Voxelarium.World && Voxelarium.Inventory  && Voxelarium.db && Voxelarium.Voxels && Voxelarium.Sector)
        {
            Voxelarium.TextureAtlas.init( 32, 64 );

            if( readies.length ) readies[0]();
        } else setTimeout( tick, 100 );
}tick();

//Object.freeze( Voxelarium );
//Voxelarium.freeze();
export {Voxelarium,glow}