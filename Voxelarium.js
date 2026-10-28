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

// Every setting has three ways in, because the two hosts have different ones:
// the desktop build is started by a batch file and sets VOX_SMOOTH=1, while a
// browser tab has no environment at all. So each flag also answers to a query
// parameter and to a localStorage key, in this order --
//
//   ?smooth=1            this load only; the one to paste into a URL
//   localStorage vox.smooth   sticks across reloads; Voxelarium.setFlag() sets it
//   VOX_SMOOTH=1         the desktop build (go.bat)
//   the default
//
// "1"/"true"/"yes" enable, and so does a bare "?smooth" -- a parameter written
// with no value is asking for the thing, not for the empty string.
const params = ( typeof location !== "undefined" && location.search )
	? new URLSearchParams( location.search ) : null;

function truthy( v ) { return v === "" || v === "1" || v === "true" || v === "yes"; }

// localStorage is absent in node and THROWS rather than returning null in a
// browser with site data blocked, so neither case may reach the caller.
function stored( key ) {
	try { return globalThis.localStorage?.getItem( "vox." + key ) ?? undefined; }
	catch( err ) { return undefined; }
}

function flag( key, envName, dflt ) {
	const q = params?.get( key );
	if( q !== null && q !== undefined ) return truthy( q );
	const s = stored( key );
	if( s !== undefined ) return truthy( s );
	const v = globalThis.process?.env?.[ envName ];
	if( v === undefined ) return dflt;
	return truthy( v );
}

Object.assign( Voxelarium, { VERSION : "0.0.1",
	  Settings : {
	     VR : flag( "vr", "VOX_VR", false ),
	     AltSpace : flag( "altspace", "VOX_ALTSPACE", false ),
	      use_basic_material : flag( "basic_material", "VOX_BASIC_MATERIAL", false ),
	      use_vive : flag( "vive", "VOX_VIVE", false ),
	      // Route terrain to the isosurface mesher (marching tetrahedra) and
	      // leave manufactured shapes as cubes. A ROUTING switch, not a
	      // visibility one: both meshers run over the same grid, each treating
	      // the other's voxels as vacuum, so every location is drawn exactly
	      // once. Off means one mesher and cubes draw everything. See
	      // src/meshLayers.js.
	      smooth_mesh : flag( "smooth", "VOX_SMOOTH", false ),
	      // Selector glow draws through solids.
	      //
	      // Defaults ON, which is what the editor has always done -- this is a
	      // mode, not a change of behaviour. Turn it off (?xray=0, or
	      // VOX_GLOW_XRAY=0) and the glow is occluded by the world like
	      // anything else, leaving only the wireframe box showing through.
	      glow_xray : flag( "xray", "VOX_GLOW_XRAY", true ),
	  }
	}
);

// Settings is frozen below and the meshers read it as the world loads, so this
// deliberately only changes what the NEXT load does -- from the console:
//   Voxelarium.setFlag( "smooth", true ); location.reload();
Voxelarium.setFlag = function( key, on ) {
	try {
		if( on === undefined ) globalThis.localStorage?.removeItem( "vox." + key );
		else globalThis.localStorage?.setItem( "vox." + key, on ? "1" : "0" );
	} catch( err ) {
		console.warn( "setFlag: localStorage is not writable here -", err.message );
		return false;
	}
	return true;
};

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