"use strict";

import THREE from "./three.loader.js"
window.THREE = THREE;
import {Voxelarium,glow} from "./Voxelarium.js"
import {consts,Vector3Pool} from "./three.js/personalFill.js"
import {myPerspective} from './three.js/my_perspective.js'
import {SmoothMesher} from './src/mesher.smooth.js'

import {controls as oControls } from "./three.js/orbit_controls.js"
import {controls as nControls } from "./three.js/NaturalCamera.js"
import {controls as gControls } from "./three.js/gameMouse.js"
import {controls as coreControls } from "./src/controls.js"

//var words1 = voxelUniverse.createTextCluster( "Hello World" );
//var glow = require( './glow.renderer.js' );

var controls;
var sceneRoot;
let supportsExtension; // frame bufffer depth
	var scene;
	var scene2;
	var scene3;
	var camera, renderer;
	var renderTargetGlow;
	var	renderTarget;
	var light;
	var glowcomposer;
	var scenecomposer;
	var finalcomposer;
	var geometry, material, mesh = [];
	var frame_target = [];
	var slow_animate = false;
	var frame = 0;

var vrDisplay= window;
var effect = null;
var controller1=null, controller2=null;
var headLight = null;
// Player-light aim diagnostics: see the playerLight block in animate().
let playerLightLogged = 0;
let lightHelper = null;
const worldDir = new THREE.Vector3();
var sceneScale = consts.Vector3One;
var sceneOffset = consts.Vector3Zero;
var skeleton;
var head;


	// Viewport size, from ONE source.
	//
	// renderer.setSize used canvas.r.width/height while the camera aspect used
	// window.innerWidth/innerHeight. When those disagree the projection does
	// not match the framebuffer and everything is stretched -- a distortion
	// that is easy to misread as a modelling or camera-matrix problem.
	let viewportLogged = null;
	let viewportWarned = false;

	// VOX_MEM=<seconds> logs V8's own accounting periodically.
	//
	// The process working set is not a usable number on its own: it bundles
	// the V8 heap together with everything the native addon owns -- Dawn, the
	// D3D12 driver, the 2048x2048 atlas surface, every GPU texture and buffer.
	// Comparing that against a browser's devtools figure (which is the JS heap
	// of one renderer, with its GPU memory in another process entirely) says
	// almost nothing.
	//
	// The fields that answer real questions here:
	//   heapUsed      JS objects -- the number comparable to devtools
	//   arrayBuffers  typed-array backing stores, i.e. geometry attributes;
	//                 this is what a mesher leak shows up in
	//   external      native memory V8 knows it is responsible for
	//   rss           resident set, for scale against the working set
	//
	// A rising heapUsed with flat arrayBuffers is object churn; the reverse is
	// geometry. The resultedPoints leak was the first kind holding the second.
	let memTimer = null;
	function startMemoryLog() {
		const secs = Number( globalThis.process?.env?.VOX_MEM );
		if( !( secs > 0 ) || memTimer ) return;
		const mb = ( n ) => ( n / 1048576 ).toFixed( 1 );
		const report = () => {
			const m = process.memoryUsage();
			console.log( "[mem] heap", mb( m.heapUsed ) + "/" + mb( m.heapTotal ),
				"| arrayBuffers", mb( m.arrayBuffers ),
				"| external", mb( m.external ),
				"| rss", mb( m.rss ), "MB" );
		};
		report();
		memTimer = setInterval( report, secs * 1000 );
		// Do not hold the process open just to report on it.
		memTimer.unref?.();
		console.log( "[mem] logging every", secs + "s" );
	}
	// Set when the canvas is created in init(); viewportSize() runs both before
	// and after that, and `canvas` itself is a local in there.
	var activeCanvas = null;
	function viewportSize() {
		const canvas = activeCanvas;
		const usingCanvas = canvas && "r" in canvas && canvas.r.width && canvas.r.height;
		const v = usingCanvas
			? { w: canvas.r.width, h: canvas.r.height }
			: { w: window.innerWidth, h: window.innerHeight };
		// NEVER return a zero dimension.
		//
		// The camera's aspect is w/h, and 0/0 is NaN -- which propagates
		// through the projection matrix and sends every vertex to NaN, so
		// NOTHING rasterises. The window reports 0x0 in a browser that has not
		// laid out yet, and the canvas branch is skipped before init() sets
		// activeCanvas, so this is reachable on an ordinary first frame.
		//
		// A wrong-but-finite size merely looks stretched until the real size
		// arrives and the projection is re-derived; a NaN one renders a blank
		// screen with no error anywhere, which is far harder to read.
		if( !( v.w > 0 ) || !( v.h > 0 ) ) {
			if( !viewportWarned ) {
				viewportWarned = true;
				console.warn( "viewport: no usable size yet (canvas",
					canvas && "r" in canvas ? canvas.r.width + "x" + canvas.r.height : "none",
					"| window", window.innerWidth + "x" + window.innerHeight,
					") - using 1024x768 until a real one arrives" );
			}
			v.w = 1024; v.h = 768;
		}
		const sig = v.w + "x" + v.h + ( usingCanvas ? "c" : "w" );
		if( viewportLogged !== sig ) {
			viewportLogged = sig;
			console.log( "viewport:", v.w + "x" + v.h,
				"aspect", ( v.w / v.h ).toFixed( 3 ),
				usingCanvas ? "(canvas)" : "(window)",
				"| window reports", window.innerWidth + "x" + window.innerHeight );
		}
		return v;
	}

	var tests = [];
	var clusters = [];

//var screen = { width:window.innerWidth, height:window.innerHeight };

//const totalUnit = Math.PI/(2*60);
//const unit = totalUnit;
var delay_counter = 60*3;
//const pause_counter = delay_counter + 120;
var single_counter = 60;
var totalUnit = Math.PI/2;
var unit = totalUnit / single_counter;
var pause_counter = 120;

var counter= 0;

var stats = new Voxelarium.Stats();



