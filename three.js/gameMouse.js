import THREE from "../three.loader.js"
import { isCubeType } from "../src/meshLayers.js"

// Analog editing: how far the SURFACE moves per second while the button is
// held, in voxels. Not a density per second -- see applyStep. A rate rather
// than a per-click step, because digging is a continuous thing: you hold the
// button and material goes away, and how much went away is how long you held
// it.
//
// Rigid types ignore all of this: a machine is placed or it is not, there is no
// three-quarters of a conveyor, so they act once on the press.
const SURFACE_RATE = 1.0;

// Edits are applied at most this often, not once per frame. A frame is ~16ms
// and each application re-meshes the sector, which is far more work than the
// result can show.
const APPLY_MS = 40;

// Cap on a single application, in voxels of surface movement, so a long frame
// gap (a tab coming back to the foreground, a GC pause) advances at most this
// far in one go rather than swallowing a whole voxel from one stutter.
const MAX_ADVANCE = 0.34;

// How often edited sectors are persisted. Deliberately not per application and
// not per stroke: the same cadence the presence update runs at (Db.animate,
// about twice a second), which is already the rate this client tells the server
// anything about where the player is and what it wants streamed.
//
// Per stroke was wrong in both directions. A stroke that is never released --
// the tab hidden mid-dig, requestAnimationFrame paused, the window closed --
// left the whole hole unsaved, and a stroke that wandered across a sector
// boundary saved nothing until it ended. Saving is a sector payload on the
// wire, so it does not want to be instant; it wants a bound, which is this.
const FLUSH_MS = 500;


export const casting = {
		reset: function() { this.cubes = 0; },
		material : new THREE.LineBasicMaterial({color:'blue',linewidth:3}),
		geometry : new THREE.BufferGeometry,
		mesh : null,
		addRef : null,
		cubes : 0,
      splitView : false,
};
casting.geometry.dynamic = true;
casting.mesh = new THREE.LineSegments( casting.geometry, casting.material );
casting.mesh.frustumCulled = false;
var vertices = new Float32Array( 500 * 3 ); // 3 vertices per point
casting.geometry.setAttribute( 'position', new THREE.BufferAttribute( vertices, 3 ) )

casting.addRef = function updateCastMesh( currentRef) {
	{
		var unit = currentRef.cluster.voxelUnitSize;
		var x = currentRef.wx * unit
		var y = currentRef.wy * unit
		var z = currentRef.wz * unit
	}
	var P = [new THREE.Vector3( x, y, z )
		, new THREE.Vector3( x + unit, y, z )
		, new THREE.Vector3( x, y + unit, z )
		, new THREE.Vector3( x + unit, y + unit, z )
		, new THREE.Vector3( x, y, z + unit )
		, new THREE.Vector3( x + unit, y, z + unit )
		, new THREE.Vector3( x, y + unit, z + unit )
		, new THREE.Vector3( x + unit, y + unit, z + unit )
		]
		var geometry = casting.geometry;
		//    console.log( "add", x, y, z )
		var v = casting.cubes * 24*3;
		for( let edge of edges ) {
			vertices[v++] = P[edge].x; vertices[v++] = P[edge].y; vertices[v++] = P[edge].z;
		}
		this.cubes++;
		geometry.attributes.position.needsUpdate = true
		geometry.verticesNeedUpdate = true;
}



