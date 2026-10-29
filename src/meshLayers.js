import { Voxelarium } from "./Voxelarium.core.js"

// Which mesher owns a voxel.
//
// A location is meshed more than once: the isosurface builder surfaces terrain,
// the cube builder draws things with a defined shape. Each treats everything
// outside its own layer as empty, so this is a routing predicate rather than a
// second copy of the world -- one grid, two meshes over it.
//
// Rigid types CANNOT go through the tet mesher, and not just for looks:
//   - a cube's top and side are different images, and an isosurface has no
//     faces to assign them to;
//   - the tet decomposition alternates on (x+y+z)&1, so the same block
//     triangulates differently depending on where it sits -- a machine would
//     change shape by being moved one voxel.

// A third value, `shape`, is neither mesher's.
//
// Both predicates test for THEIR OWN layer -- isCubeLayer asks "is this cube?",
// isIsoLayer asks "is this iso?" -- so a type that is neither is skipped by
// both without either needing to know the value exists. That is what makes a
// declared mesh pre-empt `rigid` rather than compete with it.
export const LAYER = { cube: "cube", iso: "iso", shape: "shape" };

// The table is data, not code, and it loads asynchronously -- while meshing is
// synchronous and may start first. Until it arrives every type answers "cube"
// and multiMesh() is false, which is exactly the old single-mesher behaviour:
// cubes draw the world, the isosurface pass finds nothing to draw, and nothing
// is drawn twice. Sectors meshed during that window are re-meshed once the
// table lands (Voxelarium.db.js waits on meshLayersReady).
let tableLoaded = false;
export const meshLayersReady = import( "./voxels/meshLayer.jsox" )
	.then( module => {
		setMeshLayerTable( module.default );
		tableLoaded = true;
		return true;
	} )
	.catch( err => {
		console.warn( "meshLayers: no mesh layer table (", err.message,
			") - meshing everything as cubes." );
		return false;
	} );

let rigidIds = null;
function rigidSet() {
	if( rigidIds ) return rigidIds;
	rigidIds = new Set();
	const table = Voxelarium.meshLayerTable;
	if( !table ) return rigidIds;          // not loaded yet; retried next call
	for( const id of table.rigid || [] ) rigidIds.add( id );
	for( const [ id, layer ] of Object.entries( table.corrections || {} ) ) {
		if( layer === "rigid" ) rigidIds.add( Number( id ) );
		else rigidIds.delete( Number( id ) );
	}
	return rigidIds;
}

// Call once the table has been fetched (see Voxelarium.db.js). Separate from
// the getter so a late load invalidates the cached set.
export function setMeshLayerTable( table ) {
	Voxelarium.meshLayerTable = table;
	rigidIds = null;
}

// Whether a second mesher is running at all.
//
// With one mesher the routing has to be OFF, or the cube builder would skip
// terrain that nothing else is drawing and the world would vanish. So the
// smooth_mesh setting now selects routing rather than visibility: off means
// cubes draw everything as before, on means terrain goes to the isosurface and
// rigid things stay cubes, both meshes present at once.
//
// Read lazily for the reason given in Voxelarium.db.js: Settings is assigned in
// the body of Voxelarium.js, strictly after every module it imports.
// It does NOT wait for meshLayer.jsox any more. It used to, back when the table
// was the only thing that knew a type's layer -- routing before it arrived would
// have sent terrain to a mesher that was not running. Every type now declares
// `rigid` itself (all 244 of them), so the table decides nothing, and gating on
// it was a live bug: the import's catch path leaves tableLoaded false forever, so
// a missing or malformed table silently disabled smooth mode altogether instead
// of just losing a fallback nothing reaches.
export function multiMesh() {
	return !!( Voxelarium.Settings?.smooth_mesh
		?? ( globalThis.process?.env?.VOX_SMOOTH === "1" ) );
}

// Reverse lookup: the cube mesher carries a voxel as its TYPE OBJECT while the
// isosurface carries an index, and the table is keyed by index. Rebuilt when
// the type table grows, which it does throughout the load.
let typeIndex = null, typeIndexLen = -1;
function indexOf( type ) {
	const types = Voxelarium.Voxels?.types;
	if( !types ) return -1;            // asked before the inventory exists
	if( !typeIndex || typeIndexLen !== types.length ) {
		typeIndex = new Map();
		types.forEach( ( t, i ) => { if( t && !typeIndex.has( t ) ) typeIndex.set( t, i ); } );
		typeIndexLen = types.length;
	}
	const i = typeIndex.get( type );
	return i === undefined ? -1 : i;
}

// What the TYPE says about itself, or null if it says nothing.
//
// `rigid` is a boolean on the type (src/voxels/voxel_<n>.js) and is the real
// answer: a block either has a fixed manufactured shape or it does not, and
// that is a property of the thing, not of a lookup table. meshLayer.jsox was a
// first-pass classifier guessed from the artwork; its verdicts, corrections
// included, were written into the types, so it is now only a fallback for a
// type that declares nothing.
//
// Lower case deliberately. The capitalised names around it (DrawInfo,
// EdgeColor, MiningHardness) are C++ legacy; new attributes follow JS.
//
// MeshLayer (the string form) is still honoured for anything setting it at
// runtime, but `rigid` wins -- a type that declares both means the boolean.
function declaredLayer( type ) {
	const props = type?.properties;
	if( !props ) return null;
	// A mesh of its own pre-empts rigid. `rigid : true` is the shorthand for
	// "a cube", so a type naming an actual shape has simply said more.
	if( props.shape ) return LAYER.shape;
	if( typeof props.rigid === "boolean" ) return props.rigid ? LAYER.cube : LAYER.iso;
	const s = props.MeshLayer;
	return ( s === LAYER.cube || s === LAYER.iso ) ? s : null;
}

// Layer for a type object. An index that cannot be resolved means a type the
// table never saw, and the safe answer is the layer that draws everything it is
// given -- better a terrain voxel drawn as a cube than a voxel drawn by nobody.
export function layerOfType( type ) {
	if( !type ) return null;
	const declared = declaredLayer( type );
	if( declared ) return declared;
	const i = indexOf( type );
	if( i < 0 ) return LAYER.cube;
	return layerOf( i, type );
}

export function isCubeType( type ) { return layerOfType( type ) === LAYER.cube; }

// Void belongs to no layer -- it is empty in both.
export function layerOf( index, type ) {
	if( !index ) return null;
	const t = type || Voxelarium.Voxels?.types[ index ];
	// The type's own declaration always wins over the table.
	const declared = declaredLayer( t );
	if( declared ) return declared;
	if( !tableLoaded ) return LAYER.cube;       // see meshLayersReady above
	return rigidSet().has( index ) ? LAYER.cube : LAYER.iso;
}

export function isIsoLayer( index, type ) {
	const l = layerOf( index, type );
	return l === null ? false : l === LAYER.iso;
}

export function isCubeLayer( index, type ) {
	const l = layerOf( index, type );
	return l === null ? false : l === LAYER.cube;
}