function setupViveControls( scene ) {
		// update camera poosition from VR inputs...
		if( Voxelarium.Settings.AltSpace ) {
			controls = new THREE.AltSpaceControls( camera );
		} else
			controls = new THREE.VRControls( camera );
		controls.standing = true;

	scene.add( new THREE.HemisphereLight( 0x888877, 0x777788 ) );

	headLight = new THREE.DirectionalLight( 0xffffff );
	headLight.position.set( 0, 6, 0 );
	// Shadows off. As configured this cost a 4096x4096 shadow render every
	// frame to light almost nothing: headLight lives on `scene`, while the
	// voxel clusters are on scene2, so it only ever reached the background.
	// And the shadow camera was +/-2 units -- a 4x4 box fixed at the world
	// origin, since headLight never moves -- so beyond 2 units from spawn the
	// shadow map has no data at all, which is a good way to get a hard straight
	// edge across the ground.
	//
	// To bring it back: castShadow = true plus a frustum sized to the area you
	// actually want shadowed, and move the light with the player so the box
	// follows. 4096 is also far more resolution than a 4-unit box needs.
	headLight.castShadow = false;
	scene.add( headLight );


	// controllers

	controller1 = new Voxelarium.ViveController( 0 );
	controller1.standingMatrix = controls.getStandingMatrix();
	controller1.userData.points = [ new THREE.Vector3(), new THREE.Vector3() ];
	controller1.userData.matrices = [ new THREE.Matrix4(), new THREE.Matrix4() ];
	controller1.userData.altspace = { collider: { enabled: false } };
	scene.add( controller1 );

	controller2 = new Voxelarium.ViveController( 1 );
	controller2.standingMatrix = controls.getStandingMatrix();
	controller2.userData.points = [ new THREE.Vector3(), new THREE.Vector3() ];
	controller2.userData.matrices = [ new THREE.Matrix4(), new THREE.Matrix4() ];
	controller2.userData.altspace = { collider: { enabled: false } };
	scene.add( controller2 );

	var loader = new THREE.OBJLoader();
	loader.setPath( 'models/obj/vive-controller/' );
	loader.load( 'vr_controller_vive_1_5.obj', function ( object ) {

		var loader = new THREE.TextureLoader();
		loader.setPath( 'models/obj/vive-controller/' );

		var controller = object.children[ 0 ];
		controller.material.map = loader.load( 'onepointfive_texture.png' );
		controller.material.specularMap = loader.load( 'onepointfive_spec.png' );
		controller.castShadow = true;
		controller.receiveShadow = true;

		// var pivot = new THREE.Group();
		// var pivot = new THREE.Mesh( new THREE.BoxGeometry( 0.01, 0.01, 0.01 ) );
		var pivot = new THREE.Mesh( new THREE.IcosahedronGeometry( 0.002, 2 ) );
		pivot.name = 'pivot';
		pivot.position.y = -0.016;
		pivot.position.z = -0.043;
		pivot.rotation.x = Math.PI / 5.5;
		controller.add( pivot );

		controller1.add( controller.clone() );

		pivot.material = pivot.material.clone();
		controller2.add( controller.clone() );

	} );


}

function updateVoxelariumSettings() {
Voxelarium.Settings.use_basic_material = true;
}
globalThis.updateVoxelariumSettings = updateVoxelariumSettings;

