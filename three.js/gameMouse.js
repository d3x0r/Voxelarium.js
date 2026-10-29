import THREE from "../three.loader.js"
import { isCubeType } from "../src/meshLayers.js"

// How much density one click moves, for a type the isosurface meshes.
//
// Four clicks to clear a voxel or fill an empty one, and the surface moves
// about a quarter of a cell each time instead of jumping a whole block. Rigid
// types ignore this entirely: a machine is placed or it is not, there is no
// three-quarters of a conveyor.
const MASS_STEP = 0.25;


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

			var mouse_ray_slope = new THREE.Vector3( camera.matrix.elements[0], camera.matrix.elements[1], camera.matrix.elements[2] ).multiplyScalar( x*camera.aspect );
			mouse_ray_slope.addScaledVector( camera.matrix.up, -(y) );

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
	this.update = function() {
		if( !scope.clusters )
			return;
		this.mouseClock.update( performance.now() );
	if( Voxelarium.inventory && !Voxelarium.inventory.enabled ){

				switch( scope.mode )
				{
				case 0: // game mouse
						let cluster;
						let result;
					 for( cluster of scope.clusters ) {

						if( mouseScrollY ) {
							 cursorDistance += ( mouseScrollY / 120 ) * cluster.voxelUnitSize;
							 mouseScrollY = 0;
						 }
					 	const o = new THREE.Vector3();
					 	
					 		o.x = scope.mouseRay.o.x - cluster.THREE_solid.matrix.elements[12];
					 		o.y = scope.mouseRay.o.y - cluster.THREE_solid.matrix.elements[13];
							o.z = scope.mouseRay.o.z - cluster.THREE_solid.matrix.elements[14];
						 
							//result = cluster.zoneCast( o, scope.mouseRay.n )

							result = cluster.rayCast( o, scope.mouseRay.n )
							 // if( result )
								//  console.log( "Result at ", scope.mouseRay.o, scope.mouseRay.n, result )

							 if( result && result.PredPointedVoxel ) {

									Voxelarium.selector.currentAddVoxel = cluster.getVoxelRef( false, result.PredPointedVoxel.x, result.PredPointedVoxel.y, result.PredPointedVoxel.z )
									Voxelarium.selector.currentVoxel = result.ref;
									 break;
							 }
					 }
					 if( result ) {
							 if( cluster != scope.priorMouseOver ) {
								if( scope.priorMouseOver )
									scope.priorMouseOver.on( "blur", scope.priorMouseOver );
								cluster.on( "mouseover", cluster );
								scope.priorMouseOver = cluster;
							}

								//}
					if( scope.mouseEvents ) {
						var mEvent = scope.mouseEvents.shift();
						if( mEvent ) {
							if( mEvent.down ) {
								if( mEvent.button === 0 && scope.currentAddType ) { // left
									var ref = Voxelarium.selector.currentAddVoxel;
									if( ref && ref.sector ){
											// Rigid types are placed whole; anything the
											// isosurface meshes is deposited a step at a time,
											// so the surface grows toward the cell instead of
											// a cube appearing in it.
											if( isCubeType( scope.currentAddType ) )
												ref.sector.setCube( ref.x, ref.y, ref.z, scope.currentAddType )
											else
												ref.sector.addMass( ref.x, ref.y, ref.z, MASS_STEP, scope.currentAddType )
											// One call: inits face culling if the sector has
											// never been meshed, rebuilds the cube mesh AND the
											// isosurface, attaches scene nodes, and re-meshes
											// neighbours whose faces this change affects.
											Voxelarium.remeshSector( ref.sector );
											Voxelarium.db.world.storeSector( ref.sector );
									}

								}
								if( mEvent.button === 2 ) { // right
									var ref = Voxelarium.selector.currentVoxel;
									if( ref && ref.sector ){
										// Removal follows what is THERE, not what is selected
										// for placing: mining rock should not depend on which
										// block the inventory happens to be holding.
										const hit = ref.sector.getCube ? ref.sector.data.data[ ref.sector.getOffset( ref.x, ref.y, ref.z ) ] : null;
										if( !hit || isCubeType( hit ) )
											ref.sector.setCube( ref.x, ref.y, ref.z, Voxelarium.Voxels.Void )
										else
											ref.sector.addMass( ref.x, ref.y, ref.z, -MASS_STEP )
										Voxelarium.remeshSector( ref.sector );
										Voxelarium.db.world.storeSector( ref.sector );
									}
								}
							}
						}
					}



					}else {
									 	if( scope.priorMouseOver ) {
									 	scope.priorMouseOver.on( "blur", scope.priorMouseOver );
												scope.priorMouseOver = null;
												}
							 }
					 break;
			}
		}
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
			if( !Voxelarium.inventory  ){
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
