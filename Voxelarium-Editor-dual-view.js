"use strict";

import THREE from "./three.loader.js"
window.THREE = THREE;
import {Voxelarium} from "./Voxelarium-dual-view.js"
import {consts,Vector3Pool} from "./three.js/personalFill.js"
import {myPerspective} from './three.js/my_perspective.js'

//var words1 = voxelUniverse.createTextCluster( "Hello World" );
//var glow = require( './glow.renderer.js' );
let supportsExtension;
var controls;
var sceneRoot;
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
var sceneScale = consts.Vector3One;
var sceneOffset = consts.Vector3Zero;
var skeleton;
var head;

	var tests = [];
	var clusters = [];

var screen = { width:window.innerWidth, height:window.innerHeight };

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
			;//controls = new THREE.VRControls( camera );
		if( controls ) controls.standing = true;

	scene.add( new THREE.HemisphereLight( 0x888877, 0x777788 ) );

	headLight = new THREE.DirectionalLight( 0xffffff );
	headLight.position.set( 0, 6, 0 );
	headLight.castShadow = true;
	headLight.shadow.camera.top = 2;
	headLight.shadow.camera.bottom = -2;
	headLight.shadow.camera.right = 2;
	headLight.shadow.camera.left = -2;
	headLight.shadow.mapSize.set( 4096, 4096 );
	scene.add( headLight );

}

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

		camera = Voxelarium.camera;
		if( !Voxelarium.Settings.VR ) {

			Voxelarium.renderer = renderer = new THREE.WebGPURenderer();
			renderer.domElement.setAttribute( "tabindex", 1 )
			// One explicit clear per frame, then both viewports drawn into it.
			// On WebGPURenderer autoClear alone is not enough -- the colour and
			// depth flags decide each pass's loadOp, so all three go off.
			renderer.autoClear = false;
			renderer.autoClearColor = false;
			renderer.autoClearDepth = false;
			renderer.setClearColor( 0x101018, 1.0 );
			renderer.setSize( window.innerWidth, window.innerHeight );
			window.addEventListener( "resize", ()=>{
				myPerspective( Voxelarium.camera.projectionMatrix, 90, window.innerWidth/2 / window.innerHeight, 0.01, 10000 );
				//Voxelarium.camera2.top = -1/window.innerWidth/2 ;
				//Voxelarium.camera2.bottom = 1/window.innerWidth/2 ;
				Voxelarium.camera2.top = 50/Math.sqrt(window.innerWidth);
				Voxelarium.camera2.bottom = -50/Math.sqrt(window.innerWidth);
				Voxelarium.camera2.top = window.innerHeight/(window.innerWidth/4);
				Voxelarium.camera2.bottom = -window.innerHeight/(window.innerWidth/4);
				Voxelarium.camera2.updateProjectionMatrix();
				//Voxelarium.camera2.left = window.innerWidth/2 * (window.innerHeight/window.innerWidth/2) / -2;
				//Voxelarium.camera2.right = window.innerWidth/2 * (window.innerHeight/window.innerWidth/2) / 2;
				//50/Math.sqrt(window.innerWidth), -50/Math.sqrt(window.innerWidth)
				//Voxelarium.camera2.left = window.innerWidth/2 * (window.innerHeight/window.innerWidth/2) / -2;
				//Voxelarium.camera2.right = window.innerWidth/2 * (window.innerHeight/window.innerWidth/2) / 2;
				renderer.setSize( window.innerWidth, window.innerHeight ) 
			} );
			document.body.appendChild( renderer.domElement );

			
			Voxelarium.controls.setDOM( renderer.domElement );

			camera.matrixAutoUpdate = false;
			// Just inside the near edge of the generated field (3x3 sectors =
			// 9.6 units square), at about eye height, looking down -Z toward
			// the wall.
			camera.position.y = 0.8;
			camera.position.x = 4.8;
			camera.position.z = 8.0;
			camera.matrix.origin.copy( camera.position );
			
			Voxelarium.camera2.matrixAutoUpdate = false;
			Voxelarium.camera2.matrix.copy( camera.matrix );

			// WebGPU's device comes up asynchronously; render() needs it.
			await renderer.init();
		}
		else {
			// VR went through WebGLRenderer + XRButton, which WebGPURenderer
			// does not support; see the VR notes in the main editor.
			console.warn( "dual view: VR is not supported on the WebGPU path" );
			return;
		}


		if( !Voxelarium.Settings.VR ) {
			scene.add( Voxelarium.controls.game.casting.mesh );
			camera.matrixAutoUpdate = false;
			Voxelarium.camera2.matrixAutoUpdate = false;
		}
		initVoxelarium();

		//
		//scene2.add( controlGame.casting.mesh )
	}