var status_line;
	async function init() {

	if( !sceneRoot )
		sceneRoot = new THREE.Scene();

		if( !scene ) {
			//sceneRoot.add(
				scene = new THREE.Scene()
			// );
			sceneRoot.add( scene2 = new THREE.Scene() );
			sceneRoot.add( scene3 = new THREE.Scene() );
		}
		if( !Voxelarium.Settings.AltSpace ) {
			scene.matrixAutoUpdate = false;
			scene2.matrixAutoUpdate = false;
			scene3.matrixAutoUpdate = false;
		}
		// for phong hello world test....
	//	light = new THREE.PointLight( 0xffFFFF, 1, 10000 );
	//	light.position.set( 0, 0, 1000 );
  //		scene.add( light );
		camera = Voxelarium.camera = new THREE.PerspectiveCamera( 90, viewportSize().w / viewportSize().h, 0.001, 10000 );
		myPerspective( Voxelarium.camera.projectionMatrix, 90, viewportSize().w / viewportSize().h, 0.01, 10000 );

		Voxelarium.controls.orbit = new oControls(Voxelarium.camera);
		Voxelarium.controls.natural = new nControls(Voxelarium.camera);
		Voxelarium.controls.game = new gControls(Voxelarium.camera);
		Voxelarium.controls.core = new coreControls(Voxelarium.camera);
		
		if( !Voxelarium.Settings.VR ) {

//			renderer = new THREE.WebGLRenderer();
			const canvas = document.createElement( "canvas" );
			activeCanvas = canvas;     // so viewportSize() can see it
			console.log( "dom element created:", canvas, canvas.addEventListener );

			// Adapter and device FIRST, so they can be handed to the renderer.
			//
			// Without `device` in the parameters, three makes its own inside
			// init(): it walks every value of GPUFeatureName, calls
			// adapter.features.has() on each, and then requests a device with
			// the whole supported set as requiredFeatures. That was the 7.5s
			// gap between "awaited device" and "awaited render init" -- the two
			// calls below cost ~400ms between them, so it was not adapter or
			// device creation as such, it was doing it a second time with
			// every feature enabled.
			console.log( new Date(), "requesting adapter" );
			const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
			console.log( new Date(), "awaited adapter" );
			const device = a && (await a.requestDevice());
			console.log( new Date(), "awaited device" );

			renderer = new THREE.WebGPURenderer( { canvas
						, device
						, alpha:true//!canvas.r
						//, antialias:true
					});
			// Tone mapping: roll the highlights off instead of clipping them.
			//
			// Without this the output is clamped, so anything brighter than 1.0
			// lands on pure white and every value above it lands on the same
			// pure white -- the surface detail inside a sunlit patch is simply
			// gone. That is why lunar photographs look like white rock when the
			// regolith's albedo is about 0.12: the scene's dynamic range is far
			// wider than the medium's, and the top of it gets flattened.
			//
			// RenderPipeline applies this to the composited output (bloom
			// included) via outputColorTransform, which is on by default.
			//
			// VOX_TONEMAP picks the curve, since they differ in how much
			// saturation they keep and this scene has vivid neon edges to
			// protect:
			//   aces     filmic, the familiar one; can shift hue in highlights
			//   neutral  Khronos PBR Neutral; rolls off while holding colour
			//   agx      most highlight headroom, most desaturation
			//   linear / none   no curve, i.e. the old clipping behaviour
			// VOX_EXPOSURE scales before the curve; lower it if the sun still
			// flattens out.
			const toneMaps = {
				aces:    THREE.ACESFilmicToneMapping,
				neutral: THREE.NeutralToneMapping,
				agx:     THREE.AgXToneMapping,
				linear:  THREE.LinearToneMapping,
				none:    THREE.NoToneMapping,
			};
			// Defaults are ACES at 0.5, not neutral at 1.0.
			//
			// Chosen by eye against this scene rather than as a general
			// preference: neutral at full exposure washes out, and the filmic
			// curve with the headroom of a lower exposure keeps the neon edges
			// and the ore vivid. Space is mostly black anyway, so there is no
			// midtone detail being crushed.
			const wanted = globalThis.process?.env?.VOX_TONEMAP || "aces";
			renderer.toneMapping = toneMaps[ wanted ] ?? THREE.ACESFilmicToneMapping;
			renderer.toneMappingExposure =
				Number( globalThis.process?.env?.VOX_EXPOSURE ) || 0.5;
			if( !( wanted in toneMaps ) )
				console.warn( "VOX_TONEMAP=" + wanted + " unknown; using aces."
					+ " expected " + Object.keys( toneMaps ).join( " | " ) );
			console.log( "tone mapping:", wanted,
				"exposure", renderer.toneMappingExposure );

			const element = renderer.domelement || canvas;
			const ctx = element.getContext("webgpu");
			console.log( new Date(), "got context" );
			//debugger;

			//ctx.configure( { device, 
			//		format: 'bgra8unorm', // Set color format to BGRA 
			//		alphaMode: 'premultiplied',
			//	  } );
			//console.log( "Renderer created:", renderer, "ctx:", ctx, "device:", device );
			await renderer.init(  ).then( ()=>{
				//renderer.setSize( window.innerWidth, window.innerHeight );
				//console.log( "Setting clear color.." );
				console.log( new Date(), "awaited render init..." );
				// 0.2, and it is NOT a transparency setting -- it is counted
				// more than once.
				//
				// glow.renderer.js composes `backgroundPass.add( worldPass )
				// .add( bloomColor )`, and each pass() renders into its own
				// target cleared with THIS colour. So the clear contributes
				// once per pass and the results are summed: 0.2 + 0.2 + 0 lands
				// near 0.4, while 1.0 sums to 2.0, saturates the output alpha
				// and swamps the geometry added into the same pixels -- the
				// window goes solid and nothing shows.
				//
				// Raising it to 1 to "stop the background being see-through" is
				// therefore wrong twice over: the see-through is the sum of the
				// per-pass clears, not this number, and making it opaque loses
				// the scene. The principled fix is for the background pass to
				// clear opaque and the additive passes to clear at alpha 0, so
				// the total is exactly 1 -- but that needs per-pass clear
				// control rather than one renderer-wide value.
				const clearAlpha = globalThis.process?.env?.VOX_CLEAR_ALPHA === undefined
					? 0.2
					: Number( globalThis.process.env.VOX_CLEAR_ALPHA );
				// VOX_CLEAR_COLOR is a diagnostic as much as a setting: against
				// a black clear, "the scene is dark or empty" and "nothing is
				// being presented" look identical. A distinctive colour tells
				// them apart in one run.
				const clearColor = globalThis.process?.env?.VOX_CLEAR_COLOR
					? Number( globalThis.process.env.VOX_CLEAR_COLOR )
					: 0x000000;
				renderer.setClearColor( clearColor, clearAlpha );
				console.log( "[render] clear", "#" + clearColor.toString( 16 ).padStart( 6, "0" ),
					"alpha", clearAlpha );
				if( Voxelarium.Settings.use_basic_material ) {
					renderer.autoClear = false;
					renderer.autoClearColor = false;
					renderer.autoClearDepth = false;
				}
				//renderer.setClearColor( 0x300000 );
				//renderer.setClearAlpha( 0 );
				if( "r" in canvas) renderer.setSize( canvas.r.width, canvas.r.height );
				else renderer.setSize( window.innerWidth, window.innerHeight );

				// Re-derive the projection from the size the renderer actually
				// took. The camera is built before this canvas exists, so it
				// was created against window.innerWidth/innerHeight -- which
				// the document shim reports as a default 1024x768 regardless of
				// the real window. The framebuffer then came from canvas.r and
				// the two disagreed, stretching everything on screen.
				{
					const v = viewportSize();
					Voxelarium.camera.aspect = v.w / v.h;
					Voxelarium.camera.updateProjectionMatrix?.();
					myPerspective( Voxelarium.camera.projectionMatrix, 90,
						v.w / v.h, 0.01, 10000 );
					console.log( "projection set to", v.w + "x" + v.h,
						"aspect", ( v.w / v.h ).toFixed( 3 ) );
				}
				//console.log( "size/", canvas.r.width, canvas.r.height, window.innerWidth, window.innerHeight );
			} );
			if( renderer.domElement ) {
				renderer.domElement.addEventListener( "click", () => renderer.domElement.focus() );
		
				document.body.appendChild( renderer.domElement );
		
				renderer.domElement.setAttribute( "tabindex", 1 );
				Voxelarium.controls.setDOM( renderer.domElement );
			} else {
			}


			if( "r" in canvas ) {
				if(0)
				canvas.r.on("draw", (image)=>{
					console.log( "canvas redraw event?")
					//image.fill( 0 );
					//image.text( "Hello + FPS:" + "First Draw",  50, 50, 0xFFFFFFFF );
				});
				canvas.r.show();
			}
			Voxelarium.renderer = renderer;
			Voxelarium.controls.setDOM( canvas );

			
			window.addEventListener( "resize", ()=>{
				const v = viewportSize();
				myPerspective( Voxelarium.camera.projectionMatrix, 90, v.w / v.h, 0.01, 10000 );
				Voxelarium.camera.aspect = v.w / v.h;
				renderer.setSize( v.w, v.h );
			} );



			camera.matrixAutoUpdate = false;
			camera.position.y = 3.3;
			camera.position.x = 1.5;
			camera.position.z = 1.5;
                        camera.matrix.origin.copy( camera.position );

			if ( !renderer.extensions?.get('WEBGL_depth_texture') ) {
					          supportsExtension = false;
					          //document.querySelector('#error').style.display = 'block';
					         //return;
			}


			// Follows the player -- see the position copy in animate(). Exposed
			// on Voxelarium so the frame loop can reach it.
			//
			// A flashlight, not a bulb: a PointLight radiates equally in all
			// directions, so there is nothing for "turning with the camera" to
			// change -- only a cone has a facing.
			//
			// The cone is also where the long-hunted "slicing plane" came from.
			// A cone cuts a plane in a conic section, and when the axis runs
			// roughly parallel to that plane -- which is exactly what happens
			// when you look along a floor or a wall -- the section is a
			// hyperbola, i.e. a near-straight line. With a tight penumbra that
			// line is a hard edge, its apex follows the player because the cone
			// apex does, and it does not appear to swing with the camera because
			// a hyperbola through your own position looks much the same whichever
			// way you turn. Confirmed by VOX_NO_PLAYER_LIGHT=1: edge gone.
			//
			// So: penumbra 1.0, which fades the whole rim instead of cutting it,
			// and a wider angle so the falloff is spread over more of the view.
			// The other knobs: drop decay to 0 for a flat unattenuated beam,
			// narrow the angle back down for a torch rather than a lantern.
			//
			// VOX_NO_PLAYER_LIGHT=1 drops its intensity to 0 without removing it,
			// so "is the player light responsible for X" is one relaunch rather
			// than an edit. Everything else stays wired.
			const noPlayerLight = globalThis.process?.env?.VOX_NO_PLAYER_LIGHT === "1";
			const sun = Voxelarium.playerLight = new THREE.SpotLight(
				0xffffff, noPlayerLight ? 0 : 1, 100.0, Math.PI / 3, 1.0, 1 );
			sun.position.set( 1, 1, 1 );
			scene2.add( sun );
			// A SpotLight aims at its target's world position, and the target is
			// a plain Object3D that only gets a world matrix if it is in the
			// graph being rendered. Forgetting this is why spot lights silently
			// keep pointing at the origin.
			scene2.add( sun.target );

			// VOX_LIGHT_HELPER=1 draws the cone three will actually use, from
			// the light's own matrixWorld and target -- so it cannot disagree
			// with the real aim the way a reasoned guess can. Wrapped because
			// the helper builds LineSegments with a classic LineBasicMaterial,
			// and the WebGPU backend has to map that to a node material; if that
			// ever stops working the diagnostic should not take the app with it.
			if( globalThis.process?.env?.VOX_LIGHT_HELPER === "1" ) {
				try {
					lightHelper = new THREE.SpotLightHelper( sun, 0x00ff00 );
					scene2.add( lightHelper );
					console.log( "[playerLight] cone helper on" );
				} catch( err ) {
					console.warn( "[playerLight] SpotLightHelper unavailable:", err.message );
					lightHelper = null;
				}
			}

			// World lighting lives here because the voxel clusters do -- see
			// cluster.THREE_solid below. The HemisphereLight and DirectionalLight
			// in setupViveControls() go on `scene`, and that function only runs
			// in VR mode, so in a normal run nothing was lighting the world but
			// a flat white ambient.
			//
			// Hemisphere gives sky-above / ground-below tint so faces pointing
			// different ways are not identically lit, and the directional light
			// is the sun: fixed direction, so it reads as a real light source
			// rather than following you around. Between them the ambient only
			// has to lift the shadowed side off black, hence 0.35 rather than
			// the 1.0 wash it was.
			// SOLAR INTENSITY is a property of where you are, not a constant.
			//
			// Irradiance falls off with the square of the distance to the star,
			// so the rings of Saturn get roughly a hundredth of what the inner
			// belt gets. That makes the sun the natural place to express "where
			// in the system is this", and it wants to be a variable rather than
			// a tuned constant -- hence Voxelarium.sun, which can be moved at
			// runtime, with VOX_SUN to set it at launch.
			//
			// It is a DirectionalLight because a star is effectively at
			// infinity: parallel rays, no falloff across the scene. Distance to
			// the star scales its INTENSITY; it does not dim objects that are
			// further from the camera.
			const sunIntensity = Number( globalThis.process?.env?.VOX_SUN ) || 2.0;
			const worldSun = new THREE.DirectionalLight( 0xfff4e0, sunIntensity );
			scene2.add( worldSun );
			Voxelarium.sun = worldSun;

			// AIM IT OFF-AXIS.
			//
			// It was at (0.4, 1, 0.25) -- within about 20 degrees of straight
			// down, so it lit tops and left every vertical face in the same
			// shade. A light low and to one side is what gives a surface a lit
			// side, a dark side and a terminator between them, which is what
			// makes the shape readable at all.
			//
			// Azimuth is degrees around Y from +Z, elevation is degrees above
			// the horizon. 40/30 is the default: enough height to light upward
			// faces, low enough to rake across the verticals.
			Voxelarium.sunAzimuth   = Number( globalThis.process?.env?.VOX_SUN_AZ ) || 40;
			Voxelarium.sunElevation = Number( globalThis.process?.env?.VOX_SUN_EL ) || 30;

			// A DAY is just the azimuth advancing. VOX_DAY is its length in
			// seconds (0 = a fixed sun). It only moves the direction, so there
			// is no cost beyond setting a vector per frame.
			//
			// This does not fix a dark side -- it moves it, which is the point:
			// anything parked in shadow eventually comes into the light.
			Voxelarium.sunDayLength = Number( globalThis.process?.env?.VOX_DAY ) || 0;

			Voxelarium.aimSun = function( az = Voxelarium.sunAzimuth,
			                              el = Voxelarium.sunElevation ) {
				Voxelarium.sunAzimuth = az;
				Voxelarium.sunElevation = el;
				const a = az * Math.PI / 180, e = el * Math.PI / 180;
				const ce = Math.cos( e );
				// position is a DIRECTION for a DirectionalLight (it points at
				// its target, the origin), so magnitude does not matter.
				worldSun.position.set( ce * Math.sin( a ), Math.sin( e ), ce * Math.cos( a ) );
			};
			Voxelarium.aimSun();

			// Ambient and hemisphere are FILL, and in space there is very little
			// of it -- no atmosphere to scatter, no ground bounce. They were
			// carrying most of the scene (0.6 + 0.35 against a 0.45 sun), which
			// is what made everything read flat and washed out: fill light has
			// no direction, so it cannot shade. Dropping them and letting the
			// sun dominate is both more correct here and more vivid.
			//
			// Not zero: unlit faces in a vacuum go absolutely black, and some
			// starlight/planetshine fill keeps the far side readable.
			const fill = Number( globalThis.process?.env?.VOX_FILL ) || 0.12;
			scene2.add( new THREE.HemisphereLight( 0x99aacc, 0x665544, fill ) );
			scene2.add( new THREE.AmbientLight( 0xffffff, fill * 0.5 ) );
			console.log( "[light] sun", sunIntensity, "fill", fill,
				"az", Voxelarium.sunAzimuth, "el", Voxelarium.sunElevation,
				"day", Voxelarium.sunDayLength || "fixed" );

/*
			const sun2 = new THREE.PointLight( 0xffffff, 1, 100.0 );
			sun2.position.set( 0, 2, 2 );
			Voxelarium.inventory.THREE_solid.add( sun2 );                  // or scene2 — wherever the voxel mesh lives
			Voxelarium.inventory.THREE_solid.add( new THREE.AmbientLight( 0x404040 ) );
*/
			// (removed two debug marker cubes -- purple 0x7f00ff at (0,4,2) in
			// scene3, pink 0xff007f at (1,1,1) in scene2. The pink one bloomed
			// because scene2 is the glow pass.)
			console.log( new Date(), "Settings is:", Voxelarium.Settings );

  			if( !Voxelarium.Settings.use_basic_material ){
  							glow.makeComposers( renderer, scene
  								, ()=>{
  									// Guarded: a sector only gets solid_geometry when it is
  									// first meshed, and a streamed empty sector never is.
  									// This walked every sector in the cluster assuming
  									// geometry existed, which held only while the editor's
  									// one hand-made sector was the whole world.
  									clusters.forEach( (cluster)=>{ cluster.SectorList.forEach( (sector)=>{
  										if( sector.solid_geometry )
  											sector.solid_geometry.geometry.uniforms.edge_only = 0;
  									})})
  								}
  								, scene2
  								, ()=>{
  									clusters.forEach( (cluster)=>{ cluster.SectorList.forEach( (sector)=>{
  										if( !sector.solid_geometry ) return;
  										sector.solid_geometry.geometry.uniforms.edge_only = 1;
  									})})
  								}
  								, scene3
  							);
  					 }
		}
		else {
                       // is VR...
			if( !Voxelarium.Settings.AltSpace ) {
				navigator.getVRDisplays().then(function(displays) {
				  if (displays.length > 0) {
				    vrDisplay = displays[0];
				  }
				});

				renderer = new THREE.WebGLRenderer( { antialias: true } );
				renderer.setPixelRatio( window.devicePixelRatio );
				renderer.setSize( window.innerWidth, window.innerHeight );
				renderer.sortObjects = false;
				renderer.autoClear = false;
				renderer.shadowMap.enabled = true;
				renderer.gammaInput = true;
				renderer.gammaOutput = true;
			
				document.body.appendChild( renderer.domElement );
				Voxelarium.renderer = renderer;
				effect = new THREE.VREffect( renderer );
				effect.autoSubmitFrame = false;
				effect.autoClear = false;
				effect.setSize( window.innerWidth, window.innerHeight );


									if( !Voxelarium.Settings.use_basic_material ){
													glow.makeComposers( effect, scene
														, ()=>{
															clusters.forEach( (cluster)=>{ cluster.SectorList.forEach( (sector)=>{
																if( !sector.solid_geometry ) return;
																sector.solid_geometry.geometry.uniforms.edge_only = 0;
															})})
														}
														, scene2
														, ()=>{
															clusters.forEach( (cluster)=>{ cluster.SectorList.forEach( (sector)=>{
																if( !sector.solid_geometry ) return;
																sector.solid_geometry.geometry.uniforms.edge_only = 1;
															})})
														}
														, scene3
													);
											 }

		 		if ( typeof WEBVR !== "undefined" )
					if ( WEBVR.isAvailable() === true ) {

						document.body.appendChild( WEBVR.getButton( effect ) );

					} else {
						document.body.appendChild( WEBVR.getMessage() );

					}

			} else { // is AltSpace

			}
			setupViveControls( scene );
		}


		if( !Voxelarium.Settings.VR ) {
			scene.add( Voxelarium.controls.game.casting.mesh );
			camera.matrixAutoUpdate = false;
		}
		console.log( '... going to init....' );
		startMemoryLog();
		initVoxelarium();

		//
		//scene2.add( controlGame.casting.mesh )
	}

