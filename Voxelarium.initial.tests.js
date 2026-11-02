"use strict";


import THREE from "./three.loader.js"
import {TimeGradient} from "./src/TimeGradient.js"
import {myPerspective} from './three.js/my_perspective.js'

// The four control objects. Voxelarium.js declares them as null and leaves the
// constructing to whichever page is the application -- Voxelarium-Editor.js
// does it for index2.html, and this page simply never did, so the first read of
// Voxelarium.controls.game below threw and the front page has been a black
// screen with a console error every tick.
import {controls as oControls } from "./three.js/orbit_controls.js"
import {controls as nControls } from "./three.js/NaturalCamera.js"
import {controls as gControls } from "./three.js/gameMouse.js"
import {controls as coreControls } from "./src/controls.js"
import {meshSector, meshSectorDual, BORDER} from "./src/meshers/sectorIsosurface.js"
import {antialiasTextCluster} from "./src/textField.js"
window.THREE = THREE;

import ( "./Voxelarium.js" ).then ( (V)=>{

	const Voxelarium = V.Voxelarium;
	const glow = V.glow;
	let supportsExtension = true;
	Voxelarium.onready( ()=>{
		var clusters = [];

		var voxelUniverse = Voxelarium.World();
		var geometryShader;
		var geometryShaderMono;

		var scene;
		var scene2;
		var scene3;
		var camera, renderer;

		var tests = [];
		if( typeof  CubeTest !== "undefined" ) {
			tests.push( CubeTest() ) ;
			tests[tests.length-1].init( scene );
		}


		var clock = new THREE.Clock()

		async function init() {
			// Camera and controls first: glow.makeComposers reads
			// Voxelarium.camera when it builds its passes, and
			// Voxelarium.controls.setDOM touches all four of these.
			camera = Voxelarium.camera =
				new THREE.PerspectiveCamera( 90, window.innerWidth / window.innerHeight, 0.001, 10000 );
			myPerspective( camera.projectionMatrix, 90,
				window.innerWidth / window.innerHeight, 0.01, 10000 );

			Voxelarium.controls.orbit   = new oControls( camera );
			Voxelarium.controls.natural = new nControls( camera );
			Voxelarium.controls.game    = new gControls( camera );
			Voxelarium.controls.core    = new coreControls( camera );
			Voxelarium.controls.game.clusters = clusters;

			window.addEventListener( "resize", ()=>{
				myPerspective( Voxelarium.camera.projectionMatrix, 90, window.innerWidth / window.innerHeight, 0.01, 10000 );
				renderer.setSize( window.innerWidth, window.innerHeight )
				// A shorter window shows less of the list, so the stop and the
				// pan limits have to be measured again.
				if( listStop.top !== null ) fitList( listStop.top, listStop.bottom );
			} );

			scene = new THREE.Scene();
			scene2 = new THREE.Scene();
			scene3 = new THREE.Scene();

			camera = Voxelarium.camera;

			camera.matrixAutoUpdate = false;
			camera.position.z = 0.8;
			camera.matrixWorldNeedsUpdate = true;

			geometryShader = new THREE.MeshBasicMaterial();
			geometryShaderMono = Voxelarium.GeometryShaderMono();


			// for phong hello world test....
			var light = new THREE.PointLight( 0xffFFFF, 1, 10000 );
			light.position.set( 0, 0, 1000 );
			scene.add( light );

			initVoxelarium();

			// WebGPU, not WebGL. three.loader.js imports "three/webgpu", whose
			// namespace has no WebGLRenderer at all, so `new
			// THREE.WebGLRenderer()` could only ever have thrown here -- and the
			// glow pipeline below is a TSL RenderPipeline, which needs a
			// WebGPURenderer regardless. Adapter and device are requested here
			// and handed in, as Voxelarium-Editor.js does: left to make its own,
			// three enumerates every GPUFeatureName and asks for all of them,
			// which costs seconds.
			const canvas = document.createElement( "canvas" );
			const adapter = await navigator.gpu?.requestAdapter( { powerPreference: 'high-performance' } );
			// Say so. A null adapter -- no WebGPU, or a host whose GPU instance
			// has gone away -- otherwise renders as a black page with nothing in
			// the console, which is indistinguishable from a scene bug.
			if( !adapter )
				throw new Error( navigator.gpu
					? "no WebGPU adapter (requestAdapter returned null)"
					: "this browser has no navigator.gpu" );
			const device = await adapter.requestDevice();
			renderer = new THREE.WebGPURenderer( { canvas, device, alpha : true } );
			await renderer.init();
			// 0.2 and not 1: each pass() clears with this colour and the passes
			// are summed, so an opaque clear saturates the output and the scene
			// disappears. See the long note in Voxelarium-Editor.js.
			renderer.setClearColor( 0x000000, 0.2 );
			renderer.setSize( window.innerWidth, window.innerHeight );
			supportsExtension = true;

			// edge_only lives on the CUBE mesher's geometry, and only sectors
			// the cube mesher built have a solid_geometry at all -- an
			// isosurface sector leaves it null, so ?smooth=1 and 2 threw here
			// on the first frame, inside the glow pre-pass. The iso material
			// has its own edge handling and wants nothing from this.
			const edgeOnly = ( value )=> ()=> {
				clusters.forEach( (cluster)=>{ cluster.SectorList.forEach( (sector)=>{
					const g = sector.solid_geometry?.geometry;
					if( g?.uniforms ) g.uniforms.edge_only = value;
				})})
			};
			glow.makeComposers( renderer, scene
				, edgeOnly( 0 )
				, scene2
				, edgeOnly( 1 )
			);

			document.body.appendChild( renderer.domElement );

			// A canvas is not focusable without a tabindex, so key events land
			// on <body> instead -- and controls.js drops anything whose target
			// is not the canvas. That is why TAB did not switch mouse mode here
			// and pointer lock was never requested. Voxelarium-Editor.js does
			// exactly this, which is why index2.html does not have the problem.
			renderer.domElement.setAttribute( "tabindex", 1 );
			renderer.domElement.addEventListener( "click",
				() => renderer.domElement.focus() );
			renderer.domElement.focus();

			Voxelarium.controls.setDOM( renderer.domElement );

			// Scrolling pans the page. On 'wheel' and not 'mousewheel': the
			// legacy event gameMouse listens for is not fired by current
			// browsers, and what it feeds -- cursorDistance -- is unused, so
			// there is nothing here to collide with.
			renderer.domElement.addEventListener( "wheel", ( e )=>{
				e.preventDefault();
				view.panBy( -e.deltaY * WHEEL_SCALE );
			}, { passive:false } );

		}


		let testWord;
		const CLOCK_MS = new URLSearchParams( location.search ).has( "clockms" ) ? 0 : 1000;
		let lastClock = 0;

		// Where the page is looking, and the glide between stops.
		//
		// This moves camera.matrix.origin, not camera.position. The camera here
		// is matrixAutoUpdate:false, so `position` is a value nothing reads back
		// -- matrix is the camera, and three.js/personalFill.js makes
		// matrix.origin a live view onto its translation. The renderer copies
		// matrix into matrixWorld whenever matrixWorldNeedsUpdate is set, which
		// is why that has to be raised on every change.
		//
		// The game mouse builds its ray from camera.matrix.origin too, so the
		// picking follows the pan with nothing to keep in step.
		const PAN_MARGIN = 0.03;      // breathing room at the edge of the view
		const PAN_RATE = 6;           // approach, per second
		const WHEEL_SCALE = 0.0008;   // world units per unit of wheel delta

		const view = {
			y : 0,
			target : 0,
			min : 0,                   // most negative pan allowed
			max : 0,                   // never above the title
			set( y ) {
				this.y = y;
				camera.matrix.origin.y = y;
				camera.matrixWorldNeedsUpdate = true;
			},
			clamp( y ) { return Math.min( this.max, Math.max( this.min, y ) ); },
			panTo( y ) { this.target = this.clamp( y ); },
			panBy( d ) { this.target = this.clamp( this.target + d ); },
			// Exponential approach: quick off the mark, settling rather than
			// stopping dead. Frame-rate independent because the per-second rate
			// is exponentiated by the elapsed time, not multiplied by it -- the
			// naive `d * rate * dt` overshoots and rings on a long frame.
			update( dt ) {
				const want = this.clamp( this.target );
				const d = want - this.y;
				if( Math.abs( d ) < 1e-5 ) { if( this.y !== want ) this.set( want ); return; }
				this.set( this.y + d * ( 1 - Math.exp( -PAN_RATE * dt ) ) );
			},
		};

		// Half the visible height at the plane the text sits on (z=0, camera at
		// 0.8). Read from the projection actually loaded rather than assumed --
		// two conventions write this matrix on this page, see the note in
		// gameMouse.setMouseRay -- and guarded because a zero-sized window makes
		// the aspect, and then the matrix, NaN.
		function halfViewHeight() {
			const f = camera.projectionMatrix.elements[ 5 ];
			return 0.8 / ( f ? f : 1 );
		}

		// Set once the world list exists; `pending` covers a name entered before
		// the list has arrived from the server. top/bottom are kept so the fit
		// can be redone when the window changes shape -- how much of the list
		// fits is a function of the view height, and a stop measured for the old
		// one would either clip the list or let the pan run past its end.
		const listStop = { y : null, pending : false, top : null, bottom : null };

		// Where to stop so the list is readable, and how far panning may go.
		function fitList( top, bottom ) {
			listStop.top = top; listStop.bottom = bottom;
			const halfH = halfViewHeight();
			const height = top - bottom;
			// A list shorter than the view wants centring; a longer one wants its
			// top under the top edge, and then you scroll.
			const stop = height <= 2 * halfH
				? ( top + bottom ) / 2
				: top + PAN_MARGIN - halfH;
			// The furthest down panning may go: far enough to bring the last row
			// to the bottom edge, and never less far than the stop itself.
			view.min = Math.min( 0, stop, bottom - PAN_MARGIN + halfH );
			listStop.y = stop;
			if( listStop.pending ) { listStop.pending = false; view.panTo( stop ); }
		}

		function showList() {
			if( listStop.y === null ) listStop.pending = true;
			else view.panTo( listStop.y );
		}

		function animate() {
			var delta = clock.getDelta();
			const nowMs = performance.now();

			Voxelarium.controls.update(delta);
			TimeGradient.update(delta);
			view.update(delta);

			// Once a second, not once a frame.
			//
			// Per-frame was a deliberate stress test of millisecond text
			// re-meshing, and it is the best candidate for where this page's
			// memory goes: it re-set a ~60 character line 60 times a second.
			// setText no longer rebuilds its meshes (see world.js), so the test
			// is far cheaper than it was, but a wall clock still has nothing to
			// say 60 times a second. ?clockms=1 puts it back per frame for when
			// you want to measure that path again.
			if( testWord && ( nowMs - lastClock ) >= CLOCK_MS ) {
				lastClock = nowMs;
				testWord.setText( ''+new Date() + Date.now() );
			}
			tests.forEach( (test)=>{ test.animate(); } )

			requestAnimationFrame( animate );

			renderer.clear();
			glow.render();

		}

		const titleFaceGradient = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 1, [0.4,0.8,1.0] )
		.addStage( 1, [0,0,0] );

		const titleEdgeGradient = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 1, [0,0,0] )
		.addStage( 1.2, [0.4,0.8,1.0] )
		;

		const blackGradient = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 1, [0,0,0] );
		const whiteGradient = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 1, [1,1,1] );

		const tealGradient = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 1, [0.2,0.8,0.8] );
		const blueGlow = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 0.25, [0,0.6,0.8] )
		.addStage( 0.5, [0,0.2,0.4] )
		;

		const greenGlow = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 0.5, [0,0.8,0] )
		.addStage( 0.5, [0,0.4,0] )
		;

		const rainGlow = new TimeGradient( TimeGradient.arrayScalar )
		.addStage( 1, [1,0,0] )
		.addStage( 1, [0.5,0.3,0] )
		.addStage( 1, [0.8,0.8,0] )
		.addStage( 1, [0.0,0.8,0] )
		.addStage( 1, [0,1,0.5] )
		.addStage( 1, [0.8,0,1] )
		.addStage( 1, [1,0,0] )
		;

		function initVoxelarium() {

			Voxelarium.db.init( ()=>{

				geometryShader.map = Voxelarium.TextureAtlas.texture;
				geometryShader.needsUpdate = true;

				var basicMesher = Voxelarium.BasicMesher(  );
				let line = 0.5;

				// Which mesher draws the letters. ?smooth=0 is the cube mesher
				// (the default, and what this page has always used), 1 is
				// marching tetrahedra, 2 is dual marching tetrahedra.
				//
				// The letters are a fair test bed: one voxel deep, lots of
				// corners, and a shape you already know the right answer for.
				//
				// The two isosurface options are not two ways of drawing the
				// same points. MT2 puts a vertex on every crossed EDGE, so its
				// surface passes through the cell faces; the dual puts one per
				// CELL and joins them, so its surface runs between voxel
				// centres and comes out inset by half a voxel. That difference
				// is the thing to look at.
				const SMOOTH = Number( new URLSearchParams( location.search ).get( "smooth" ) ) || 0;
				// Letters are built from types, so their field is +-1 and every
				// crossing lands on a cell face -- marching tetrahedra would
				// then draw very nearly what the cube mesher draws. ?blur=N
				// rounds the field first so there is something to compare; 0
				// shows the unfiltered result.
				// Default 0. Blur rounds a binary field, but a font stroke is ONE
				// voxel wide and a single pass already takes a lot of it away --
				// two passes left broken, half-missing glyphs. It is worth having
				// on something thicker than letters, so it stays a knob.
				const BLUR = Number( new URLSearchParams( location.search ).get( "blur" ) ) || 0;

				// How far the glyph distance field looks for an edge, in pixels.
				// 3 covers the whole of an 8x8 character's neighbourhood; 0 is
				// off, which gives back the binary field and its blobs.
				const aaArg = new URLSearchParams( location.search ).get( "aa" );
				const AA = aaArg === null ? 3 : Number( aaArg );

				// How much to dilate the glyph, in pixels. A font stroke is one
				// pixel wide, and marching tetrahedra pinches a one-pixel feature
				// apart where it runs across the cell parity -- which is why the
				// X breaks on one arm and not the other.
				//
				// Measured on the X in the title: at 0 the arms are four
				// separate diamonds; at 0.25 and 0.35 they are still beads
				// touching at their corners; at 0.5 both diagonals are solid
				// strokes -- but by then the counters have closed, and an O with
				// its middle merged shut is worse than a beaded X.
				//
				// There is no value that fixes both, because the dilation that
				// joins a one-pixel stroke is the same dilation that fills a
				// one-pixel hole. 0.25 is the better of the two bad ends.
				const fatArg = new URLSearchParams( location.search ).get( "fat" );
				const FAT = fatArg === null ? 0.25 : Number( fatArg );
				console.log( "[front] mesher:", [ "cube", "marching tetrahedra",
					"dual marching tetrahedra" ][ SMOOTH ],
					SMOOTH ? ( "blur " + BLUR ) : "" );

				// NOT sectorIsosurface's isoMaterial. That one colours by voxel
				// TYPE -- type colours, the texture array, triplanar sampling --
				// which is right for the world and wrong for this page, whose
				// whole look is one face colour and one edge colour animated by a
				// gradient. It is also lit, so it needed lights this page never
				// had and drew black on black until they were added.
				//
				// Voxelarium.IsoShaderMono is the mono material for an
				// isosurface: the same two uniforms, with the cell grid derived
				// from position rather than read from in_Modulous. So smooth
				// letters shade like the cube letters and keep their gradients.
				const isoMatFor = ( size )=> Voxelarium.IsoShaderMono( size );

				// Build the meshes for one text cluster, whichever mesher is
				// selected. Every static text cluster on the page goes through
				// here so the switch applies to all of them at once.
				function dressCluster( cluster, faceGradient, edgeGradient ) {
					// The font is an 8x8 bitmap, so its diagonals are stairs and a
					// binary field meshes each step as its own blob. Give the
					// glyph a distance field first; ?aa=0 turns it off, which is
					// worth one look to see what the field was doing.
					if( SMOOTH && AA ) antialiasTextCluster( cluster, AA, FAT );
					cluster.SectorList.forEach( ( sector )=>{
						if( SMOOTH ) {
							// `outside` border: a text cluster is a finite body
							// with nothing beyond it, and it has no neighbours to
							// read -- so capping itself is the truth here, not a
							// placeholder.
							const mesh = SMOOTH === 2 ? meshSectorDual : meshSector;
							const geo = mesh( sector,
							{ border: BORDER.outside, blur: BLUR } );
							if( !geo ) return;
							const mat = isoMatFor( cluster.voxelUnitSize );
							cluster.THREE_solid.add( sector.THREE_solid =
								new THREE.Mesh( geo, mat ) );
							// Same pair of gradients, written the same way the
							// mono buffer writes them for the cube path -- and
							// read off the SECTOR each frame, because that is
							// where the hover handlers swap them.
							sector.faceGradient = faceGradient;
							sector.edgeGradient = edgeGradient;
							sector.THREE_solid.onBeforeRender = ()=>{
								const f = sector.faceGradient, e = sector.edgeGradient;
								if( f ) mat.uniforms.in_FaceColor.value = f.getValue();
								if( e ) mat.uniforms.in_Color.value = e.getValue();
							};
							return;
						}
						basicMesher.MakeSectorRenderingData( sector );
						cluster.THREE_solid.add( sector.THREE_solid =
							new THREE.Mesh( sector.solid_geometry.geometry, geometryShaderMono ) );
						sector.THREE_solid.onBeforeRender =
							sector.solid_geometry.updateUniforms.bind( sector.THREE_solid, sector );
						sector.faceGradient = faceGradient;
						sector.edgeGradient = edgeGradient;
						sector.solid_geometry.geometry.uniforms.edge_only = 0;
					} );
				}


				var words1 = voxelUniverse.createTextCluster( "Voxelarium", Voxelarium.Voxels.BlackRockType, basicMesher, Voxelarium.Fonts.TI99, 1.0/80.0 );
				clusters.push( words1 );
				var offset = 0;


				scene2.add(words1.THREE_solid );
					words1.THREE_solid.position.add( new THREE.Vector3(-1, line, 0 ));
				dressCluster( words1, titleFaceGradient, titleEdgeGradient );
				line -= 4/25.0;

				var words1 = voxelUniverse.createTextCluster( "Blackvoxel", Voxelarium.Voxels.BlackRockType, basicMesher, Voxelarium.Fonts.TI99, 1.0/80.0 );
				clusters.push( words1 );
				scene2.add(words1.THREE_solid );
					words1.THREE_solid.position.add( new THREE.Vector3(-1, line, 0 ));
				dressCluster( words1, blackGradient, blueGlow );
				line -= 4/25.0;

				const menuItem_PlayGame = voxelUniverse.createTextCluster( "Play Game", Voxelarium.Voxels.BlackRockType, basicMesher, Voxelarium.Fonts.TI99, 1.0/80.0 );
				clusters.push( menuItem_PlayGame );
					menuItem_PlayGame.on( "mouseover", (cluster)=>{
					for( let sector of cluster.SectorList ) {
						sector.faceGradient = whiteGradient
						sector.edgeGradient = rainGlow;
							}
					
				} );
					menuItem_PlayGame.on( "blur", (cluster)=>{
					for( let sector of cluster.SectorList ) {
						sector.faceGradient = rainGlow
						sector.edgeGradient = whiteGradient;
					}
					
				} );
				scene2.add(menuItem_PlayGame.THREE_solid );
				menuItem_PlayGame.THREE_solid.position.add( new THREE.Vector3(-1, line, 0 ));
				dressCluster( menuItem_PlayGame, rainGlow, whiteGradient );
				line -= 4/25.0;

				var detailsize = (1.0/80.0)*0.25;

				menuItem_PlayGame.THREE_solid.visible = false;
				Voxelarium.controls.core.lockTextEntry( (text,cursorPos)=>{
					if( text === null ) {
						cursor.THREE_solid.visible = false;
						menuItem_PlayGame.THREE_solid.visible = true;
						menuItem_EnterName.THREE_solid.visible = false;
						// The name is settled, so the next thing to do is pick a
						// world. Pan down to the list rather than leaving it
						// below the fold -- with more than a handful of worlds
						// most of it is off the bottom of the screen, and
						// nothing on the title view says it is there.
						showList();
					}else {
						playerName.setText( text )
						cursor.THREE_solid.position.x = -1 + (1/80)*8*cursorPos;
					}
					//cursor.THREE_solid.matrix.origin.x = -1 + (1/80)*8*cursorPos;
				}  )

				var menuItem_EnterName = voxelUniverse.createTextCluster( "Enter Player Name:", Voxelarium.Voxels.BlackRockType, basicMesher, Voxelarium.Fonts.TI99, 1.0/80.0 );
				clusters.push( menuItem_EnterName );
				menuItem_EnterName.on( "mouseover", (cluster)=>{
					for( let sector of cluster.SectorList ) {
						sector.faceGradient = whiteGradient
						sector.edgeGradient = rainGlow;
							}
					
				} );
					menuItem_EnterName.on( "blur", (cluster)=>{
					for( let sector of cluster.SectorList ) {
						sector.faceGradient = rainGlow
						sector.edgeGradient = whiteGradient;
					}
					
				} );
				scene2.add(menuItem_EnterName.THREE_solid );
					menuItem_EnterName.THREE_solid.position.add( new THREE.Vector3(-1, line, 0 ));
				dressCluster( menuItem_EnterName, rainGlow, whiteGradient );
				line -= 4/25.0;

				const playerName = renderVoxelWords( Voxelarium.db.player.name, -1, line +offset, 1/80 );

				const cursor = voxelUniverse.createTextCursor( { font:Voxelarium.Fonts.TI99
					, mesher: basicMesher
					, voxelType :Voxelarium.Voxels.BlackRockType
					, voxelUnitSize : 1.0/80.0
					})
				cursor.SectorList.forEach( (sector)=>{
				basicMesher.MakeSectorRenderingData( sector );
				cursor.THREE_solid.add( sector.THREE_solid = new THREE.Mesh( sector.solid_geometry.geometry, geometryShaderMono ) )
				sector.THREE_solid.onBeforeRender = sector.solid_geometry.updateUniforms.bind( sector.THREE_solid, {
				faceGradient : blackGradient,
				edgeGradient : blueGlow
				} );

			//sector.THREE_solid.position.add( new THREE.Vector3( (1/80)*8*10, offset, 0 ));
			})
			cursor.THREE_solid.position.add( new THREE.Vector3(-1 + (1/80)*8*10, line - 1/80, + 2/80 ));
			scene2.add(cursor.THREE_solid );

				line -= 4/25.0;
				
				testWord = renderVoxelWords( "Inventory", -1, line +offset, detailsize );
				line -= 4/25.0;

				// --- world chooser ------------------------------------------
				//
				// Was three static clusters reading "Server Name Goes here /
				// Players 0/3 / Ping 333", laying out a list that had nothing
				// behind it. The list is real now: the worldgen service has
				// always had list(), server/worldgen.mjs relays it, and the
				// pawn now answers `worlds` with a live player count per world.
				//
				// Worth being exact about what this chooses. These are the
				// WORLDS on the server this page is already connected to, not
				// other servers -- a server browser needs a registry to ask,
				// and there is none. Ping is left off for the same reason: one
				// connection, one latency, nothing to compare it against.

				// One clickable line of voxel text. The menu items above do
				// this inline, three times; the list needs it per world.
				function menuRow( text, y, size, idle, hot, onClick ) {
					const row = voxelUniverse.createTextCluster( text,
						Voxelarium.Voxels.BlackRockType, basicMesher,
						Voxelarium.Fonts.TI99, size );
					// Pushed into `clusters` because that is the array the game
					// mouse ray-casts against. A row that is not in it is drawn
					// but cannot be pointed at.
					clusters.push( row );
					row.on( "mouseover", ( cluster )=>{
						for( const sector of cluster.SectorList ) {
							sector.faceGradient = blackGradient;
							sector.edgeGradient = hot;
						}
					} );
					row.on( "blur", ( cluster )=>{
						for( const sector of cluster.SectorList ) {
							sector.faceGradient = blackGradient;
							sector.edgeGradient = idle;
						}
					} );
					if( onClick ) row.on( "click", onClick );
					scene2.add( row.THREE_solid );
					row.THREE_solid.position.add( new THREE.Vector3( -1, y, 0 ) );
					dressCluster( row, blackGradient, idle );
					return row;
				}

				// Enter a world and go play it. The pawn remembers which world
				// it was last in, so the editor page joining with no id lands
				// in this one -- no id has to be carried across the navigation.
				function enterWorld( p ) {
					p.then( ( world )=>{
						console.log( "entering world", world?.id );
						// Carry ?user= across. It decides WHICH player this is,
						// so dropping it here would land a named guest in the
						// editor as the default identity -- a different pawn, in
						// a different world, with the world just chosen lost.
						const who = new URLSearchParams( location.search ).get( "user" );
						location.href = "index2.html" + ( who ? "?user=" + encodeURIComponent( who ) : "" );
					} ).catch( ( err )=>{
						console.log( "could not enter that world:", err?.message || err );
					} );
				}

				const listTop = line;
				Voxelarium.db.world.listWorlds().then( ( worlds )=>{
					let y = listTop;
					for( const w of worlds ) {
						const label = ( w.name || w.type ) + "  "
							+ w.players + ( w.players === 1 ? " player" : " players" )
							+ ( w.current ? "  (here)" : "" );
						menuRow( label, y, detailsize, greenGlow, whiteGradient,
							()=> enterWorld( Voxelarium.db.world.loadWorld( w.id ) ) );
						y -= 10 * detailsize;
					}
					menuRow( worlds.length ? "+ Create New World" : "+ Create New World (none yet)",
						y, detailsize, blueGlow, whiteGradient,
						()=> enterWorld( Voxelarium.db.world.createWorld() ) );
					// How far the pan may travel, and where it stops. Measured
					// from the rows actually laid out -- the list length is the
					// server's to decide, and with two dozen worlds most of it
					// is below the bottom of the screen.
					//
					// The create row sits at `y` and nothing steps past it, so
					// that is the bottom edge; the top edge is the first row's y
					// plus one glyph height.
					fitList( listTop + 8 * detailsize, y );
				} );
				line = listTop - 10 * detailsize * 6;

				function renderVoxelWords( string, xofs, offset, size ) {

					var phrase = voxelUniverse.createDynamicTextCluster( string, {
							type:Voxelarium.Voxels.BlackRockType, 
							mesher:basicMesher, 
							shader:geometryShaderMono,
							font:Voxelarium.Fonts.TI99, 
							size:size,
							faceGradient : blackGradient,
							edgeGradient : greenGlow
					} );
					
					scene2.add( phrase.object )
					const info = phrase.object.userData;

					phrase.object.position.add( new THREE.Vector3(xofs, offset, 0) );
					return phrase;
				}
			}, 10)
		}

		// init() awaits the GPU adapter and device now, so the frame loop can
		// only start once it has resolved.
		init().then( animate, (err)=>{
			console.log( "front page did not start:", err );
		} );

	})
}).catch( (err)=>{
	console.log( "Error fetching Voxelarium.js(or sub-component?)", err );
})