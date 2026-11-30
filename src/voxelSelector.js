import THREE from "../three.loader.js"
import {Voxelarium} from "./Voxelarium.core.js"

const edges=[0,1,1,3,3,2,2,0,4,5,5,7,7,6,6,4,0,4,1,5,2,6,3,7];
const GLOW_COLOR_BOOST = 1.25;
const GLOW_OPACITY = 0.55;
const GLOW_THICKNESS = 0.006;
const GLOW_MIN_THICKNESS = 0.001;
const boxTriangles = [
    0, 1, 2, 1, 3, 2,
    4, 6, 5, 5, 6, 7,
    0, 2, 4, 4, 2, 6,
    1, 5, 3, 5, 7, 3,
    0, 4, 1, 1, 4, 5,
    2, 3, 6, 3, 7, 6,
];

var currentRef;
var currentAddRef;

let priorKey = "";

var selector = Voxelarium.selector = {

    get currentVoxel () {
        return currentRef;
    },
    set currentVoxel (ref) {
        currentRef = ref;
    },
    get currentAddVoxel () {
        return currentAddRef;
    },
    set currentAddVoxel (ref) {
        currentAddRef = ref;
    },
    material : new THREE.LineBasicMaterial({ color:'white'
        ,vertexColors: true
        ,linewidth:1 /* windows == 1 always */
        }),
    glowMaterial : new THREE.LineBasicMaterial({ color:new THREE.Color( GLOW_COLOR_BOOST, GLOW_COLOR_BOOST, GLOW_COLOR_BOOST )
        ,vertexColors: true
        ,linewidth:1 /* windows == 1 always */
        }),
    geometry : new THREE.BufferGeometry(),
    glowGeometry : new THREE.BufferGeometry(),
    mesh : null,
    meshGlow : null,
};
const vertices =new Float32Array( 48 * 3 );
const colors = new Float32Array( 48 * 3 );
const glowVertices = new Float32Array( 2 * 12 * 36 * 3 );
const glowColors = new Float32Array( 2 * 12 * 36 * 3 );
const vertAtt = new THREE.BufferAttribute( vertices, 3 );
const colAtt = new THREE.BufferAttribute( colors, 3 );
const glowVertAtt = new THREE.BufferAttribute( glowVertices, 3 );
const glowColAtt = new THREE.BufferAttribute( glowColors, 3 );
selector.geometry.setAttribute( 'position', vertAtt );
selector.geometry.setAttribute( 'color', colAtt );
selector.glowGeometry.setAttribute( 'position', glowVertAtt );
selector.glowGeometry.setAttribute( 'color', glowColAtt );
selector.geometry.setDrawRange( 0, 0 );
selector.glowGeometry.setDrawRange( 0, 0 );
selector.material.depthWrite = false;
selector.material.depthTest = false;
selector.material.toneMapped = false;
selector.glowMaterial.depthWrite = false;
selector.glowMaterial.depthTest = false;
selector.glowMaterial.toneMapped = false;
selector.glowMaterial.transparent = true;
selector.glowMaterial.opacity = GLOW_OPACITY;
selector.glowMaterial.blending = THREE.AdditiveBlending;

// X-ray mode for the GLOW only (Voxelarium.Settings.glow_xray, ?xray=0,
// VOX_GLOW_XRAY=0).
//
// The wireframe box above keeps depthTest off unconditionally: it is a UI
// affordance saying "this is the voxel you are pointing at", and an affordance
// you cannot see is useless. The glow is decoration on top of that, so it is
// the part worth being able to occlude -- the split is "UI shows through, the
// world's lighting does not".
//
// Read LAZILY. Settings is assigned in the body of Voxelarium.js, and an
// imported module is fully evaluated before the importing module's body runs,
// so at this file's top level Voxelarium.Settings does not exist yet (the same
// trap documented in Voxelarium.db.js). Latched on the first update that finds
// Settings present, since Settings is frozen and cannot change afterwards.
let xrayApplied = false;
function applyXray() {
    if( xrayApplied || !Voxelarium.Settings ) return;
    selector.glowMaterial.depthTest = !Voxelarium.Settings.glow_xray;
    xrayApplied = true;
}

selector.mesh = new THREE.LineSegments( selector.geometry, selector.material );
selector.meshGlow = new THREE.Mesh( selector.glowGeometry, selector.glowMaterial );
selector.mesh.frustumCulled = false;
selector.meshGlow.frustumCulled = false;