function slowanim() {
	setTimeout( animate, 256 );
}

function handleController( controller ) {
  // update controller object from VR input (gamepad)
	controller.update();

	var pivot = controller.getObjectByName( 'pivot' );

	if ( pivot ) {

		pivot.material.color.copy( controller.getColor() );

		var matrix = pivot.matrixWorld;

		var point1 = controller.userData.points[ 0 ];
		var point2 = controller.userData.points[ 1 ];

		var matrix1 = controller.userData.matrices[ 0 ];
		var matrix2 = controller.userData.matrices[ 1 ];

		point1.setFromMatrixPosition( matrix );
		matrix1.lookAt( point2, point1, THREE.Vector3Up );

		if ( controller.getButtonState( 'trigger' ) ) {

      // this is the old drawing code...
			//stroke( controller, point1, point2, matrix1, matrix2 );

		}

		point2.copy( point1 );
		matrix2.copy( matrix1 );

	}

}


//------------------------------------------------------------------------
//  render
//------------------------------------------------------------------------

var priorError = { message: ""};
let aaa = false;
function render() {
	if(!aaa) {
		console.log("autoclear=", Voxelarium.renderer.autoClear, 				renderer.autoClearColor ,
						renderer.autoClearDepth 
	);
		aaa = true;
	}
	if( Voxelarium.Settings.VR ) {

		if( Voxelarium.Settings.AltSpace ){
			try {
				renderer.render( sceneRoot );
				renderer.render( scene );
			}catch( err ) {
				console.log( err );
			}
		}
    else if( Voxelarium.Settings.use_basic_material ) {
		  effect.render( scene, camera );
		  effect.render( scene2, camera );
		  effect.render( scene3, camera );
		  effect.submitFrame();
		}
		else
	    glow.render( effect );

	}
	else {
		if( Voxelarium.Settings.use_basic_material ) {
			renderer.clear();
			renderer.render( scene, camera );
			renderer.render( scene2, camera );
			renderer.render( scene3, camera );
		}
		else
			glow.render( effect );

	//	const img = Voxelarium.renderer.domElement.r.getImage();
	//	img.text( "Hello + FPS:" + "First Draw",  50, 50, 0xFFFFFFFF );
  }
}
//render();