function controls( object, domElement ) {
		this.object = object;
	this.domElement = domElement ;
		this.casting = casting;
	this.camera = null;
	var scope = this;
	this.mode = 0;
	this.voxelSelector = null;
	this.clusters = null;
	this.mouseRay = { n : new THREE.Vector3(), o: new THREE.Vector3() }
	this.mouseClock = new THREE.Timer();
	this.mouseEvents = [];
	this.currentAddType = null;//Voxelarium.Voxels.types[2];
	this.setDOM = (dom)=>{
		scope.domElement = dom;
		// Move the listeners with it; otherwise they stay on the old element,
		// which is the failure the add/remove-on-enable scheme could not see.
		bindTo( dom );
	}
	var mouseButtonCount = 0;
	var mouseScrollX = 0;
	var mouseScrollY = 0;
	var cursorDistance = 650;

	this.setCurrentType = function( type ) {
		this.currentAddType = type;
	}
	
	this.setMouseRay = function( camera, e ) {
			//#define BEGIN_SCALE 1
			var rect = scope.domElement.getBoundingClientRect();
			const w = (rect.right-rect.left);//window.innerWidth;
			const h = rect.bottom-rect.top;//window.innerHeight;
			var x = casting.splitView?((((e.clientX-w/2)-rect.left)-(w/4.0))/w) * 3:((((e.clientX)-rect.left)-(w/2.0))/w) * 2;
			var y = (((e.clientY-rect.top)-(h/2.0))/h) * 2;
			//console.log( `mouse at ${x}, ${y}` )

			// Invert the projection that is ACTUALLY loaded, rather than
			// assuming one.
			//
			// There are two conventions in this tree. three's own
			// PerspectiveCamera writes [ f/aspect, f ] -- the 90 is vertical --
			// while my_perspective.js writes [ cot(fov/2), aspect/cot ], where
			// the 90 is horizontal and the vertical is scaled by aspect. The
			// `x * camera.aspect` below is the inverse of the FIRST, and
			// measuring the running front page says that is the one in effect:
			// projectionMatrix[0] reads 0.75 = 1/aspect, not the 1.0
			// myPerspective wrote, so something recomputes it afterwards and
			// myPerspective's values never survive.
			//
			// So the ray agrees with the screen today, by coincidence of who
			// writes last. Read the matrix instead and it agrees under either.
			const pm = camera.projectionMatrix.elements;
			const sx = pm[0] ? 1 / pm[0] : camera.aspect;
			const sy = pm[5] ? 1 / pm[5] : 1;

			var mouse_ray_slope = new THREE.Vector3( camera.matrix.elements[0], camera.matrix.elements[1], camera.matrix.elements[2] ).multiplyScalar( x*sx );
			mouse_ray_slope.addScaledVector( camera.matrix.up, -(y) * sy );

			// 0.47 is some magic number for 90 degree FOV
			//mouse_ray_slope.addScaledVector( camera.matrix.forward, -0.47 );
			// 75 degree view and like 3/4 aspect
			//mouse_ray_slope.addScaledVector( camera.matrix.forward, -0.605 );//-Math.sqrt(1 - mouse_ray_slope.length()) );

			// just need to point it backwards...
			// using 'myPerspective' the calculation doesn't need magic values.
			mouse_ray_slope.addScaledVector( camera.matrix.backward, -1.0);

			mouse_ray_slope.normalize();

			scope.mouseRay.n.copy( mouse_ray_slope );
			scope.mouseRay.o.copy( camera.matrix.origin );
	}
	scope.priorMouseOver = null;

	// Which buttons are down, when each last applied, and which sectors have
	// been edited but not yet written back. The dirty set outlives the stroke --
	// see FLUSH_MS.
	scope.held = {};
	scope.pendingDown = [];
	scope.lastApply = {};
	scope.dirtySectors = new Set();
	scope.lastFlush = 0;

	// What this button is pointing at, and how it would be edited.
	//
	// Placing uses the empty cell in front of the surface and the type held in
	// the inventory. Removing uses the solid cell itself and the type that is
	// THERE -- mining rock must not depend on what you happen to be holding.
	// `other` is the cell on the far side of the surface from the named one. The
	// pair is always {currentVoxel, currentAddVoxel} -- the ray's solid hit and
	// the empty cell in front of it -- and only which of the two the stroke is
	// NAMED for changes with the button. See applyStep for why both matter.
	function strokeTarget( button ) {
		if( button === 0 ) {
			const type = scope.currentAddType;
			const ref = Voxelarium.selector.currentAddVoxel;
			if( !type || !ref || !ref.sector ) return null;
			return { ref, other : Voxelarium.selector.currentVoxel,
				type, rigid : isCubeType( type ), sign : 1 };
		}
		if( button === 2 ) {
			const ref = Voxelarium.selector.currentVoxel;
			if( !ref || !ref.sector ) return null;
			const have = ref.sector.data.data[ ref.sector.getOffset( ref.x, ref.y, ref.z ) ];
			return { ref, other : Voxelarium.selector.currentAddVoxel,
				type : have, rigid : !have || isCubeType( have ), sign : -1 };
		}
		return null;
	}

	// `ref` is the voxel that changed. Passing it keeps the rebuild to the
	// sectors that voxel can actually reach -- nothing at all for an edit in
	// the middle of a sector -- instead of the whole 26-neighbourhood. See
	// neighbourhood() in src/Voxelarium.db.js.
	function touched( sector, ref ) {
		scope.dirtySectors.add( sector );
		Voxelarium.remeshSector( sector, ref );
	}

	// A whole cube, on the press. Rigid types only.
	function wholeBlock( t ) {
		if( t.sign > 0 ) t.ref.sector.setCube( t.ref.x, t.ref.y, t.ref.z, t.type );
		else             t.ref.sector.setCube( t.ref.x, t.ref.y, t.ref.z, Voxelarium.Voxels.Void );
		touched( t.ref.sector, t.ref );
	}

	// The density addMass would start from. A stored 0 means "never written,
	// derive from the type" -- the same convention the mesher and the save path
	// use -- so it has to be resolved before it can be used as a sample.
	function density( ref ) {
		const s = ref?.sector;
		if( !s ) return null;
		const off = s.getOffset( ref.x, ref.y, ref.z );
		const m = s.data.mass[ off ];
		if( m ) return m;
		const have = s.data.data[ off ];
		return ( have && have !== Voxelarium.Voxels.types[ 0 ] ) ? 1 : -1;
	}

	// One cell's density, moved by `delta`. Returns whether anything changed, so
	// a clamped cell does not pay for a remesh.
	function editCell( ref, delta, type ) {
		const s = ref?.sector;
		if( !s ) return false;
		const off = s.getOffset( ref.x, ref.y, ref.z );
		const have = s.data.data[ off ];
		// A rigid block is all-or-nothing; its density is not a dial. It is the
		// companion cell that needs this guard -- the named one is checked by
		// strokeTarget -- or digging smooth terrain next to a machine would
		// quietly shave the machine.
		if( have && isCubeType( have ) ) return false;
		const before = s.data.mass[ off ];
		const after = s.addMass( ref.x, ref.y, ref.z, delta, type );
		if( after === before ) return false;
		touched( s, ref );
		return true;
	}

	// Move the surface by `cells` voxels. What a brush moves is the ZERO, not a
	// density, and not a ratio -- generated terrain already has both sides of
	// its surface in ratio, which is what makes it smooth in the first place.
	//
	// The crossing between two samples sits at a/(a-b) of the way from the solid
	// one, so with the pair at positions 0 and 1 and both moved by s, it travels
	// s/(a-b): the displacement per unit of density is set by (a-b), the local
	// gradient, and that is whatever the generator left here. A near-tangent
	// surface has a shallow gradient and almost no density to remove before its
	// zero has crossed a whole cell; a hard +1/-1 face has a gradient of 2 and
	// takes twice as much as the gradient-1 case. So a fixed density step moves
	// the surface at a speed that depends on the terrain it is pointed at.
	// Scaling the step by the measured gradient is what makes the rate mean
	// voxels per second anywhere.
	//
	// Both cells, and not one, because the other half of this is a stall: edit a
	// single cell and the pair goes out of ratio -- dig a voxel just past zero
	// and it sits at -0.001 while the cell behind it still reads +1, so the
	// crossing is pinned at the emptied voxel's centre and stays there for the
	// whole next voxel's worth of digging, then jumps a full cell when that one
	// crosses zero too. Moving both keeps (a-b) constant across the step, so the
	// advance stays what was asked for, and each cell clamps as it arrives at
	// its bound so the pair hands off to the next pair with nothing left over.
	function applyStep( t, cells ) {
		const a = density( t.ref ), b = density( t.other );
		// A sign-changing pair cannot really have a zero gradient. If it reads
		// that way -- an unwritten cell, a rigid neighbour skipped below -- fall
		// back to the gradient of a hard face, which is the largest it can be,
		// so the step is bounded rather than divided by nearly nothing.
		const grad = Math.abs( ( a ?? 1 ) - ( b ?? -1 ) );
		const g = grad > 1e-4 ? grad : 2;
		// Never carry the named cell PAST its own zero in one application. Doing
		// so spends the rest of the step at this pair's gradient while the
		// surface has already moved on to the next pair, which has a different
		// one -- measured at 3.6x the requested advance on the application where
		// the handoff happens. Stopping at the zero costs at most one
		// application's worth of movement, once per cell, and the next one gets
		// the new pair from the ray cast with its real gradient.
		const s = Math.min( cells * g, Math.abs( a ?? 1 ) );
		editCell( t.ref, t.sign * s, t.type );
		editCell( t.other, t.sign * s, t.type );
	}

	// Continuous surface movement for as long as the button is held.
	function applyHeld( nowMs ) {
		for( const button of [ 0, 2 ] ) {
			if( !scope.held[ button ] ) continue;
			const t = strokeTarget( button );
			if( !t || t.rigid ) continue;          // rigid already acted on the press
			const since = nowMs - ( scope.lastApply[ button ] || 0 );
			if( since < APPLY_MS ) continue;
			scope.lastApply[ button ] = nowMs;
			let cells = SURFACE_RATE * ( since / 1000 );
			if( cells > MAX_ADVANCE ) cells = MAX_ADVANCE;
			applyStep( t, cells );
		}
	}

	// Write back every sector that has been edited since the last flush.
	//
	// Storing sends the sector's whole voxel and density payload, and an
	// application happens 25 times a second, so this cannot run per edit: one
	// hole would put the sector on the wire 25 times. The edits are already
	// visible locally -- what a flush adds is persistence, and it is a set, so
	// a sector edited 40 times between flushes is still one message.
	function flushSectors( nowMs ) {
		scope.lastFlush = nowMs;
		if( !scope.dirtySectors.size ) return;
		for( const sector of scope.dirtySectors )
			Voxelarium.db.world.storeSector( sector );
		scope.dirtySectors.clear();
	}

	this.update = function() {
		if( !scope.clusters )
			return;
		const nowMs = performance.now();
		this.mouseClock.update( nowMs );

		// Drain the WHOLE queue, every frame, and do it here rather than inside
		// the raycast hit test below.
		//
		// It used to take one event per frame and only when the ray hit
		// something. Release the button while pointing at the sky and the
		// mouse-up stayed in the queue -- so as far as this code was concerned
		// the button was still down, and with a held-to-dig tool the next thing
		// you looked at would start eroding on its own.
		while( scope.mouseEvents && scope.mouseEvents.length ) {
			const ev = scope.mouseEvents.shift();
			if( ev.down ) {
				scope.held[ ev.button ] = true;
				// Act on the press without waiting out the interval, so a quick
				// click still does something.
				scope.lastApply[ ev.button ] = nowMs - APPLY_MS;
				scope.pendingDown.push( ev.button );
			} else {
				scope.held[ ev.button ] = false;
			}
		}
	if( Voxelarium.inventory && !Voxelarium.inventory.enabled ){

				switch( scope.mode )
				{
				case 0: // game mouse
					{
					// Bounding volume first, near to far, and only then the voxel
					// walk. Two separate failures came out of casting straight at
					// every cluster from the camera, and this fixes both.
					//
					// REACH. rayCast keeps three independent walkers, one per
					// axis, each stepping to the next voxel PLANE of its own axis,
					// and the loop stops after 150 iterations. A walker's stride
					// ALONG THE RAY is therefore voxelUnitSize/|n.axis|, and how
					// far it gets is 150 times that -- a number that depends on the
					// ray's DIRECTION, which is to say on where the pixel sits on
					// the screen and what shape the window is.
					//
					// Measured on the front page at 1024x768, on the first world
					// row (voxelUnitSize 1/320, drawn 0.8 away): the z walker --
					// the one that would strike the front face of a glyph, which is
					// the face being pointed at -- reaches 0.70 to 0.79 across the
					// row. It never arrives, at any point on the row, at this
					// aspect. Change the aspect and it does. That is the whole of
					// "at certain aspect ratios and distances it cannot be
					// selected", and it is not a resolution limit.
					//
					// The x and y walkers do reach (1.25 to 1.41), so the row is
					// not quite dead -- but they only ever sample at their own
					// plane crossings, so they report a letter when a crossing
					// happens to land in a lit pixel and nothing when it lands in
					// the blank between strokes. A lottery standing in for a pick.
					//
					// Starting the walk at the bounding box instead of at the
					// camera spends the 150 steps where the object actually is,
					// which is the only place they were ever any use.
					//
					// GRANULARITY. Even on target it lands on a solid voxel, so
					// only the lit pixels of a letter could be pointed at. For
					// interface that is the wrong question: a menu item is a thing
					// you point AT, not terrain you point into, so for a uiCluster
					// the bounding volume IS the target -- which is also why it
					// needs no background block to fill the gaps. Terrain keeps
					// the voxel-accurate walk; it has to, since digging names a
					// cell.
					let cluster = null;
					let result = null;
					let uiTarget = null;

					const span = [];
					for( const c of scope.clusters ) {
						const o = new THREE.Vector3(
							scope.mouseRay.o.x - c.THREE_solid.matrix.elements[12],
							scope.mouseRay.o.y - c.THREE_solid.matrix.elements[13],
							scope.mouseRay.o.z - c.THREE_solid.matrix.elements[14] );
						const hit = c.raySpan( o, scope.mouseRay.n );
						if( hit ) span.push( { cluster:c, o, t:hit.tEnter } );
					}
					// Nearest first, so a menu item in front of terrain wins and
					// terrain in front of a menu item does.
					span.sort( ( a, b )=> a.t - b.t );

					// Drained here rather than inside the pick, and
					// unconditionally. It used to be consumed on the first
					// iteration of the cluster loop, which meant a frame where
					// the ray was over nothing left it to pile up.
					if( mouseScrollY ) {
						cursorDistance += ( mouseScrollY / 120 )
							* ( span.length ? span[0].cluster.voxelUnitSize : 1 );
						mouseScrollY = 0;
					}

					for( const candidate of span ) {
						const c = candidate.cluster;
						if( c.uiCluster ) { cluster = c; uiTarget = candidate; break; }

						// Half a voxel before the face, so the first plane
						// crossing is unambiguously inside the box rather than
						// exactly on its boundary. Clamped at 0: the camera is
						// usually INSIDE the world cluster, where this is the
						// origin it always was.
						const o = candidate.o.clone().addScaledVector(
							scope.mouseRay.n,
							Math.max( candidate.t - c.voxelUnitSize * 0.5, 0 ) );
						result = c.rayCast( o, scope.mouseRay.n )
						 // if( result )
							//  console.log( "Result at ", scope.mouseRay.o, scope.mouseRay.n, result )

						 if( result && result.PredPointedVoxel ) {
								cluster = c;
								Voxelarium.selector.currentAddVoxel = cluster.getVoxelRef( false, result.PredPointedVoxel.x, result.PredPointedVoxel.y, result.PredPointedVoxel.z )
								Voxelarium.selector.currentVoxel = result.ref;
								 break;
						 }
						 result = null;
					 }
					 if( cluster ) {
							 if( cluster != scope.priorMouseOver ) {
								if( scope.priorMouseOver )
									scope.priorMouseOver.on( "blur", scope.priorMouseOver );
								cluster.on( "mouseover", cluster );
								scope.priorMouseOver = cluster;
							}

								//}



					}else {
									 	if( scope.priorMouseOver ) {
									 	scope.priorMouseOver.on( "blur", scope.priorMouseOver );
												scope.priorMouseOver = null;
												}
							 }
					 // Whether the ray is on something RIGHT NOW. The selector
					 // keeps its last hit when the ray misses, so it cannot be
					 // used to answer this.
					 //
					 // A uiCluster counts with no voxel hit at all -- the box is
					 // the target -- which is exactly what lets the click path
					 // below fire anywhere on a row rather than only on its lit
					 // pixels.
					 scope.hasTarget = !!( result || uiTarget );
					 break;
					}
			}
		}

		// Opening the inventory stops mouseEvent() queueing anything, so the
		// release would never arrive and the button would read as held for the
		// rest of the session. Treat the inventory opening as a release.
		if( Voxelarium.inventory && Voxelarium.inventory.enabled ) {
			scope.held[ 0 ] = scope.held[ 2 ] = false;
			scope.pendingDown.length = 0;
		}

		// Edits are applied HERE, at the end of the frame, rather than inside
		// the hit test above.
		//
		// A press that lands on nothing has to be DISCARDED. Consuming it only
		// on a frame with a hit left it sitting in pendingDown: click at the
		// sky, and the next thing you aimed at was dug without being clicked.
		//
		// wholeBlock/addMass go through touched(), which rebuilds the sector --
		// face culling if it has never been meshed, the cube mesh AND the
		// isosurface, scene nodes, and the neighbours whose faces this change
		// affects.
		// Interface made of voxels is CLICKED, not dug.
		//
		// A menu item is a cluster like any other, so without this a press on
		// one goes straight into the editing path: left-click places whatever
		// is held, right-click erodes the letter you were trying to press. The
		// cluster says which it is -- see world.js uiCluster -- and the hover
		// bookkeeping above already knows which cluster the ray is on.
		const ui = scope.hasTarget && scope.priorMouseOver?.uiCluster
			? scope.priorMouseOver : null;

		if( ui ) {
			while( scope.pendingDown.length ) {
				const button = scope.pendingDown.shift();
				// Left button only. A right-click on an interface element has
				// no meaning yet, and silently doing nothing is better than
				// inventing one.
				if( button === 0 ) ui.on( "click", ui );
			}
		} else if( scope.hasTarget ) {
			// A press acts once, for a rigid type: a whole cube in or out. An
			// analog type needs nothing here -- applyHeld covers it, and the
			// press backdated lastApply so its first application lands now.
			while( scope.pendingDown.length ) {
				const t = strokeTarget( scope.pendingDown.shift() );
				if( t && t.rigid ) wholeBlock( t );
			}
			applyHeld( nowMs );
		} else {
			scope.pendingDown.length = 0;
		}

		// Persist on the tick, and again the moment the stroke ends wherever it
		// ended -- including a release while pointing at nothing, which never
		// reaches the hit-test branch above. The release is not what makes the
		// edit durable any more, only what stops it waiting.
		const idle = !scope.held[ 0 ] && !scope.held[ 2 ];
		if( scope.dirtySectors.size
		 && ( idle || nowMs - scope.lastFlush >= FLUSH_MS ) )
			flushSectors( nowMs );
	}

function mouseEvent( x, y, b, down ) {
	if( Voxelarium.inventory && !Voxelarium.inventory.enabled ){
		const ev = { x : x,
				y : y,
				button : b,
				delta : scope.mouseClock.getDelta(),
				down : down
		}
		// events from remotes come in this way.

			scope.mouseEvents.push( ev );
	}
}

var ongoingTouches = [];

function copyTouch(touch) {
	return { identifier: touch.identifier, pageX: touch.pageX, pageY: touch.pageY };
}
function ongoingTouchIndexById(idToFind) {
	for (var i = 0; i < ongoingTouches.length; i++) {
		var id = ongoingTouches[i].identifier;

		if (id == idToFind) {
			return i;
		}
	}
	return -1;    // not found
}
function onTouchDown(event) {
	event.preventDefault();
	var touches = event.changedTouches;
	for( var i = 0; i < touches.length; i++ ) {
		console.log( `touch ${i}=${touches[i]}`);
		ongoingTouches.push( copyTouch( touches[i] ) );

	}
}

function onTouchUp(event) {
	event.preventDefault();
}

function onTouchMove(event) {
	event.preventDefault();
	var touches = event.changedTouches;
	for( var i = 0; i < touches.length; i++ ) {
		var idx = ongoingTouchIndexById(touches[i].identifier);
		if( idx >= 0 ) {
			ongoingTouches.splice( idx, 1, copyTouch( touches[i] ) );
		}
	}
}

function onTouchCancel(event) {
	event.preventDefault();
}



	function onMouseDown(event) {
			if ( scope.enabled === false ) return;
			event.preventDefault();
			mouseEvent( event.clientX, event.clientY, event.button, true );
	}

	function onMouseUp(event) {
			if ( scope.enabled === false ) return;
			event.preventDefault();
			mouseEvent( event.clientX, event.clientY, event.button, false );
	}

		function onMouseMove( event ) {

			if ( scope.enabled === false ) return;

			event.preventDefault();
			if( Voxelarium.inventory && !Voxelarium.inventory.enabled )
					scope.setMouseRay( Voxelarium.camera, event );

			}

		function onMouseWheel( event ) {
				event.preventDefault();
				mouseScrollX += event.wheelDeltaX;
				mouseScrollY += event.wheelDeltaY;
		}

	function ignore(event) {
			event.preventDefault();
	}
	// Listeners are registered ONCE and stay registered; `enabled` decides
	// whether they do anything.
	//
	// enable()/disable() used to add and remove the whole set. That makes the
	// DOM the place where "are these controls active" is recorded, and it is a
	// poor place for it: the registration has to be kept in step by hand (the
	// two lists had already drifted -- disable() removed a 'mouseup' that
	// enable() in orbit_controls never added), every pair has to agree on the
	// capture flag and the exact function identity or the remove silently does
	// nothing, and an element swapped in by setDOM leaves listeners attached to
	// the old one. None of that is load-bearing: the flag is.
	//
	// So each handler is wrapped once in a gate, the wrapped set is attached to
	// whichever element is current, and enable()/disable() only flip a boolean.
	function whenEnabled( fn ) {
		return function( event ) {
			if( !scope.enabled ) return;
			return fn.call( this, event );
		};
	}

	// contextmenu is gated too, deliberately. Suppressing the browser menu is
	// arguably a property of the canvas rather than of these controls, but
	// while disabled nothing was attached before, so the menu appeared -- and
	// this refactor is not the place to change that.
	const domListeners = [
		[ 'contextmenu',     whenEnabled( ignore ) ],
		[ 'touchstart',      whenEnabled( onTouchDown ) ],
		[ 'touchend',        whenEnabled( onTouchUp ) ],
		[ 'touchcancel',     whenEnabled( onTouchCancel ) ],
		[ 'touchmove',       whenEnabled( onTouchMove ) ],
		[ 'mousedown',       whenEnabled( onMouseDown ) ],
		[ 'mouseup',         whenEnabled( onMouseUp ) ],
		[ 'mousemove',       whenEnabled( onMouseMove ) ],
		[ 'mousewheel',      whenEnabled( onMouseWheel ) ],
		[ 'DOMMouseScroll',  whenEnabled( onMouseWheel ) ],   // firefox
	];

	// The ONE place listeners move, and only when the element itself changes.
	let boundTo = null;
	function bindTo( el ) {
		if( boundTo === el ) return;
		if( boundTo )
			for( const [ name, fn ] of domListeners )
				boundTo.removeEventListener( name, fn, false );
		boundTo = el || null;
		if( boundTo )
			for( const [ name, fn ] of domListeners )
				boundTo.addEventListener( name, fn, false );
	}

	this.enabled = false;
	this.disable = function() {
		this.enabled = false;
	}

	this.onKeyDown = onKeyDown;
	function onKeyDown(event){
		if( event.keyCode === 27 ) {
			if( Voxelarium.inventory && Voxelarium.inventory.enabled )
				Voxelarium.inventory.deactivate();
		}
		if( event.keyCode === 73 ) {
			if( Voxelarium.inventory && !Voxelarium.inventory.enabled ){
				Voxelarium.inventory.activate();
			}else {
				Voxelarium.inventory.deactivate();
			}

			event.preventDefault();
		}
		
	}

	this.enable = function() {
		this.enabled = true;
		scope.object.matrixWorldNeedsUpdate = true;
		if( scope.domElement ){
			// Voxelarium.Inventory is absent on a page that does not load it (the
			// dual view has no inventory and no texture atlas).
			if( !Voxelarium.inventory && Voxelarium.Inventory ){
				var inventory_geometryShader = Voxelarium.Settings.use_basic_material
						? new THREE.MeshBasicMaterial()
						: Voxelarium.GeometryShader( { unlit: true } );

				inventory_geometryShader.depthTest = false;
				inventory_geometryShader.depthWrite = false;
				inventory_geometryShader.transparent = false;
				inventory_geometryShader.vertexColors = true;
				inventory_geometryShader.map = Voxelarium.TextureAtlas.texture;
				// lorentz transform uses 'mymap' for some reason?
				//if( inventory_geometryShader.uniforms )
				//	inventory_geometryShader.uniforms.mymap.value = Voxelarium.TextureAtlas.texture;
				inventory_geometryShader.needsUpdate = true;
				//inventory_geometryShader.uniforms.map.value = Voxelarium.TextureAtlas.texture;

				Voxelarium.inventory = Voxelarium.Inventory(inventory_geometryShader,scope.domElement);
			}
			//this.currentAddType = Voxelarium.Voxels.types[2];

			// Listeners are already attached -- see bindTo. This only has to
			// catch the case where the element arrived after construction.
			bindTo( scope.domElement );
		}
		//window.addEventListener( 'keydown', onKeyDown, false );
		//window.addEventListener( 'keyup', onKeyUp, false );
	}

	// Attach to whatever we were constructed with. setDOM moves them if the
	// element is replaced later.
	bindTo( this.domElement );


}


export {controls}
