import THREE from "../three.loader.js";
import { MeshBasicNodeMaterial } from "three/webgpu";
import {
	attribute, uniform, float, vec3, vec4,
	mod, abs, pow, max, min, select, texture, uv,
	sqrt, acos, cos, sin, fract, clamp, mix, dot, cross, length,
	modelViewMatrix, positionLocal, cameraProjectionMatrix, varying,
} from "three/tsl";
import { Voxelarium } from "./Voxelarium.core.js";

// The relativistic voxel material used by the dual-view page (index2-dual-view.html).
//
// A TSL port of the GLSL ShaderMaterial this file used to hold. That one could
// not run under WebGPURenderer -- it was ShaderMaterial + #include chunks -- and
// the page itself still created a WebGLRenderer.
//
// What it does, all in VIEW space (camera at the origin):
//   - moves every vertex along direction1 by speed1*time            (the object moves)
//   - Length Contraction: squashes the component along the motion by
//     sqrt(1 - v^2/c^2)
//   - Light Delay (enableLorentz): solves for the time T at which light that
//     reaches the camera NOW left the vertex, and draws the vertex where it was
//     then. T also colours the surface, a hue cycling every 3 time units, so
//     the delay is visible.
//   - Aberration: rotates the apparent direction of each vertex toward the
//     observer's direction of motion (direction2*speed2).
// The vertex result is written straight to clip space through `vertexNode`,
// because nothing here survives three's normal model-view-projection chain.
//
// The fragment side is the same modulous grid-edge look as geometrymaterial.js,
// with the edge and face colours taken from T instead of the voxel type.

const C = 1.0;

// One pixel of magenta so texture() has a real texture before the atlas loads;
// the atlas replaces it through uniforms.mymap.value (see Voxelarium-Editor-dual-view.js).
const PLACEHOLDER_TEX = ( () => {
	const t = new THREE.DataTexture( new Uint8Array( [ 255, 0, 255, 255 ] ), 1, 1,
		THREE.RGBAFormat, THREE.UnsignedByteType );
	t.needsUpdate = true;
	return t;
} )();

function hsv2rgb( c ) {
	const K = vec4( 1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0 );
	const p = abs( fract( c.xxx.add( K.xyz ) ).mul( 6.0 ).sub( K.www ) );
	return c.z.mul( mix( K.xxx, clamp( p.sub( K.xxx ), 0.0, 1.0 ), c.y ) );
}

// Rotate X (a view-space position, observer at the origin) by the relativistic
// aberration angle for observer velocity Vo. Every early-out of the GLSL
// version becomes one `noop` test; both sides are built and select() picks, so
// the NaNs the unused side can produce never reach the output.
function aberration( X, Vo, enabled ) {
	const len2  = dot( X, X );
	const Vlen2 = dot( Vo, Vo );
	const len   = sqrt( len2 );
	const Vlen  = sqrt( Vlen2 );
	const cosV  = clamp( dot( X, Vo ).div( max( Vlen.mul( len ), 1e-12 ) ), -1.0, 1.0 );
	const baseAng = acos( cosV );
	const vc      = Vlen.div( C );
	const delAng  = acos( clamp( cosV.add( vc ).div( vc.mul( cosV ).add( 1.0 ) ), -1.0, 1.0 ) )
		.sub( baseAng );
	const c = cos( delAng );
	const s = sin( delAng );
	const Vcrs = cross( Vo, X );
	const n    = length( Vcrs );
	const q    = Vcrs.div( max( n, 1e-12 ) );
	// Rodrigues: X*c + (q x X)*s + q*(q.X)(1-c)
	const Xr = X.mul( c ).add( cross( q, X ).mul( s ) ).add( q.mul( dot( q, X ).mul( float( 1.0 ).sub( c ) ) ) );

	const noop = enabled.not()
		.or( len2.lessThan( 0.0000001 ) )
		.or( Vlen2.lessThan( 0.000001 ) )
		.or( abs( delAng ).lessThan( 0.00000001 ) )
		.or( n.lessThan( 0.000000001 ) );
	return select( noop, X, Xr );
}