var clock = new THREE.Timer();
var db_delta = 0;
var start = Date.now();
function animate() {
	clock.update( performance.now() );
	var delta = clock.getDelta();
	var now = Date.now();
	//console.log( "frame tick." );
	if( delta > 0.1 || (now - start) > 100 )
		console.log( "Tick is:", delta, now - start );



	delta = (now - start)/1000;
	start = now;

	// Advance the day. Azimuth only -- a real sun's elevation varies with
	// latitude and season, neither of which exists here yet.
	if( Voxelarium.sunDayLength > 0 && Voxelarium.aimSun )
		Voxelarium.aimSun(
			( Voxelarium.sunAzimuth + delta * 360 / Voxelarium.sunDayLength ) % 360 );

	/*
	scene.traverse( o => { o.frustumCulled = false; } );
	scene2.traverse( o => { o.frustumCulled = false; } );
	scene3.traverse( o => { o.frustumCulled = false; } );
*/
/*
scene.traverse( o => console.log( "s1:", o.type, o.name || '', 'visible=', o.visible,
                                  'pos=', o.position.toArray() ) );
scene2.traverse( o => console.log( "s2:", o.type, o.name || '', 'visible=', o.visible,
                                  'pos=', o.position.toArray() ) );
scene3.traverse( o => console.log( "s3:", o.type, o.name || '', 'visible=', o.visible,
                                  'pos=', o.position.toArray() ) );



								  scene2.traverse( o => {
									if ( o.isMesh ) {
										const g = o.geometry;
										console.log( 'mesh used:', g.drawRange,
													 'pos count:', g.getAttribute('position')?.count,
													 'pos[0..2]:', Array.from(g.getAttribute('position').array.slice(0,9)) );
									}
								} );								  
*/

	db_delta += delta;
		if( !Voxelarium.db.player.positionUpdate ) {
			Voxelarium.controls.update( delta );
			if( db_delta > 0.500 ) {
				Voxelarium.db.animate();
				db_delta = 0;
			}
		}
		else {
			// this writes it...
			Voxelarium.db.player.positionUpdate = false;
		}

		if( Voxelarium.Settings.VR ) {
			handleController( controller1 );
			handleController( controller2 );
		}

		// Per frame, unlike db.animate() which runs twice a second: remote
		// player markers ease toward their last reported position rather than
		// stepping to it.
		Voxelarium.db.tickPlayers?.( delta );

		Voxelarium.selector.update();

		// Carry the point light with the player. It lives in scene2 (where the
		// voxel clusters are), not parented to the camera -- a light that is a
		// child of the camera only works if the camera is itself in the scene
		// graph being rendered, and it is not. Copying the position each frame
		// is equivalent and has no such dependency.
		//
		// This is the seed of the flashlight idea: once the material branches
		// texture-vs-edges on received light, this light's falloff is what
		// decides where the world resolves into real texture.
		if( Voxelarium.playerLight ) {
			const light = Voxelarium.playerLight;
			light.position.copy( camera.matrix.origin );

			// A spot light aims from its own world position at its target's, so
			// the aim is a direction we have to supply. Two candidates exist and
			// they are NOT guaranteed to agree:
			//
			//   camera.matrix.forward   -- this codebase's own convention,
			//                              -column2 of the hand-driven matrix.
			//   camera.getWorldDirection -- derived from camera.matrixWorld,
			//                              which is what the renderer actually
			//                              projects with.
			//
			// If the hand-driven matrix and matrixWorld have diverged, the first
			// aims the light somewhere the second is not looking -- which looks
			// exactly like "the beam turns with me but lights the wrong side".
			// VOX_LIGHT_AIM picks which one is used so the two can be compared
			// directly rather than reasoned about:
			//
			//   VOX_LIGHT_AIM=matrix (default)  camera.matrix.forward
			//   VOX_LIGHT_AIM=world             camera.getWorldDirection()
			//   VOX_LIGHT_AIM=down              straight down, a lantern
			//
			// `down` is the control: it must give a clean pool centred under you
			// that does not care which way you face. If it does, the light
			// plumbing is sound and only the aim vector is in question.
			const fwd = camera.matrix.forward;
			const len = fwd ? Math.hypot( fwd.x, fwd.y, fwd.z ) : 0;

			camera.getWorldDirection( worldDir );

			if( ( playerLightLogged = ( playerLightLogged + 1 ) || 1 ) % 120 === 1 ) {
				// Both candidates, side by side, about twice a second. If they
				// match, the aim is right and the look is about surface normals;
				// if they differ, that difference IS the bug.
				const f = ( v ) => "(" + v.x.toFixed( 3 ) + "," + v.y.toFixed( 3 )
					+ "," + v.z.toFixed( 3 ) + ")";
				console.log( "[playerLight] matrix.forward", f( fwd ),
					"getWorldDirection", f( worldDir ),
					"dot", ( fwd.x * worldDir.x + fwd.y * worldDir.y
						+ fwd.z * worldDir.z ).toFixed( 3 ) );
			}

			const aim = globalThis.process?.env?.VOX_LIGHT_AIM || "matrix";

			if( aim === "down" )
				light.target.position.copy( camera.matrix.origin ).y -= 1;
			else if( aim === "world" )
				light.target.position.copy( camera.matrix.origin ).add( worldDir );
			else if( len > 1e-6 )
				light.target.position.copy( camera.matrix.origin )
					.addScaledVector( fwd, 1 / len );
			else
				// No usable forward: aim straight down so it reads as a lamp
				// rather than silently pointing at a world axis.
				light.target.position.copy( camera.matrix.origin ).y -= 1;

			if( fwd?.delete ) fwd.delete();
			// The target is a bare Object3D; nothing else updates it.
			light.target.updateMatrixWorld();

			// VOX_LIGHT_HELPER=1 draws the cone three is actually going to use,
			// which turns "where is it pointing" from a deduction into something
			// on screen.
			if( lightHelper ) lightHelper.update();
		}

		Voxelarium.inventory.animate( camera, delta );

		  
		if( slow_animate )
			requestAnimationFrame( slowanim );
		else {
				if( Voxelarium.Settings.VR )
					vrDisplay.requestAnimationFrame( animate )
				else
					requestAnimationFrame( animate );
		}
		//var unit = Math.PI/2; //worst case visible

		//stats.end();
		render();
		//stats.begin();
if( (Date.now() - start) > 100 ) {

	console.log( "render time Tick is:", delta, Date.now() - start );
}
	start = Date.now();
}