function slowanim() {
	setTimeout( animate, 256 );
}

function handleController( controller ) {
	return;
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
function render() {
	Voxelarium.camera2.matrix.copy( camera.matrix );
	Voxelarium.camera2.matrixWorldNeedsUpdate = Voxelarium.camera.matrixWorldNeedsUpdate;
	spanPosition.textContent = "(" + camera.matrix.origin.x.toFixed(2) + "," + camera.matrix.origin.y.toFixed(2) + "," + camera.matrix.origin.z.toFixed(2)+  ")";
	const u = Voxelarium.geometryShader.uniforms;
	if( u  ){
		u.enableAberration.value = chkAberration.checked ? 1 : 0;
		u.enableLorentz.value = chkLorentz.checked ? 1 : 0;
		u.enableContract.value = chkContract.checked ? 1 : 0;
		if( chkTransparent.checked )
			Voxelarium.geometryShader.side = THREE.DoubleSide;
		else
			Voxelarium.geometryShader.side = THREE.FrontSide;
		const ang1 = Number(sldDir1.value)/360 * 2*Math.PI
		const ang2 = Number(chkLockD.checked?sldDir1.value:sldDir2.value)/360 * 2*Math.PI
		spanDir1.textContent = (ang1/(Math.PI)).toFixed(2) + "π";
		spanDir2.textContent = (ang2/(Math.PI)).toFixed(2) + "π";
		const c = Math.cos( ang1 );
		const s = Math.sin( ang1 );
			const c2 = Math.cos( ang2 );
			const s2 = Math.sin( ang2 );
			u.direction1. value.x = c;
			u.direction1. value.z = s;
			u.direction2. value.x = c2;
			u.direction2. value.z = s2;
		if( chkLock.checked ) {
			const speed = Number(sldSpeed1.value)/100-0.0001;
			u.speed1.value = speed;
			u.speed2.value = speed;
			sldSpeed2.value = sldSpeed1.value;
			
		}else {
			const speed = Number(sldSpeed1.value)/100-0.0001;
			const speed2 = Number(sldSpeed2.value)/100-0.0001;
			u.speed1.value = speed;
			u.speed2.value = speed2;
		}
		u.time.value = sldTime.value/10;
		spanTime.textContent =  (u.time.value.toFixed(1)) ;
		txtSpeed1.textContent = "|" + (u.speed1.value.toFixed(4)) + "c |" ;
		txtSpeed2.textContent = "|" + (u.speed2.value.toFixed(4)) + "c |";

		Voxelarium.geometryShader.uniformsNeedUpdate = true;
	}

	// Two viewports into one frame: the orthographic overview on the left, the
	// observer's perspective on the right. They do not overlap, so one clear
	// serves both and each draws straight into its own half. (This used to go
	// through the EffectComposer glow chain; that predates WebGPURenderer.)
	const w = window.innerWidth, h = window.innerHeight;
	renderer.setScissorTest( false );
	renderer.clear();
	[ Voxelarium.camera2, Voxelarium.camera ].forEach( ( cam, id ) => {
		const x = id ? w / 2 : 0;
		renderer.setViewport( x, 0, w / 2, h );
		renderer.setScissor( x, 0, w / 2, h );
		renderer.setScissorTest( true );
		renderer.render( scene, cam );
		renderer.render( scene2, cam );
		renderer.render( scene3, cam );
	} );
	renderer.setScissorTest( false );
}
//render();

var clock = new THREE.Timer();
var db_delta = 0;
var start = Date.now();
function animate() {
	clock.update(); var delta = clock.getDelta();
	var now = Date.now();
	//if( delta > 0.033 || (now - start) > 50 )
	//	console.log( "Tick is:", delta, now - start );
	delta = (now - start)/1000;
	start = now;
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

		Voxelarium.selector.update();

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
if( (Date.now() - start) > 50 ) {
	console.log( "Tick is:", delta, Date.now() - start );
}
	start = Date.now();
}



// The world this page builds for itself. No world service is involved -- the
// page has to run from a plain static server -- so the content is computed
// here from position, out of the page's own voxel set (src/dualViewVoxels.js):
// a checkered floor, a lattice of pillars, and one long wall. Long straight
// runs are what make length contraction and light delay easy to read.
//
//   ?world=block   the original demo: one sector, completely solid.
//   ?world=N       an N x N field of sectors (default 3).
function generateWorld( cluster ) {
	const types = Voxelarium.Voxels.types;
	const pick = ( i ) => types[ 1 + ( ( i % 8 ) + 8 ) % 8 ];
	const param = new URLSearchParams( location.search ).get( "world" );
	const S = cluster.sectorSizeX;

	if( param === "block" ) {
		const sector = cluster.createSector( 0, 0, 0 );
		sector.fillSector( pick( 1 ) );
		return [ sector ];
	}

	const N = Math.max( 1, Math.min( 8, Number( param ) || 3 ) );
	const span = N * S;
	const sectors = [];
	for( let sz = 0; sz < N; sz++ ) for( let sx = 0; sx < N; sx++ ) {
		const sector = cluster.createSector( sx, 0, sz );
		sectors.push( sector );
		for( let z = 0; z < S; z++ ) for( let x = 0; x < S; x++ ) {
			const gx = sx * S + x, gz = sz * S + z;
			// floor: 4x4 checker
			sector.setCube( x, 0, z, ( ( ( gx >> 2 ) + ( gz >> 2 ) ) & 1 ) ? pick( 7 ) : pick( 5 ) );
			// pillars on an 8-voxel lattice, heights from a cheap hash
			if( gx % 8 === 4 && gz % 8 === 4 ) {
				const height = 3 + ( ( gx * 7 + gz * 13 ) % 12 );
				const t = pick( ( gx >> 3 ) + ( gz >> 3 ) );
				for( let y = 1; y <= height && y < S; y++ ) sector.setCube( x, y, z, t );
			}
			// one long wall across the whole field, with a doorway every 16
			if( gz === 2 && gx > 0 && gx < span - 1 && ( gx % 16 ) > 2 ) {
				for( let y = 1; y <= 4; y++ ) sector.setCube( x, y, z, pick( 2 ) );
			}
		}
	}
	return sectors;
}

function initVoxelarium() {
	var basicMesher = Voxelarium.BasicMesher(  );
	var voxelUniverse = Voxelarium.World();
	var geometryShader;

	Voxelarium.geometryShader = geometryShader = Voxelarium.Settings.use_basic_material
			? new THREE.MeshBasicMaterial()
	    : Voxelarium.GeometryShader();

		Voxelarium.db.init( ()=>{
			// No id: an ephemeral cluster, so createSector never asks a db for
			// contents (see cluster.js) -- what generateWorld writes is final.
			var cluster = voxelUniverse.createCluster( basicMesher, 0.1 );
			// This page has no isosurface pass, so every type is a cube here.
			cluster.allCubes = true;
			cluster.THREE_solid = new THREE.Object3D();
			cluster.THREE_solid.frustumCulled = false;
			scene2.add( cluster.THREE_solid );
			clusters.push( cluster );
			cluster.pivot.add( Vector3Pool.new( cluster.voxelUnitSize * ( cluster.sectorSizeX/2 )
					, -1 * cluster.voxelUnitSize * ( cluster.sectorSizeY/2 )
					, cluster.voxelUnitSize * ( cluster.sectorSizeZ/2 ) ).delete() );

			Voxelarium.controls.orbit.center = cluster.pivot;
			Voxelarium.controls.game.clusters = clusters;
			Voxelarium.db.world.cluster = cluster;

			// Fill every sector before culling any, so faces against a
			// neighbour that is already populated get culled.
			const sectors = generateWorld( cluster );
			for( const sector of sectors ) {
				basicMesher.initCulling( sector );
				basicMesher.SectorUpdateFaceCulling( sector, true );
			}
			for( const sector of sectors ) {
				basicMesher.MakeSectorRenderingData( sector );
				cluster.THREE_solid.add( sector.THREE_solid = new THREE.Mesh( sector.solid_geometry.geometry, geometryShader ) );
				sector.THREE_solid.frustumCulled = false;
			}

			scene2.add( Voxelarium.selector.meshGlow );
			scene3.add( Voxelarium.selector.mesh );

			requestAnimationFrame( animate );
		}, 8);
}


var instanceRef;
var sceneSync;
var sim;

function initAltSpace( init ) {
	sim = altspace.utilities.Simulation( {auto:false });
	Voxelarium.renderer = renderer = sim.renderer;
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