Voxelarium.GeometryShader = function () {
	const m = new MeshBasicNodeMaterial( {
		side: THREE.FrontSide,
		transparent: true,
		depthTest: false,          // as the GLSL version: a see-through lattice
		depthWrite: false,
	} );

	// --- uniforms (names match what the page writes every frame) -------------
	const u = ( v ) => uniform( v );
	const uTime            = u( 0 );
	const direction1       = u( new THREE.Vector3( 1, 0, 0 ) );
	const direction2       = u( new THREE.Vector3( 1, 0, 0 ) );
	const speed1           = u( 0 );
	const speed2           = u( 0 );
	const enableAberration = u( 0 );
	const enableLorentz    = u( 0 );
	const enableContract   = u( 0 );
	const edgeOnly         = u( 0 );

	const on = ( u ) => u.greaterThan( 0.5 );

	// --- vertex ---------------------------------------------------------------
	const toView = ( d ) => modelViewMatrix.mul( vec4( d, 0.0 ) ).xyz;   // rotation part only

	const realVel  = toView( direction1 );
	// NOTE the sign: Now (uTime) moves the lattice along +direction1, but the
	// light-delay solve below finds the source at startPos + v*T for a T in the
	// past, i.e. a lattice moving along -direction1. Carried over unchanged
	// from the GLSL version; the clock colour follows the solve (LATTICE_DIR).
	const startPos0 = modelViewMatrix.mul(
		vec4( positionLocal.add( direction1.mul( speed1 ).mul( uTime ) ), 1.0 ) ).xyz;

	// Length contraction along the motion.
	const g1       = sqrt( max( float( C * C ).sub( speed1.mul( speed1 ) ), 0.0 ) ).div( C );
	const posDir   = realVel.mul( dot( startPos0, realVel ) );
	const startPos = select( on( enableContract ).and( speed1.greaterThan( 0.0 ) ),
		startPos0.sub( posDir ).add( posDir.mul( g1 ) ), startPos0 );

	const realVel2 = toView( direction2.mul( speed2 ) );

	// Light delay: the emission time T, from |p + v1 T - v2 t| = c (t + T).
	const tmp = startPos.sub( realVel2.mul( uTime ) );
	const A   = uTime.mul( uTime ).mul( C * C ).sub( dot( tmp, tmp ) );
	const B   = uTime.mul( C * C ).add( dot( realVel.mul( speed1 ), tmp ) );
	const D   = float( C * C ).sub( speed1.mul( speed1 ) );
	const Tsolved = select( abs( D ).lessThan( 0.00000001 ),
		A.div( B.mul( 2.0 ) ),
		sqrt( max( B.mul( B ).sub( D.mul( A ) ), 0.0 ) ).add( B ).div( D ) );

	const T        = select( on( enableLorentz ), Tsolved, float( 0 ) );
	const seenPos  = select( on( enableLorentz ), startPos.add( realVel.mul( speed1 ).mul( Tsolved ) ), startPos );
	const finalPos = aberration( seenPos, realVel2.negate(), on( enableAberration ) );

	m.vertexNode = cameraProjectionMatrix.mul( vec4( finalPos, 1.0 ) );

	// What the lattice's own clock read when the light left it. This drives the
	// colour.
	//
	// The colour used to be -T, the emission time in the CAMERA's frame. At
	// 0.9999c that runs through dozens of bands, as if the clocks on the
	// lattice had ticked that much -- which is backwards: they are the moving
	// clocks, and they tick slowly. A clock carried by the lattice reads its
	// proper time,
	//     tau = gamma * ( t_e - (u . x_e) / c^2 )
	// at the emission event (t_e, x_e) in the camera frame: gamma times the
	// time, minus the slope of simultaneity (the "x axis change of T"). For a
	// clock moving with the lattice the two together come to t_e / gamma.
	//
	// The emission event is the one the light-delay solve placed the vertex
	// at: time uTime - T, position seenPos. The lattice velocity u has to be
	// the velocity THAT solve assumed, and it is -realVel*speed1 -- the solve
	// puts the source at startPos + v*T, T into the past, so the source moves
	// along -v. (The Now slider moves it along +v instead; see the note at
	// startPos0. If you settle that the other way, flip LATTICE_DIR.)
	const LATTICE_DIR = -1.0;
	const latticeVel = realVel.mul( speed1 ).mul( LATTICE_DIR );
	const gamma = float( 1.0 ).div( sqrt( max( float( 1.0 ).sub( speed1.mul( speed1 ) ), 1e-8 ) ) );
	const tEmit = uTime.sub( T );
	const tau   = gamma.mul( tEmit.sub( dot( latticeVel, seenPos ).div( C * C ) ) );

	// --- fragment -------------------------------------------------------------
	const vTau = varying( tau, "vLatticeClock" );
	const hue = mod( vTau, 3.0 ).div( 3.0 ).add( 0.3 );
	const edgeRGB = hsv2rgb( vec3( hue, 1.0, 1.0 ) );
	const faceRGB = hsv2rgb( vec3( hue, 1.0, 0.8 ) );
	const edgeA = float( 1.0 ), faceA = float( 0.4 );

	const inModulous = attribute( "in_Modulous" );
	const inPow      = attribute( "in_Pow" );
	const inFlags    = attribute( "in_Flags" );       // unorm8x4: [useTex, flat, decal, _]

	const half = float( 0.5 ), one = float( 1 ), four = float( 4 ), qtr = float( 0.25 );
	const ma = mod( inModulous.x.add( half ), one ).sub( half );
	const mb = mod( inModulous.y.add( half ), one ).sub( half );
	const ea = pow( abs( qtr.sub( ma.mul( ma ) ).mul( four ) ), inPow );
	const eb = pow( abs( qtr.sub( mb.mul( mb ) ).mul( four ) ), inPow );
	const g  = min( one, ea.add( eb ) );
	const h  = max( ea.add( eb ).sub( one ), float( 0 ) ).div( 3.0 );
	const white = vec3( max( max( edgeRGB.x, edgeRGB.y ), edgeRGB.z ) );
	const oneG  = one.sub( g );

	const gridRGB = faceA.mul( oneG ).mul( faceRGB )
		.add( h.mul( white.sub( faceRGB ) ) )
		.add( g.mul( edgeRGB ) );
	const gridA   = oneG.mul( faceA ).add( g.mul( edgeA ) );
	const edgeOnlyRGB = h.mul( white.sub( faceRGB ) ).add( g.mul( edgeRGB ) );
	const edgeOnlyA   = g.mul( edgeA );

	const atlasNode = texture( PLACEHOLDER_TEX, uv() );
	const useTex = inFlags.x.greaterThan( half );
	const isFlat = inFlags.y.greaterThan( half );

	const texRGB = select( on( edgeOnly ), vec3( 1.0 ), atlasNode.rgb );
	m.colorNode = select( useTex, texRGB,
		select( isFlat, vec3( 1, 0, 1 ),
			select( on( edgeOnly ), edgeOnlyRGB, gridRGB ) ) );
	m.opacityNode = select( useTex, one,
		select( isFlat, one,
			select( on( edgeOnly ), edgeOnlyA, gridA ) ) );

	// --- handles for the page --------------------------------------------------
	let atlasTexture = PLACEHOLDER_TEX;
	function setAtlas( value ) {
		atlasTexture = value || PLACEHOLDER_TEX;
		atlasNode.value = atlasTexture;
		m.needsUpdate = true;
	}
	const mapUniform = {
		get value() { return atlasTexture; },
		set value( v ) { setAtlas( v ); },
	};
	Object.defineProperty( m, "map", {
		configurable: true,
		get() { return atlasTexture; },
		set( v ) { setAtlas( v ); },
	} );

	m.uniforms = {
		time: uTime,
		direction1, direction2,
		speed1, speed2,
		enableAberration, enableLorentz, enableContract,
		edge_only: edgeOnly,
		mymap: mapUniform,      // the name the page has always used
		map:   mapUniform,
	};

	return m;
};