function initVoxelarium() {
	var basicMesher = Voxelarium.BasicMesher(  );
	let smoothMesher = new SmoothMesher();
	var voxelUniverse = Voxelarium.World();
	var geometryShader;

	var geometryMaterial = Voxelarium.Settings.use_basic_material
			? Voxelarium.GeometryBasicBuffer()
			: Voxelarium.GeometryBuffer();

	geometryShader = Voxelarium.Settings.use_basic_material
			? //new THREE.MeshNormalMaterial()
				new THREE.MeshBasicMaterial()
	    : Voxelarium.GeometryShader();

	// Exposed so other modules can build world geometry without reaching back
	// into this file -- the other-player markers in Voxelarium.db.js need the
	// same material the voxels use (it samples the texture atlas) and the scene
	// the world lives in. scene2, not scene: that is where cluster.THREE_solid
	// and the lights are.
	Voxelarium.geometryShader = geometryShader;
	Voxelarium.worldScene = scene2;

		//geometryShader.side = THREE.DoubleSide;
		//Voxelarium.TextureAtlas.init( 32, 64 );

		console.log( "Begin Server database connection..." );
		Voxelarium.db.init( ()=>{
			console.log( "Server connected..." );
			//geometryShader.uniforms.map.value = Voxelarium.TextureAtlas.texture;
			geometryShader.vertexColors = THREE.VertexColors;
			if( geometryShader.uniforms )
				geometryShader.uniforms.map.value = Voxelarium.TextureAtlas.texture;
			
			geometryShader.map = Voxelarium.TextureAtlas.texture;
			//geometryShader.needsUpdate = true;
			//document.body.appendChild( Voxelarium.TextureAtlas.canvas );
			//mesh.material.needsUpdate = true;


			//geometryShaderMono = Voxelarium.GeometryShaderMono();
			//scene2.add( new THREE.Mesh( geometryMaterial.geometry, geometryShader) );

			// "main" is the editor's one persistent body. A fixed name rather
			// than a generated id so the same cluster is reclaimed every run --
			// its sectors are stored under it. When clusters become real bodies
			// (asteroids, ships) each gets its own stable id from the world.
			// `generated` marks this as the world: unbounded, and sectors you
			// have not built in are filled by the generator rather than left
			// empty. A ship or an asteroid you construct would pass false.
			var cluster = voxelUniverse.createCluster( basicMesher, 0.1, "main", true );
			cluster.THREE_solid = new THREE.Object3D();
			if( Voxelarium.Settings.AltSpace )
				cluster.THREE_solid.userData.altspace = { collider: { enabled: false } };
			scene2.add( cluster.THREE_solid );
			clusters.push( cluster );
			cluster.pivot.add( Vector3Pool.new( cluster.voxelUnitSize * ( cluster.sectorSizeX/2 )
					, -1 * cluster.voxelUnitSize * ( cluster.sectorSizeY/2 )
					, cluster.voxelUnitSize * ( cluster.sectorSizeZ/2 ) ).delete() );

			Voxelarium.controls.orbit.center = cluster.pivot;
			Voxelarium.controls.game.clusters = clusters;

			// The db needs a cluster handle to place sectors the server
			// streams at us -- a pushed sector for a position we have never
			// visited has to be created, not just filled. The only other
			// assignment of this sits inside the /* */ block at line 756 of
			// src/Voxelarium.db.js, so currentCluster has always been null here.
			Voxelarium.db.world.cluster = cluster;

			//var sector = Voxelarium.Sector(cluster,0,-1,0);
			var sector = cluster.createSector( 0, 0, 0 );
			// Placeholder content so there is something to mesh and something
			// for the cursor to hit before any sector arrives from the server.
			//
			// Was fillSector( Voxelarium.Voxels.types[2] ) -- a type named by
			// POSITION, in a table that streams in asynchronously. When type
			// loading moved behind a network round trip, types[2] was undefined,
			// fillSector took its void branch and filled the sector with null,
			// and the world came up empty: nothing to mesh and nothing for
			// rayCast to hit, so the add/delete cursor stopped selecting.
			//
			// Take whatever solid type is actually loaded instead, and say so
			// when there is none rather than silently producing a void sector.
			// A sector arriving from the server overwrites this anyway.
			const placeholder = Voxelarium.Voxels.types.find( (t,i)=> i > 0 && t );
			if( placeholder ) sector.fillSector( placeholder );
			else console.log( "no voxel types loaded yet - placeholder sector left empty" );

			//var s = sector.stringify();
			//sector.decode( s );
			//console.log( "sector encode looks like", s );
			basicMesher.initCulling( sector );

			// this was patched/hacked to do the full sector including
			// neighbors if they exist.
			basicMesher.SectorUpdateFaceCulling( sector, true )
			//basicMesher.SectorUpdateFaceCulling_Partial( cluster, sector, Voxelarium.FACEDRAW_Operations.ALL, true )
			basicMesher.MakeSectorRenderingData( sector );

			Voxelarium.db.world.cluster = cluster;
			Voxelarium.db.world.loadSector( sector ); // hook into database event read.

			// frustumCulled OFF, as attachSectorMesh() does for streamed sectors.
			//
			// A sector's bounds are never maintained: three computes
			// geometry.boundingSphere once, on the first render, and nothing
			// invalidates it when the mesher rebuilds the attribute arrays. It
			// is computed over the WHOLE array -- including the slack past
			// `used`, which is zeros, i.e. the cluster origin.
			//
			// While cubes drew the entire world that sphere was huge and the
			// test always passed. With the isosurface taking the terrain, this
			// mesh holds only the placed rigid blocks, so the sphere shrinks to
			// something like "origin to those blocks" and the blocks sit near
			// its rim -- which culls them over part of the view even while you
			// are looking straight at them.
			sector.THREE_solid = new THREE.Mesh( sector.solid_geometry.geometry, geometryShader );
			sector.THREE_solid.frustumCulled = false;
			cluster.THREE_solid.add( sector.THREE_solid );

			scene2.add( Voxelarium.selector.meshGlow );
			scene3.add( Voxelarium.selector.mesh );
			scene3.add( Voxelarium.inventory.THREE_solid );

			console.log( "Starting animation thread..." );

			requestAnimationFrame( animate );
		}, 8);
	//});


}