function addGlowEdgeBox( offset, a, b, color, thickness ) {
    const min = new THREE.Vector3( Math.min( a.x, b.x ), Math.min( a.y, b.y ), Math.min( a.z, b.z ) );
    const max = new THREE.Vector3( Math.max( a.x, b.x ), Math.max( a.y, b.y ), Math.max( a.z, b.z ) );
    const dx = Math.abs( a.x - b.x );
    const dy = Math.abs( a.y - b.y );
    const dz = Math.abs( a.z - b.z );

    if( dx >= dy && dx >= dz ) {
        min.y -= thickness; max.y += thickness;
        min.z -= thickness; max.z += thickness;
    } else if( dy >= dx && dy >= dz ) {
        min.x -= thickness; max.x += thickness;
        min.z -= thickness; max.z += thickness;
    } else {
        min.x -= thickness; max.x += thickness;
        min.y -= thickness; max.y += thickness;
    }

    const P = [
        new THREE.Vector3( min.x, min.y, min.z ),
        new THREE.Vector3( max.x, min.y, min.z ),
        new THREE.Vector3( min.x, max.y, min.z ),
        new THREE.Vector3( max.x, max.y, min.z ),
        new THREE.Vector3( min.x, min.y, max.z ),
        new THREE.Vector3( max.x, min.y, max.z ),
        new THREE.Vector3( min.x, max.y, max.z ),
        new THREE.Vector3( max.x, max.y, max.z ),
    ];

    for( const point of boxTriangles ) {
        glowVertices[offset * 3 + 0] = P[point].x;
        glowVertices[offset * 3 + 1] = P[point].y;
        glowVertices[offset * 3 + 2] = P[point].z;
        glowColors[offset * 3 + 0] = color.r;
        glowColors[offset * 3 + 1] = color.g;
        glowColors[offset * 3 + 2] = color.b;
        offset++;
    }

    return offset;
}


// Cursor colour by what the voxel actually CONTAINS, not by which role the box
// plays. Three states, because density made three possible:
//
//   red    - has mass (density > 0): solid rock, the thing you would mine
//   amber  - partial (has a type, density <= 0): the eroded shell. Still
//            asteroid, but the surface is drawn further in, so it reads as
//            empty while being made of something.
//   green  - truly void: nothing there at all.
//
// The distinction matters because the raycast now passes THROUGH negative
// density, so the add-target routinely lands on a partial voxel rather than on
// vacuum -- which looks identical until it is coloured.
const COLOR_SOLID   = new THREE.Color( 0.8, 0.0, 0.0 );
const COLOR_PARTIAL = new THREE.Color( 0.9, 0.65, 0.0 );
const COLOR_EMPTY   = new THREE.Color( 0.0, 0.8, 0.0 );

function voxelState( ref ) {
	if( !ref || !ref.voxelType ) return "empty";
	if( ref.voxelType === Voxelarium.Voxels.types[0] ) return "empty";
	const m = ref.mass;
	// mass 0 means "no density information" (a sector from before density
	// existed); fall back to the type, same rule the mesher and raycast use.
	if( typeof m === "number" && m < 0 ) return "partial";
	return "solid";
}

function stateColor( state ) {
	return state === "solid" ? COLOR_SOLID
		: state === "partial" ? COLOR_PARTIAL : COLOR_EMPTY;
}

Voxelarium.selector.update = function() {
    // Before the early-out below: that returns whenever the selection has not
    // changed, which is most frames, including the first ones after Settings
    // lands.
    applyXray();
    var color = stateColor( voxelState( currentRef ) );
    var unit = currentRef?currentRef.cluster.voxelUnitSize:0;
    var x = 0
    var y = 0
    var z = 0
    var geometry = selector.geometry;
    let v = 0;
    let gv = 0;

    const key = [
        currentRef ? `${currentRef.wx},${currentRef.wy},${currentRef.wz}` : "",
        currentAddRef ? `${currentAddRef.wx},${currentAddRef.wy},${currentAddRef.wz}` : "",
        // State too: standing still while a voxel's density changes under the
        // cursor must still repaint it.
        voxelState( currentRef ), voxelState( currentAddRef ),
    ].join( "|" );
    if( key === priorKey ) return;
    priorKey = key;

    //colors.length = 0;
    for( var n = 0; n < 2; n++ ) {
        if( n == 0 ) {
            if( !currentRef ) continue;
            unit = currentRef.cluster.voxelUnitSize;
            x = currentRef.wx * unit
            y = currentRef.wy * unit
            z = currentRef.wz * unit
          }else{
              //color.delete();
              color = stateColor( voxelState( currentAddRef ) );
              if( !currentAddRef ) continue;
              unit = currentAddRef.cluster.voxelUnitSize;
              x = currentAddRef.wx * unit
              y = currentAddRef.wy * unit
              z = currentAddRef.wz * unit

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

	    for( let edge of edges ) {
            colors[v*3+0] = color.r;
            colors[v*3+1] = color.g;
            colors[v*3+2] = color.b;
            vertices[v*3+0] = P[edge].x;
		    vertices[v*3+1] = P[edge].y;
            vertices[v*3+2] = P[edge].z;
            v++;
	    }

        const thickness = Math.max( unit * GLOW_THICKNESS, GLOW_MIN_THICKNESS );
        for( let e = 0; e < edges.length; e += 2 ) {
            gv = addGlowEdgeBox( gv, P[edges[e]], P[edges[e + 1]], color, thickness );
        }
    }
    geometry.setDrawRange( 0, v );
    selector.glowGeometry.setDrawRange( 0, gv );
    //color.delete();
    vertAtt.needsUpdate = true;
    colAtt.needsUpdate = true;
    glowVertAtt.needsUpdate = true;
    glowColAtt.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    selector.glowGeometry.computeBoundingBox();
    selector.glowGeometry.computeBoundingSphere();
    geometry.verticesNeedUpdate = true;
    geometry.colorsNeedUpdate = true;
}