var instanceRef;
var sceneSync;
var sim;

function initAltSpace( init ) {
	sim = altspace.utilities.Simulation( {auto:false });
	renderer = sim.renderer;
	camera = Voxelarium.camera = sim.camera;

	if (altspace.inClient) {
		// internally use this to attach events for inventory (for instance)
		Object.defineProperty( renderer, "domElement", { value: document } );
	}

	sceneRoot = sim.scene;

	var inCodePen = altspace.utilities.codePen.inCodePen;
		altspace.utilities.sync.connect({
					appId: 'Voxelarium.js',
				authorId: inCodePen ? altspace.utilities.codePen.getAuthorId() : 'd3x0r',
				instanceId: inCodePen ? altspace.utilities.codePen.getPenId() : null
		}).then(function(connection) {
				instanceRef = connection.instance;

				sceneSync = altspace.utilities.behaviors.SceneSync(instanceRef, {
					instantiators: {
						'Piece': function(initData){

							gameObjects.add(object3d);
							return object3d;
						}
					},
					ready: function(firstInstance){
							console.log( "got 'ready' which is add scenes?")
						if (firstInstance){
							console.log( "is first once?")
							//arrangePieces();
						}
						//gameObjects.add(board);
						//sim.scene.add(scene);
						//sim.scene.add(scene2);
						//sim.scene.add(scene3);
						//for(var i=0; i < whitePieces.length; i++){
							if (firstInstance) {
								//var white = sceneSync.instantiate('Piece', { index: i, color: 'white' });
								//var black = sceneSync.instantiate('Piece', { index: i, color: 'black' });
							}
						//}
					}
				});
				sim.scene.addBehavior(sceneSync);


				if (altspace.inClient) {
					altspace.getThreeJSTrackingSkeleton().then( (s)=>{
						skeleton = s;
						head = skeleton.getJoint( "Head" );
					} )

						altspace.getEnclosure().then(function (enclosure) {
								var scale =  enclosure.pixelsPerMeter;// * 0.0254;
								sceneScale = new THREE.Vector3( scale, scale,scale );
								sceneOffset = new THREE.Vector3( 0, -enclosure.innerHeight / 2, 0 );
						    sceneRoot.scale.set( scale, scale,scale );
								sceneRoot.position.y -= enclosure.innerHeight / 2;
						});
				} else {
						sim.camera.position.z = 32;
						sim.camera.position.y = 0;
						sim.camera.lookAt(sim.scene.position);
						console.log( 'seting scene to ', sim.scene )
						//sim.scene.position.y = -enclosure.innerHeight / 2
						//scene = sim.scene;
						//scene2 = sim.scene;
						//scene3 = sim.scene;
				}
				init();
     } );
}

if( Voxelarium.Settings.AltSpace )
	initAltSpace( init );
else
	Voxelarium.onready( init );
