
import {Voxelarium} from "./Voxelarium.core.js"
// Explicit, rather than relying on globalThis.THREE: this module allocates a
// couple of Vector3s at module scope for the player markers, which evaluates
// during import and so would depend on three.loader.js having been imported
// first. Most of src/ gets away with the global because it only touches THREE
// inside functions or class fields.
import THREE from "../three.loader.js"
import {packVoxelTypes, unpackVoxelType, attachWireTexture} from "./voxelWire.js"

const sack = await( await import( "@d3x0r/sack-gui" ).then( (module)=>{
		return module.sack;
	}).catch( ()=>{
		return null;
	})
);

const WS = ( sack )?sack.WebSocket.Client : WebSocket;

import {JSOX} from "jsox"
import {encodeVoxels, decodeVoxels, encodeDensity, decodeDensity} from "./voxelCodec.mjs"
import {meshSector, meshSectorDual, isoMaterial, resetTypeColors} from "./meshers/sectorIsosurface.js"
import {invalidateTextureArray} from "./meshers/voxelTextureArray.js"
import {meshLayersReady} from "./meshLayers.js"

// Sector voxels live as TYPE OBJECTS in sector.data.data, but travel as global
// type indices. These two convert between them.
//
// The index map is rebuilt whenever the type table grows, because voxel types
// stream in asynchronously (see voxels.js) -- a map built during the first
// sector request would be missing most types by the time the second arrives.
// Sectors whose payload referenced voxel types that had not loaded yet, held
// with their bytes so they can be decoded again once those types arrive.
//
// Voxel types stream in one request at a time (src/voxels.js), so a sector can
// easily arrive referencing a type that is still in flight -- type 119 for a
// copper bar shows up long after sector 0,0,0 does. Without this the voxel
// silently reads as Void.
const deferredSectors = new Map();
let deferredHooked = false;

function hookTypeArrivals() {
	if( deferredHooked ) return;
	deferredHooked = true;
	// voxels.js fires this on every Voxels.add(), i.e. once per type loaded.
	Voxelarium.Voxels.on( "new", () => {
		for( const [ sector, held ] of [ ...deferredSectors ] ) {
			deferredSectors.delete( sector );
			// Re-defers itself if types are STILL missing, so this converges
			// rather than spinning.
			bytesToSector( sector, held.bytes, held.dens );
		}
		// Player markers wait on voxel type 200 the same way.
		for( const [ id, msg ] of [ ...pendingPlayers ] ) {
			pendingPlayers.delete( id );
			updatePlayer( msg );     // re-pends itself if still not drawable
		}
	} );
}

// Put a freshly meshed sector into the scene graph.
//
// Meshing fills a geometry buffer; it does NOT create anything three can draw.
// The only place that ever built a sector's THREE.Mesh was Voxelarium-Editor.js
// (one line, run once for the editor's hand-made sector at 0,0,0), so every
// sector arriving from the network produced correct geometry that was never
// attached to anything -- a fully generated world rendering as empty space.
//
// Vertex positions are already in cluster space: the mesher bakes
// Sector_Display_* from sector.pos into them, so the mesh needs no transform of
// its own, only a parent.
function attachSectorMesh( sector ) {
	if( sector.THREE_solid ) return;                  // already in the scene
	const geometry = sector.solid_geometry?.geometry;
	const parent = sector.cluster?.THREE_solid;
	const shader = Voxelarium.geometryShader;
	if( !geometry || !parent || !shader ) return;

	sector.THREE_solid = new THREE.Mesh( geometry, shader );
	// The editor's sectors are set this way too (scene.traverse at startup);
	// a sector's bounds are not maintained as voxels change, so leaving culling
	// on would drop sectors whose stale bounds no longer match their geometry.
	sector.THREE_solid.frustumCulled = false;
	parent.add( sector.THREE_solid );
	pushStats.meshed++;
}

// Both meshers run over every sector, and each treats the other's voxels as
// vacuum: terrain surfaces as an isosurface, rigid things stay cubes, and every
// location is drawn exactly once.
//
// There was a smooth_mesh setting (VOX_SMOOTH / ?smooth=1) gating this. It is
// gone. It existed because nothing knew which voxels were manufactured, so the
// choice had to be made for the whole world at once; now every type declares
// `rigid` and the type decides, which is the entire point of that attribute. A
// global switch on top of it could only disagree with the data.

function attachSmoothMesh( sector ) {
	const parent = sector.cluster?.THREE_solid;
	if( !parent ) return;
	try {
		// Dual marching tetrahedra near the player, marching tetrahedra beyond.
		// `lodDual` is remembered so a sector that changes band can be spotted
		// and re-meshed when the player moves -- see refreshLod.
		const dual = useDualFor( sector );
		sector.lodDual = dual;
		const geometry = dual ? meshSectorDual( sector ) : meshSector( sector );

		// Replace rather than accumulate: a sector re-meshes on every edit and
		// every neighbour arrival, and the old geometry holds GPU buffers.
		if( sector.THREE_smooth ) {
			parent.remove( sector.THREE_smooth );
			sector.THREE_smooth.geometry?.dispose?.();
			sector.THREE_smooth = null;
		}
		if( !geometry ) return;            // wholly void sector: no surface

		sector.THREE_smooth = new THREE.Mesh( geometry,
			isoMaterial( sector.cluster.voxelUnitSize ) );
		sector.THREE_smooth.frustumCulled = false;
		parent.add( sector.THREE_smooth );

		// Both meshes stay visible. They no longer draw the same voxels: with
		// the isosurface running, the cube mesher skips everything on the iso
		// layer (see meshLayers.js), so each location is covered exactly once
		// and hiding the cubes now would delete the machines and plates.
	} catch( err ) {
		console.log( "isosurface failed for sector",
			sector.pos.x+","+sector.pos.y+","+sector.pos.z, "-", err.message );
	}
}

// Rebuild a sector's mesh. Flag_Render_Dirty alone does nothing -- meshing in
// this engine is imperative (MakeSectorRenderingData is called at startup and
// on each edit, and nowhere else), so whoever changes voxels must also ask for
// the rebuild. This is the sequence Sector.decode() uses for a wholesale
// replace, face culling included.
// Rebuild everything derived from voxel TYPES: tile pixels, cached colours,
// and every mesh that baked either of them in.
//
// Deliberately a command rather than something inferred. Reloading a texture
// or editing a type's colours is a development action, not a thing that
// happens during play, and the alternatives are all worse: polling the atlas
// for changes, diffing surfaces, or invalidating on a timer. So the editor
// says "refresh" and the server relays it -- "hey everyone, refresh".
//
// Why each step is needed:
//   texture array  its "anything new?" test counts tiles PLACED, so replacing
//                  the pixels of an existing tile is invisible to it
//   type colours   cached per type object, and shader types cache immediately
//   remesh         EdgeColor/FaceColor are baked into vertex attributes at
//                  mesh time, so a colour change is not visible until the
//                  geometry is rebuilt -- same for MeshLayer and DrawInfo,
//                  which change what is emitted at all
//
// Property edits that are only READ at draw time need none of this: sectors
// hold type objects by reference, so those are live already.
function refreshAll() {
	invalidateTextureArray();
	resetTypeColors();
	const cluster = db.world?.currentCluster || db.world?.cluster;
	const sectors = cluster?.SectorList || [];
	for( const s of sectors ) remeshSectorSoon( s );
	console.log( "[refresh] textures + colours invalidated,",
		sectors.length, "sector(s) queued" );
}
Voxelarium.refreshAll = refreshAll;

// Coalesce remesh requests that arrive in a burst.
//
// Voxel textures stream in one at a time, and each arrival used to remesh every
// sector that was waiting on it -- and remeshSector rebuilds the sector AND all
// its neighbours. With ~250 textures against dozens of streamed sectors that is
// thousands of full rebuilds, all for the same end state.
//
// So queue instead: the first request starts a short timer, later ones join the
// same batch, and nothing is rebuilt until the arrivals go quiet. A sector
// requested twenty times is rebuilt once. The delay is short enough to be
// invisible and long enough to swallow a burst.
//
// Deliberately NOT a frame-tick flush: arrivals can straddle frames, and the
// point is to wait for quiet rather than to spread the same work out.
const REMESH_QUIET_MS = 150;
const remeshQueue = new Set();
let remeshTimer = null;
function remeshSectorSoon( sector ) {
	if( !sector ) return;
	remeshQueue.add( sector );
	if( remeshTimer ) clearTimeout( remeshTimer );
	remeshTimer = setTimeout( flushRemeshQueue, REMESH_QUIET_MS );
}

// Rebuild on a TIME BUDGET, not all at once.
//
// Coalescing stopped the repeated work, but the batch was still rebuilt in a
// single callback -- and a sector rebuild means the sector plus its neighbours,
// so a batch of thirty blocks the main thread for seconds. That is what shows
// up as the sun jumping in steps and input not responding until streaming
// settles: the renderer simply is not getting a turn.
//
// So drain a few milliseconds' worth per pass and reschedule. The total work is
// the same, the wall-clock to finish is slightly longer, and the frame in
// between actually renders.
const REMESH_BUDGET_MS = 8;
function flushRemeshQueue() {
	remeshTimer = null;
	if( !remeshQueue.size ) return;
	const started = performance.now();
	let done = 0;
	for( const s of remeshQueue ) {
		remeshQueue.delete( s );
		// rebuildOne, NOT remeshSector: the queue must not expand. A queued
		// sector that re-queued its own neighbours would ripple outward from
		// every arrival until the whole world had been rebuilt, repeatedly.
		// Whoever enqueued this sector is responsible for its neighbours.
		rebuildOne( s );
		done++;
		if( performance.now() - started >= REMESH_BUDGET_MS ) break;
	}
	if( remeshQueue.size ) {
		// More to do: come back after a frame rather than continuing to hold
		// the thread.
		remeshTimer = setTimeout( flushRemeshQueue, 0 );
		if( remeshLogged < 8 ) {
			remeshLogged++;
			console.log( "[remesh] did", done, "sector(s),", remeshQueue.size, "queued" );
		}
	}
}
let remeshLogged = 0;

// The mesh layer table decides which mesher owns which voxel, and it arrives
// asynchronously. Anything meshed before it lands was meshed as cubes-only
// (see meshLayers.js), so re-mesh once -- through the same coalescing queue, so
// it joins whatever streaming is already in flight instead of competing with it.
meshLayersReady.then( ( loaded ) => {
	if( !loaded ) return;
	const cluster = db.world?.currentCluster || db.world?.cluster;
	const sectors = cluster?.SectorList || [];
	for( const s of sectors ) remeshSectorSoon( s );
	if( sectors.length )
		console.log( "[meshLayers] table loaded,", sectors.length, "sector(s) re-queued" );
} );

// Every sector whose own mesh depends on this one's contents: all 26, not 6.
//
// The isosurface meshes over an (N+2)^3 grid whose border ring is read from the
// ADJACENT SECTORS (see buildField), and that ring includes the EDGES and
// CORNERS of the cube -- so a sector's geometry depends on its 12 edge and 8
// corner neighbours as well as its 6 faces. Measured, on a throwaway cluster
// with the real buildField: filling the +x face neighbour changes only the face
// sample, filling the +x+y edge neighbour changes the edge sample, and the
// corner sample stays at vacuum until the +x+y+z sector exists.
//
// Not sector.near_sectors, which is declared `new Array(27)` -- it was meant to
// hold the whole neighbourhood -- but which createSector only ever fills six
// entries of, from NormalBasePosition. So the diagonals were not merely skipped
// here; there was nothing to walk.
// `at` narrows it to the neighbours ONE VOXEL can reach. Both of the reasons
// above are one voxel deep -- the cube mesher's culling looks at the single
// adjacent voxel, and the isosurface's border ring is one sample thick -- so a
// voxel changing in the middle of a sector reaches no neighbour at all, one on
// a face reaches 1, on an edge 3, in a corner 7. Without it every edit rebuilt
// 26 sectors that had not changed, and since attachSmoothMesh disposes the old
// mesh and builds a new one, those rebuilds are VISIBLE: a second surface
// update a moment after the stroke, the whole neighbourhood popping for
// nothing. Omit `at` and the full 26 come back, which is right for a sector
// that has just arrived -- all of its contents are new.
function* neighbourhood( sector, at ) {
	const cluster = sector.cluster;
	const { x, y, z } = sector.pos;
	const reaches = at ? ( d, v, N ) =>
		d === 0 || ( d < 0 ? v === 0 : v === N - 1 ) : () => true;
	for( let dz = -1; dz <= 1; dz++ ) {
		if( !reaches( dz, at?.z, cluster.sectorSizeZ ) ) continue;
		for( let dy = -1; dy <= 1; dy++ ) {
			if( !reaches( dy, at?.y, cluster.sectorSizeY ) ) continue;
			for( let dx = -1; dx <= 1; dx++ ) {
				if( !dx && !dy && !dz ) continue;
				if( !reaches( dx, at?.x, cluster.sectorSizeX ) ) continue;
				const near = cluster.getSector( x + dx, y + dy, z + dz, true );
				if( near ) yield near;
			}
		}
	}
}

// Rebuild ONE sector's meshes. Nothing else -- see remeshSector for the
// neighbours, which must not recurse or a single arrival would walk the world.
function rebuildOne( sector ) {
	try {
		const mesher = sector.cluster?.mesher;
		if( !mesher ) return;
		sector.Flag_Render_Dirty = true;

		// Face culling has to EXIST before it can be updated.
		// SectorUpdateFaceCulling writes straight into sector.data.FaceCulling,
		// which is null until initCulling allocates it -- and initCulling is
		// only called from inside MakeSectorRenderingData, i.e. after. For the
		// editor's hand-made sector that ordering was invisible, because
		// MakeSectorRenderingData had already run at startup. A sector arriving
		// from the network has never been meshed, so updating culling first
		// threw "Cannot set properties of null".
		if( !sector.data.FaceCulling ) {
			sector.culler = mesher.culler;
			mesher.initCulling( sector );
		}
		mesher.SectorUpdateFaceCulling( sector, true );
		mesher.MakeSectorRenderingData( sector );
		attachSectorMesh( sector );
		attachSmoothMesh( sector );
	} catch( err ) {
		console.log( "remesh failed:", err.message );
	}
}

// Rebuild a sector and everything that reads it.
//
// Neighbours matter for two separate reasons, and both are per-sector state
// baked at mesh time rather than anything consulted while drawing:
//   - the cube mesher hides faces that touch a solid neighbour, so changing
//     this sector changes which faces the neighbours draw;
//   - the isosurface reads the neighbours for its border ring, so a sector
//     meshed while a neighbour was still missing capped itself off at vacuum
//     and never heard that the neighbour arrived.
//
// That second one is the seam: streaming delivers sectors in nearest-first
// order, so a sector is routinely meshed before some of its neighbours exist,
// and the surfaces then curve away to their own boundaries instead of
// continuing into each other. Fixing only the faces left every EDGE and CORNER
// join wrong, permanently.
//
// The neighbours go through the coalescing queue rather than being rebuilt
// inline. Twenty-six synchronous rebuilds per arriving sector is exactly the
// burst that queue and its time budget exist to absorb, and during streaming
// the neighbours are usually about to arrive and be queued anyway -- the Set
// collapses the repeats.
// `at` is the voxel that changed, when the caller knows it (an edit does; a
// sector arriving from the network does not). See neighbourhood.
function remeshSector( sector, at ) {
	rebuildOne( sector );
	for( const near of neighbourhood( sector, at ) ) {
		// Never meshed means nothing is attached and nothing is stale; it will
		// be meshed when its own data lands.
		if( !near.solid_geometry ) continue;
		remeshSectorSoon( near );
	}
}

// Types we are already waiting on for a texture, so one slow type does not
// collect a handler per sector per retry.
const awaitingTexture = new Set();

// Sectors this client holds, so a sector pushed by the server (because another
// client edited it) can be matched to the one we already have. Keyed the same
// way the request map in remoteMethods.js is -- cluster id plus coordinates,
// because sector coordinates are cluster-local and every body has a 0,0,0.
const liveSectors = new Map();

function sectorKey( cid, x, y, z ) {
	return ( cid || "-" ) + ":" + x + "," + y + "," + z;
}

// ---- other players -------------------------------------------------------
//
// Each remote player is drawn as a single textured voxel cube, built the same
// way the inventory builds its items: a geometry buffer with makeVoxCube in it,
// meshed with the shared voxel material so it samples the texture atlas.

const PLAYER_VOXEL_TYPE = Number( globalThis.process?.env?.VOX_PLAYER_VOXEL ) || 200;

// makeVoxCube builds its corners at +/-size, so the cube spans 2*size. Sized
// against the world's own voxel scale rather than a constant: at the editor's
// voxelUnitSize of 0.1 a hardcoded 0.25 came out half a world unit across --
// five voxels wide, which read as enormous next to the blocks.
function playerCubeSize() {
	const unit = db.world.currentCluster?.voxelUnitSize
		|| Voxelarium.db?.world?.currentCluster?.voxelUnitSize || 0.1;
	return unit / 2;                 // one voxel across
}

// Remote players are drawn on a deliberate delay, so there is always a sample
// on BOTH sides of the moment being rendered and motion can be interpolated
// linearly between them -- constant speed, no easing.
//
// This has to exceed the update interval or playback runs off the end of the
// buffer and stalls until the next sample lands: that stall is what "advances
// quickly then pauses" looks like. Moves are sent about every 500ms (the
// db_delta gate in Voxelarium-Editor.js), so 600ms leaves a little headroom
// for jitter. Raising the send rate is the real lever on latency here; this
// only decides how much of it is spent waiting rather than guessing.
const PLAYER_INTERP_DELAY =
	Number( globalThis.process?.env?.VOX_INTERP_DELAY ) || 600;

// Samples kept per player. Only the pair bracketing the render time is used;
// the rest are headroom for out-of-order or bunched arrivals.
const PLAYER_SAMPLE_HISTORY = 8;

const otherPlayers = new Map();      // id -> { mesh, geometry }

// Offset from the SERVER's clock to ours, estimated once for the connection
// rather than once per player.
//
// Every presence message carries `st`, stamped by the server as it builds the
// message (see Pawn.presence). So all positions, from every player, are
// already expressed on one clock -- we only have to map that clock onto this
// machine's. Estimating per sender, as this used to, meant two remote players
// were each on their own timeline and could not be played back consistently
// against one another.
//
// The estimate is the SMALLEST (arrival - st) seen: the message that spent the
// least time in transit is the one least contaminated by queueing, which makes
// min a better estimator than an average. It only ever tightens.
const serverClock = { offset: null };

// Last position/facing broadcast, so a stationary camera does not emit a
// message every tick. See Db.animate().
const lastSent = { x:0, y:0, z:0, X:0, Y:0, Z:0 };
let everSent = false;

// Set while a sector is being created to receive a pushed sector, so
// createSector's "ask the server for my contents" hook stays quiet -- we
// already have those contents in hand.
let creatingFromPush = false;

// Streaming: how far the client asks the server to fill around it.
//
// This is where the horizon is, and the horizon is visible: the isosurface
// reads its border ring from the neighbouring sectors and falls back to vacuum
// when one is absent, so the outermost sectors CAP THEMSELVES and the edge of
// the streamed region is drawn as a flat wall. Those walls are not a meshing
// error -- measured on a live world, every pair of adjacent LOADED sectors
// produces bit-identical geometry on their shared plane -- they are simply
// where the data stops.
//
// At the default 3/2 the horizon is three sectors out, which with a 32-voxel
// sector at unit 0.1 is 9.6 world units, well inside a 90-degree view. The
// server caps the request at 8 (MAX_RANGE in server/pawn.mjs); a range of 5/4
// is about 3x the sectors of 3/2.
//
// Read from the QUERY STRING as well as the environment. The env form has
// never done anything in a browser -- there is no process.env there -- so in
// the only place this code actually runs these were unreachable constants.
const streamArg = ( name, env, dflt )=> {
	const q = globalThis.location?.search
		? new URLSearchParams( globalThis.location.search ).get( name ) : null;
	const n = Number( q ?? globalThis.process?.env?.[ env ] );
	return Number.isFinite( n ) && n > 0 ? Math.min( 8, Math.floor( n ) ) : dflt;
};
const STREAM_RANGE_H = streamArg( "rangeh", "VOX_RANGE_H", 3 );
const STREAM_RANGE_V = streamArg( "rangev", "VOX_RANGE_V", 2 );

// Level of detail: how many sectors out from the player get the DUAL mesher.
//
//   ?dual=0   off, everything is marching tetrahedra (the default)
//   ?dual=1   the 3x3x3 around the player
//   ?dual=2   5x5x5
//
// OFF, because A BAND CANNOT BE WATERTIGHT: the two meshers cannot share a
// sector boundary. Each tiles perfectly with itself -- two adjacent sectors
// give 0 boundary edges for MT2|MT2 and for dual|dual -- but MT2|dual gives
// 376 open edges either way round, and that is not a bookkeeping problem that
// ring ownership can fix. Looking at where the two open rims actually sit, on
// a join at world x=16: MT2's rim is a flat plane at x=16.5, while the dual's
// is a ragged curve from 15.503 to 16.181, with not one edge in common. They
// are in different places AND different shapes, because the two meshers put
// their vertices in different places along the same surface. There is nothing
// to zip together.
//
// So the band always has a visible seam at its outer edge, wherever that edge
// falls -- which is 1.5 sectors from the player at ?dual=1.
//
// ?dual=8 is the usable way to look at the dual on a world: with the stream
// range at 3 it covers every loaded sector, so there is no mixed boundary and
// the whole thing is watertight.
//
// What a band would have been for is cost: the same sector meshed both ways
// came out 53292 vertices for MT2 against 139248 for the dual, 2.6x. Worth
// paying where you are standing, not out at the horizon -- if the seam could
// be closed.
//
// The two surfaces do agree on WHERE the surface is, which is why the seam is
// surprising. Measured by evaluating the density field at each mesh's vertices
// -- a vertex on the surface reads 0 -- over a real sector: 0.0017 for MT2 and
// 0.0041 for the dual. They agree on the surface and disagree on how to sample
// it, and it is the sampling that has to match at a join.
const DUAL_RANGE = ( () => {
	const q = globalThis.location?.search
		? new URLSearchParams( globalThis.location.search ).get( "dual" ) : null;
	const n = Number( q ?? globalThis.process?.env?.VOX_DUAL_RANGE ?? 0 );
	return Number.isFinite( n ) && n > 0 ? Math.min( 8, Math.floor( n ) ) : 0;
} )();
if( DUAL_RANGE ) console.log( "[lod] dual marching tetrahedra within",
	DUAL_RANGE, "sector(s) of the player" );

// Which band a sector is in. Chebyshev distance, so the dual region is a tidy
// cube of sectors rather than a ragged ball.
//
// `lastNeed` is where the player is, in sector coordinates -- it is maintained
// by animate() for the streaming request and is exactly the same question, so
// there is no second copy of it to drift.
function useDualFor( sector ) {
	if( !DUAL_RANGE || lastNeed.x === null ) return false;
	if( !sector.cluster?.id ) return false;        // ephemeral: text, menus
	return Math.max( Math.abs( sector.pos.x - lastNeed.x ),
		Math.abs( sector.pos.y - lastNeed.y ),
		Math.abs( sector.pos.z - lastNeed.z ) ) <= DUAL_RANGE;
}

// The player moved into a new sector, so the bands moved with them. Re-mesh
// only the sectors that actually changed band; the rest are already right.
function refreshLod() {
	if( !DUAL_RANGE ) return;
	const cluster = db.world?.currentCluster;
	if( !cluster ) return;
	let changed = 0;
	for( const s of cluster.SectorList ) {
		if( !s.solid_geometry ) continue;          // never meshed; nothing to swap
		if( !!s.lodDual === useDualFor( s ) ) continue;
		remeshSectorSoon( s );
		changed++;
	}
	if( changed ) console.log( "[lod]", changed, "sector(s) changed band" );
}
const lastNeed = { x:null, y:null, z:null };

// Ask again on a slow repeat, not only when the player crosses into a new
// sector.
//
// Crossing was the ONLY trigger, and the server answers a `need` by walking the
// sphere and skipping everything it has already delivered -- so a sector that
// went missing (a generator batch that failed, a send onto a socket that had
// gone away) had nothing that would ever ask for it again. Stand still and the
// hole stays a hole for the whole session; the only cure was a reconnect, which
// clears the server's record of what it sent.
//
// A repeat is nearly free on both ends: the walk is a few hundred Set lookups
// for a client that already has everything, and the reply is empty. What it
// buys is that "still owed" is retried on its own, which is what makes a hole
// eventually fill in.
const NEED_REPEAT_MS = 5000;
let lastNeedAt = 0;

// Streaming counters: separates "nothing is arriving" from "everything
// arriving is empty" from "arriving but never meshed into the scene".
const pushStats = { total:0, filled:0, empty:0, meshed:0 };

// Scratch for building the orientation matrix, so a position update does not
// allocate.
const markerEye = new THREE.Vector3();
const markerTarget = new THREE.Vector3();

function playerMarker( id ) {
	let marker = otherPlayers.get( id );
	if( marker ) return marker;

	const shader = Voxelarium.geometryShader;
	const scene = Voxelarium.worldScene;
	const type = Voxelarium.Voxels.types[ PLAYER_VOXEL_TYPE ];
	// All three arrive asynchronously -- the scene and material when the editor
	// gets that far, the voxel type when it streams in. Returning null is fine;
	// the next position update will try again.
	if( !shader || !scene || !type ) return null;

	const geometry = Voxelarium.Settings.use_basic_material
		? Voxelarium.GeometryBasicBuffer()
		: Voxelarium.GeometryBuffer( { edgeColorOrder: "rgb" } );
	geometry.makeVoxCube( playerCubeSize(), type );

	const mesh = new THREE.Mesh( geometry.geometry, shader );
	mesh.frustumCulled = false;      // it is one cube; culling it costs more than drawing it
	mesh.matrixAutoUpdate = false;
	scene.add( mesh );

	// `samples` is a short history of positions stamped on the SERVER's clock;
	// tickPlayers() plays it back on a delay, interpolating linearly between
	// the two that bracket the render time. Mapping that clock onto ours is
	// serverClock's job, once for the connection rather than once per player.
	marker = { mesh, geometry,
		samples: [],
		cur: { x:0, y:0, z:0, fx:0, fy:0, fz:-1 },
		placed: false };
	otherPlayers.set( id, marker );
	console.log( "player", id, "appeared" );
	return marker;
}

// Players announced before we could draw them -- the marker needs the scene,
// the material and voxel type 200, and the type streams in like any other. A
// player who never moves would otherwise stay invisible forever, since nothing
// else would retry.
const pendingPlayers = new Map();

function updatePlayer( msg ) {
	const marker = playerMarker( msg.id );
	if( !marker ) {
		if( msg.pos ) { pendingPlayers.set( msg.id, msg ); hookTypeArrivals(); }
		return;
	}
	pendingPlayers.delete( msg.id );
	if( !msg.pos ) return;

	const now = Date.now();

	// Order on the SERVER's clock (`st`), not the sender's (`t`).
	//
	// `t` is the actor's own clock and is not comparable between players;
	// using it meant each marker carried its own offset estimate and two
	// remote players could not be placed consistently in time. `st` is one
	// reference for everyone, so a single offset serves them all.
	//
	// A server that sends no `st` (or announce(), which reports a stored
	// position rather than a move) falls back to arrival time, which is what
	// this did in effect before -- `t` was never forwarded, so `msg.t` was
	// always undefined and the offset was always 0.
	const sent = msg.st ?? now;
	if( msg.st !== undefined ) {
		const offset = now - msg.st;
		if( serverClock.offset === null || offset < serverClock.offset )
			serverClock.offset = offset;
	}

	const last = marker.samples[ marker.samples.length - 1 ];
	marker.samples.push( {
		t: sent,
		x: msg.pos.x, y: msg.pos.y, z: msg.pos.z,
		// Keep the previous facing when a message carries none, so the cube
		// does not snap to a default direction.
		fx: msg.rot?.x ?? last?.fx ?? 0,
		fy: msg.rot?.y ?? last?.fy ?? 0,
		fz: msg.rot?.z ?? last?.fz ?? -1,
	} );
	while( marker.samples.length > PLAYER_SAMPLE_HISTORY ) marker.samples.shift();

	// Throttled trace: proves updates are arriving and shows where the marker
	// is being put, which separates "not receiving" from "receiving but out of
	// view".
	if( !marker.lastTrace || now - marker.lastTrace > 2000 ) {
		marker.lastTrace = now;
		console.log( "player", msg.id, "->",
			msg.pos.x.toFixed(2)+","+msg.pos.y.toFixed(2)+","+msg.pos.z.toFixed(2),
			"| me at", Voxelarium.camera.matrix.origin.x.toFixed(2)+","
			+ Voxelarium.camera.matrix.origin.y.toFixed(2)+","
			+ Voxelarium.camera.matrix.origin.z.toFixed(2),
			"| samples", marker.samples.length );
	}

	// First sighting: draw it immediately rather than waiting out the
	// interpolation delay with an invisible cube at the origin.
	if( !marker.placed ) {
		marker.placed = true;
		const s = marker.samples[ 0 ];
		marker.cur.x = s.x; marker.cur.y = s.y; marker.cur.z = s.z;
		marker.cur.fx = s.fx; marker.cur.fy = s.fy; marker.cur.fz = s.fz;
		drawMarker( marker );
	}
}

function drawMarker( marker ) {
	const c = marker.cur;
	const m = marker.mesh.matrix;
	// lookAt sets only the rotation basis, so the translation is written after
	// -- the other order discards the position.
	markerEye.set( c.x, c.y, c.z );
	markerTarget.set( c.x + c.fx, c.y + c.fy, c.z + c.fz );
	m.lookAt( markerEye, markerTarget, THREE.Vector3Up );
	m.origin.set( c.x, c.y, c.z );
	marker.mesh.matrixWorldNeedsUpdate = true;
}

// Called every frame from the editor's loop. Eases each marker toward the last
// reported position instead of teleporting it twice a second.
//
// Exponential smoothing, NOT extrapolation: this always renders slightly
// behind where the other player actually is. Projecting forward from their
// velocity would remove that lag, but it needs a shared clock to know how stale
// a sample is -- see the note on updatePlayer.
// A function declaration, not `db.tickPlayers = ...`: `const db = new Db()` is
// near the bottom of this file, so assigning onto db up here would run in its
// temporal dead zone and throw on import. The class exposes it as a method.
function tickPlayerMarkers( delta ) {
	if( !otherPlayers.size ) return;
	const now = Date.now();

	for( const marker of otherPlayers.values() ) {
		if( !marker.placed || marker.samples.length === 0 ) continue;

		// The moment we are drawing: PLAYER_INTERP_DELAY in the past, expressed
		// on the SERVER's clock so it can be compared with sample timestamps.
		// One offset for the connection, so every marker is played back against
		// the same timeline -- see serverClock.
		const renderT = now - ( serverClock.offset || 0 ) - PLAYER_INTERP_DELAY;

		const s = marker.samples;
		let a = null, b = null;
		for( let i = s.length - 1; i > 0; i-- ) {
			if( s[ i - 1 ].t <= renderT && renderT <= s[ i ].t ) {
				a = s[ i - 1 ]; b = s[ i ];
				break;
			}
		}

		const c = marker.cur;
		if( a && b ) {
			// Linear between the bracketing pair: constant speed across the
			// gap, which is what makes motion read as travel rather than as
			// easing. The span is the sender's own interval, so network jitter
			// does not change the playback rate.
			const span = b.t - a.t;
			const f = span > 0 ? ( renderT - a.t ) / span : 1;
			c.x = a.x + ( b.x - a.x ) * f;
			c.y = a.y + ( b.y - a.y ) * f;
			c.z = a.z + ( b.z - a.z ) * f;
			c.fx = a.fx + ( b.fx - a.fx ) * f;
			c.fy = a.fy + ( b.fy - a.fy ) * f;
			c.fz = a.fz + ( b.fz - a.fz ) * f;
		} else {
			// No bracketing pair: either the buffer has not filled yet, or the
			// player stopped sending (standing still) and playback has run past
			// the newest sample. Hold the nearest end rather than guessing --
			// extrapolating here is what produces overshoot-and-snap.
			const edge = renderT <= s[ 0 ].t ? s[ 0 ] : s[ s.length - 1 ];
			c.x = edge.x; c.y = edge.y; c.z = edge.z;
			c.fx = edge.fx; c.fy = edge.fy; c.fz = edge.fz;
		}
		drawMarker( marker );
	}
}

function removePlayer( id ) {
	const marker = otherPlayers.get( id );
	if( !marker ) return;
	otherPlayers.delete( id );
	Voxelarium.worldScene?.remove( marker.mesh );
	marker.mesh.geometry?.dispose?.();
	console.log( "player", id, "left" );
}

function refreshTypeIndex() {
	// Rebuilt every call, deliberately.
	//
	// An earlier version cached it and only rebuilt when types.length changed.
	// That is not enough: voxels.js assigns `Voxelarium.Voxels.types[n] = eval(...)`
	// as each voxel loads, REPLACING entries at existing indices. Same length,
	// new object identities, stale map -- and a stale map means a lookup miss,
	// which this code writes out as Void. Silent data loss on save.
	//
	// It is a few hundred Map.set calls and only runs when a sector is stored,
	// so caching it bought nothing worth that risk.
	const types = Voxelarium.Voxels.types;
	const map = new Map();
	types.forEach( ( t, i ) => { if( t && !map.has( t ) ) map.set( t, i ); } );
	return map;
}

function sectorToBytes( sector ) {
	const d = sector?.data?.data;
	if( !d ) throw new Error( "sector has no voxel data to encode" );
	const map = refreshTypeIndex();
	const idx = new Uint16Array( d.length );
	const unmapped = new Map();
	let solid = 0;
	for( let n = 0; n < d.length; n++ ) {
		const t = d[ n ];
		const i = map.get( t );
		if( i === undefined && t && t !== Voxelarium.Voxels.types[ 0 ] ) {
			// A voxel with a real type that is NOT in the type table by object
			// identity. It would be written out as Void and the block would
			// vanish on the next load -- silent data loss, and invisible
			// because the local copy still looks right until you reload.
			const name = t.name || t.VoxelTypeName || "?";
			unmapped.set( name, ( unmapped.get( name ) || 0 ) + 1 );
		} else if( i ) solid++;
		idx[ n ] = i === undefined ? 0 : i;
	}
	if( unmapped.size )
		console.log( "ENCODE LOSS in sector",
			sector.pos.x+","+sector.pos.y+","+sector.pos.z, "->",
			[ ...unmapped ].map( ( [ n, c ] ) => n + " x" + c ).join( ", " ),
			"not in the type table; written as Void.",
			"table has", Voxelarium.Voxels.types.length, "entries" );
	else
		console.log( "encode sector", sector.pos.x+","+sector.pos.y+","+sector.pos.z,
			"-", solid, "solid voxels" );
	return encodeVoxels( idx );
}

// The density to persist, with "unset" resolved the same way the load path
// resolves a missing density block.
//
// sector.data.mass starts as a fill(0), and 0 means "nothing has been written
// here, derive it from the type" -- the isosurface reads it that way too. It
// must not be encoded literally: quantisation maps 0 to +0.004, a hair on the
// SOLID side, so an untouched void voxel would come back as rock.
function sectorDensity( sector ) {
	const mass = sector.data.mass, types = sector.data.data;
	const voidType = Voxelarium.Voxels.types[ 0 ];
	const out = new Float32Array( mass.length );
	for( let i = 0; i < mass.length; i++ ) {
		const m = mass[ i ];
		out[ i ] = m ? m : ( ( types[ i ] && types[ i ] !== voidType ) ? 1 : -1 );
	}
	return out;
}

function bytesToSector( sector, bytes, densBytes ) {
	const d = sector?.data?.data;
	if( !d ) { console.log( "sector arrived before its storage was allocated" ); return false; }
	const idx = decodeVoxels( bytes );
	const types = Voxelarium.Voxels.types;
	const n = Math.min( idx.length, d.length );
	if( idx.length !== d.length )
		console.log( "sector size mismatch: got", idx.length, "voxels, sector holds", d.length );
	// Decoding maps a global type INDEX back to the type OBJECT, and the type
	// table streams in asynchronously -- a sector can arrive before the types
	// it references. Count what actually resolved, because an unresolved type
	// silently becomes Void and a half-loaded one is solid to the raycast while
	// contributing no geometry to the mesh. Either shows up as "the raw voxels
	// and the mesh disagree" rather than as an error.
	const missing = new Map();
	const untextured = new Set();
	let solid = 0;
	for( let i = 0; i < n; i++ ) {
		const want = idx[ i ];
		const t = types[ want ];
		if( want && !t ) missing.set( want, ( missing.get( want ) || 0 ) + 1 );
		else if( want ) {
			solid++;
			// A type can exist without its texture yet. Voxels.add() fires
			// "new" while the .js file is being eval'd; the PNG is fetched
			// afterwards, and only then are t.image and textureCoords set. A
			// mesh built in that window has nothing to sample, which is why a
			// restored block appeared untextured until some later edit forced
			// a rebuild.
			if( !t.image ) untextured.add( t );
		}
		d[ i ] = t || types[ 0 ];
	}

	// Remesh again once each missing texture arrives. Each type fires its own
	// "load" after the atlas add (see voxels.js), which is the only signal that
	// textureCoords are usable.
	for( const t of untextured ) {
		if( awaitingTexture.has( t ) ) continue;
		awaitingTexture.add( t );
		t.on( "load", () => {
			awaitingTexture.delete( t );
			// Queued, not immediate: textures land in a burst and many sectors
			// want the same one.
			remeshSectorSoon( sector );
		} );
	}
	if( untextured.size )
		console.log( "sector", sector.pos.x+","+sector.pos.y+","+sector.pos.z,
			"has", untextured.size, "type(s) without a texture yet"
			+ " - will remesh when they arrive" );
	if( missing.size ) {
		// The sector references types that have not streamed in yet. Those
		// voxels are Void for now, which is a DISPLAY problem -- but if the
		// sector were saved in this state the Void would be written back and
		// the blocks destroyed for good. So remember the payload, re-apply it
		// as types arrive, and refuse to store until it resolves.
		// Announce the hold once, not on every retry -- this is re-entered each
		// time any voxel type loads, which is hundreds of times.
		if( !sector.unresolvedTypes )
			console.log( "sector", sector.pos.x+","+sector.pos.y+","+sector.pos.z,
				"references types not loaded yet ->", [ ...missing ]
					.map( ( [ t, c ] ) => t + " x" + c ).join( ", " ),
				"- holding for retry, saving disabled for this sector" );
		sector.unresolvedTypes = true;
		deferredSectors.set( sector, { bytes, dens: densBytes } );
		hookTypeArrivals();
	} else if( sector.unresolvedTypes ) {
		sector.unresolvedTypes = false;
		console.log( "sector", sector.pos.x+","+sector.pos.y+","+sector.pos.z,
			"fully resolved; saving re-enabled" );
	}
	// Rebuild the mesh. Setting Flag_Render_Dirty is NOT enough: nothing polls
	// it. Meshing is imperative in this engine -- MakeSectorRenderingData is
	// called explicitly at startup (Voxelarium-Editor.js) and on each edit
	// (gameMouse.js), and nowhere else. A sector filled from the network
	// therefore kept whatever mesh it had, which is why the cursor could pick
	// solid voxels in empty-looking space and why right-clicking "revealed"
	// blocks: the edit path called the mesher for us.
	//
	// This is the same sequence Sector.decode() uses after replacing data
	// wholesale, face culling included -- culling is not recomputed per frame,
	// it is recomputed by whoever replaces the voxels.
	// Signed density into data.mass, which is the field the isosurface meshes.
	// Without it every voxel reads as a full +1 and the surface can only land
	// on cell boundaries -- a correct isosurface over a binary field still
	// produces block planes.
	if( densBytes ) {
		try { decodeDensity( densBytes, sector.data.mass ); }
		catch( err ) { console.log( "density decode failed:", err.message ); }
	} else {
		// No density in the payload (a sector stored before density existed):
		// DERIVE it from the types rather than leaving whatever was there.
		//
		// Leaving it stale is not neutral. These sectors are decoded over a
		// placeholder fill that set mass to 1 everywhere, so voxels that
		// decode to Void would keep mass +1 -- and buildField trusts the sign
		// over the type, so the sector reads as entirely solid, has no zero
		// crossing anywhere, and meshes to nothing at all.
		const mass = sector.data.mass;
		for( let i = 0; i < n; i++ )
			mass[ i ] = ( d[ i ] && d[ i ] !== types[ 0 ] ) ? 1 : -1;
	}

	remeshSector( sector );
	return true;
}

// ?user=<name> -- sign in as a named guest.
//
// A pawn is resolved by the ident in the connect URL: the server looks it up in
// storage and reclaims it, or mints a new pawn when it has never seen it. The
// ident is normally the id this client was given on its first ever connect, kept
// in localStorage -- which is per ORIGIN, so two tabs of the same page are the
// same player and there is no way to be two players on one machine. That is most
// of what testing multiplayer means.
//
// A name here does two things: it is the ident offered for a first connect, so
// the server makes a pawn for it, and it keys the slot that pawn's id is stored
// under -- so ?user=alice and ?user=bob are two identities in one browser, each
// as persistent as the default one, and neither disturbs it.
//
// It is a NAME, not a credential. It says who to be, not that you are allowed to
// be them; the login service still decides what a connection may do.
const guestName = ( () => {
	const search = globalThis.location?.search || "";
	const who = new URLSearchParams( search ).get( "user" );
	// Keep it to something safe in a URL path -- it is spliced into one.
	return who && /^[A-Za-z0-9_-]{1,32}$/.test( who ) ? who : null;
} )();
const playerSlot = guestName ? "playerId:" + guestName : "playerId";

const l = {
	playerId : localStorage.getItem( playerSlot ),
	serviceId : null,
	requiredLoad : 0,
}

function makeSocket( addr, protocol ) {
	console.log( "server:", addr );
	try {
	const ws = new WS( addr, protocol
			,{
				perMessageDeflate: false,
				//ca : config.caRoot
			}
		);
	return ws;
	}catch(err) {
		console.log( "Is this errror?", err );
	}
}

class Db  {
	websocket = null;
	onComplete = null;
	connected = false;
	events = {};
	on(a,b){
		if( "function" === typeof b ) {
			events[a] = b;
		} else {
			events[a](b);
		}
	}
	// Called every frame; eases remote player markers toward their last
	// reported position.
	tickPlayers( delta ) { tickPlayerMarkers( delta ); }

	// Called about twice a second from the editor's frame loop.
	//
	// This is the LIVE animate. There is another `db.animate = function()`
	// further down the file that looks like the implementation -- it sits
	// inside a /* */ block opening at line 756 and is never evaluated, so
	// assigning the behaviour there did nothing and no position was ever sent.
	// (The dead `loadWorld( cb )` call around line 333 is in the same
	// situation.) Put live behaviour in the class.
	animate() {
		const m = Voxelarium.camera?.matrix;
		if( !m || !db.world.id || !db.websocket?.send ) return;

		const o = m.origin;
		const fwd = m.forward;
		// `everSent` rather than NaN sentinels: `Math.abs(x - NaN) > eps` is
		// always false, so a NaN-initialised comparison never fires the first
		// update and remote players sit at their last stored position.
		const moved = !everSent
			|| Math.abs( o.x - lastSent.x ) > 0.001
			|| Math.abs( o.y - lastSent.y ) > 0.001
			|| Math.abs( o.z - lastSent.z ) > 0.001
			|| Math.abs( fwd.x - lastSent.X ) > 0.001
			|| Math.abs( fwd.y - lastSent.Y ) > 0.001
			|| Math.abs( fwd.z - lastSent.Z ) > 0.001;

		if( moved ) {
			everSent = true;
			lastSent.x = o.x; lastSent.y = o.y; lastSent.z = o.z;
			lastSent.X = fwd.x; lastSent.Y = fwd.y; lastSent.Z = fwd.z;
			// `t` is stamped where the move ORIGINATED. Receivers use the gaps
			// between these to get the true interval between samples -- using
			// local arrival times instead folds network jitter into the
			// playback speed, which is visible as uneven motion.
			db.websocket.send( { op:"move", t:Date.now(),
				pos:{ x:o.x, y:o.y, z:o.z },
				rot:{ x:fwd.x, y:fwd.y, z:fwd.z } } );
		}
		// Ask for sectors around us when we cross into a new one. The server
		// owns the nearest-first order and the record of what we already have,
		// so this says only where and how far -- never which sectors.
		const cluster = db.world.currentCluster;
		if( cluster && cluster.id ) {
			const size = cluster.sectorSizeX;
			const unit = cluster.voxelUnitSize || 1;
			// Position in VOXELS, which is what the server divides by sector
			// size -- m.origin is in world units.
			const sx = Math.floor( ( o.x / unit ) / size );
			const sy = Math.floor( ( o.y / unit ) / size );
			const sz = Math.floor( ( o.z / unit ) / size );
			const now = Date.now();
			const crossed = sx !== lastNeed.x || sy !== lastNeed.y || sz !== lastNeed.z;
			if( crossed || now - lastNeedAt >= NEED_REPEAT_MS ) {
				lastNeed.x = sx; lastNeed.y = sy; lastNeed.z = sz;
				lastNeedAt = now;
				db.websocket.send( { op:"need", wid:db.world.id, cid:cluster.id,
					size, rangeH:STREAM_RANGE_H, rangeV:STREAM_RANGE_V,
					pos:{ x:o.x / unit, y:o.y / unit, z:o.z / unit } } );
				// Only the crossings are worth a line; the repeats are a
				// heartbeat and would bury the log.
				if( crossed ) {
					console.log( "-> need sectors around", sx+","+sy+","+sz,
						"range", STREAM_RANGE_H+"/"+STREAM_RANGE_V );
					// The detail bands are anchored to the player, so they move
					// with them. lastNeed was updated just above, so this reads
					// the new centre.
					refreshLod();
				}
			}
		}

		// `forward` hands back a pooled vector; release it.
		if( fwd?.delete ) fwd.delete();
	}
	player = {
		positionUpdate : false,
	        name: "Player One",
		
		setName(name) {
                	db.websocket.setName( name );
                }
                , events_ : {}
		, on(event,arg) {
			if( "function" === typeof arg ) {
				if( event in this.events_ ) {
					this.events_[event].push( arg );
				}else {
					this.events_[event] = [arg];
				}
			} else {
				if( event in this.events_ ) {
					this.events_[event].forEach( cb=>cb(arg) );
				}
			}
		}
	}
	world = {
        id : null,
		currentCluster : null,
		set cluster(val) {
			db.world.currentCluster = val;
		},
        // cb/required are optional. init() calls this WITHOUT them and starts
        // the voxel-type load itself, so the two run in parallel: a world id is
        // not needed to load voxel types, and putting a network round trip in
        // front of them delays every callback the editor's setup hangs off.
        loadWorld( id,cb,required ) {
            return db.websocket.loadWorld(id).then( (world)=>{
                db.world.id = world.id;
                console.log( "world:", world.id, world.type, "seed", world.seed,
                    world.types ? ( "types " + world.types.join( "," ) ) : "" );
                // Everything created while we had no world id is waiting.
                const waiting = db.world.pendingSectors.splice( 0 );
                if( waiting.length )
                    console.log( "requesting", waiting.length, "sectors held during startup" );
                for( const sector of waiting ) db.world.loadSector( sector );
                if( cb ) initialVoxelTypeLoad(cb,required)
                return world;
            }).catch( (err)=>{
                // Used to assign the rejection value to db.world.id, which left
                // an Error object posing as a world id and made every later
                // load/store quietly address a world that cannot exist. Carry
                // on without a world instead -- the editor still runs, it just
                // has nothing to persist to.
                console.log( "no world available:", err?.message || err,
                    "- sectors will not load or save this session" );
                db.world.id = null;
                // Nothing will ever load these; drop them rather than leak a
                // reference to every sector the session creates.
                db.world.pendingSectors.length = 0;
                if( cb ) initialVoxelTypeLoad(cb,required)
                return null;
            })
        },
		// The worlds this server offers, for a chooser. Resolves to [] rather
		// than rejecting when there is no socket yet, so a caller can render an
		// empty list instead of handling two kinds of nothing.
		listWorlds() {
			if( !db.websocket?.listWorlds ) return Promise.resolve( [] );
			return db.websocket.listWorlds().catch( ( err )=>{
				console.log( "could not list worlds:", err?.message || err );
				return [];
			} );
		},
		// Make a world and move into it. Same shape as loadWorld, including
		// draining pendingSectors, because it is a loadWorld underneath.
		createWorld( name, type ) {
			if( !db.websocket?.createWorld )
				return Promise.reject( new Error( "not connected" ) );
			return db.websocket.createWorld( name, type ).then( ( world )=>{
				db.world.id = world.id;
				console.log( "created world:", world.id, world.type, "seed", world.seed );
				const waiting = db.world.pendingSectors.splice( 0 );
				for( const sector of waiting ) db.world.loadSector( sector );
				return world;
			} );
		},
		// Sectors requested before the world id arrives. The cluster is built
		// during startup, well before loadWorld resolves, so without this every
		// sector created in that window would be dropped and stay empty for the
		// life of the session -- and those are exactly the sectors around the
		// player's spawn.
		pendingSectors : [],

		// A sector pushed by the server after someone else edited it. Nothing
		// here asked for it, so it is matched against the sectors we hold.
		applySectorPush( msg ) {
			if( !msg?.data || !msg.pos ) return;
			const { x, y, z } = msg.pos;
			let sector = liveSectors.get( sectorKey( msg.cid, x, y, z ) );

			if( !sector ) {
				// Streaming: the server is sending a sector we have never
				// visited, so it has to be CREATED, not just filled. (Edits
				// pushed from another client always name a sector we already
				// hold; streaming is what makes this branch necessary.)
				const cluster = db.world.currentCluster;
				if( !cluster ) return;
				if( msg.cid && cluster.id !== msg.cid ) return;

				// getSector creates on demand -- and createSector asks the
				// server for contents, which we already have in hand. Suppress
				// that or every streamed sector immediately requests itself.
				creatingFromPush = true;
				try { sector = cluster.getSector( x, y, z ); }
				finally { creatingFromPush = false; }
				if( !sector ) return;
				liveSectors.set( sectorKey( msg.cid, x, y, z ), sector );
			}

			pushStats.total++;
			if( msg.empty ) pushStats.empty++;
			else pushStats.filled++;
			if( pushStats.total % 20 === 1 )
				console.log( "<~ sectors in:", pushStats.total,
					"(" + pushStats.filled + " with content,",
					pushStats.empty + " empty), meshes attached:",
					pushStats.meshed );

			// An empty (uniform) sector still has to be created so the cluster
			// knows the space is accounted for, but there is nothing to unpack
			// and nothing to mesh.
			if( msg.empty ) return;
			bytesToSector( sector, msg.data, msg.dens );
		},

		loadSector( into ) {
			// Created in response to a pushed sector whose contents we already
			// have -- asking for it back would double every streamed sector.
			if( creatingFromPush ) return Promise.resolve( into );
			if( !db.websocket?.loadSector ) return Promise.resolve( into );
			liveSectors.set( sectorKey( into.cluster?.id,
				into.pos.x, into.pos.y, into.pos.z ), into );
			if( !db.world.id ) {
				db.world.pendingSectors.push( into );
				return Promise.resolve( into );
			}
			const pos = { x:into.pos.x, y:into.pos.y, z:into.pos.z };
			// The cluster id and its sector dimensions both travel. Sector
			// coordinates are cluster-LOCAL, so every body has a sector at
			// 0,0,0 and a key without the cluster would collide across bodies.
			// Dimensions travel because they are per-cluster too -- a text
			// cluster is 8x8x1, the editor's world cluster is 32x32x32 -- so
			// the generator cannot assume a size.
			const cid = into.cluster?.id || null;
			const size = into.cluster?.sectorSizeX;
			// Only a generated cluster gets generator content on a miss.
			const generated = !!into.cluster?.generated;
			console.log( "-> load sector", pos.x+","+pos.y+","+pos.z,
				"cid", cid, "size", size, "gen", generated );
			return db.websocket.loadSector( db.world.id, pos, cid, size, generated ).then( (msg)=>{
				console.log( "<- sector", pos.x+","+pos.y+","+pos.z,
					msg.error ? ("error: "+msg.error)
						: ( (msg.empty?"empty":(msg.data?.length+"B")) + (msg.modified?" stored":" generated") ) );
				// `empty` means a uniform sector -- nothing to unpack, and the
				// mesher has nothing to do with it either.
				if( msg.data && !msg.empty ) bytesToSector( into, msg.data, msg.dens );
				return into;
			}).catch( (err)=>{
				console.log( "sector", pos.x+","+pos.y+","+pos.z,
					"did not load:", err?.message || err );
				return into;
			});
		},
		storeSector( sector ) {
			if( !db.world.id ) {
				console.log( "not saving sector: no world assigned yet" );
				return;
			}
			// Both of these used to return in silence, which is how "the edit
			// did not save and nothing said why" happens. They are legitimate
			// -- a socket that has not shipped its methods yet, a cluster with
			// no identity to file a sector under -- but they are not nothing.
			if( !db.websocket?.storeSector ) {
				console.log( "not saving sector: socket has no storeSector yet" );
				return;
			}
			if( !sector.cluster?.id ) {
				console.log( "not saving sector",
					sector.pos.x+","+sector.pos.y+","+sector.pos.z,
					"- its cluster has no id (ephemeral), nothing to persist" );
				return;
			}
			if( sector.unresolvedTypes ) {
				// Saving now would write Void over voxels whose types simply
				// have not downloaded yet -- destroying blocks that are safely
				// on disk. Refuse until the retry path resolves them.
				console.log( "NOT saving sector",
					sector.pos.x+","+sector.pos.y+","+sector.pos.z,
					"- still waiting on voxel types; your edit is not persisted" );
				return;
			}
			console.log( "-> store sector",
				sector.pos.x+","+sector.pos.y+","+sector.pos.z,
				"cid", sector.cluster.id );
			try {
				db.websocket.storeSector( db.world.id,
					{ x:sector.pos.x, y:sector.pos.y, z:sector.pos.z },
					sectorToBytes( sector ), sector.GeneratorVersion,
					sector.cluster.id, encodeDensity( sectorDensity( sector ) ) );
			} catch( err ) {
				console.log( "could not encode sector for storage:", err.message );
			}
		},
		voxelInfo: null
	}

	constructor() {
		// Do NOT reset playerId here. `l.playerId` is read from localStorage at
		// module load (see the top of this file), and this used to overwrite it
		// with the string "none" before connect() ever ran -- so a perfectly
		// good stored id became a literal "none" in the connect URL, the server
		// looked up a pawn called "none", missed, and minted a new one. The
		// identity was being persisted correctly the whole time and thrown away
		// microseconds later.
		if( this.websocket ) {
			this.connect( this.websocket );
		}
	}
	connect(  info ) {
		console.log( "can use info?", info );
		const addr = location.hostname;//(info.svc.addr.addr[0].family === "IPv4")?info.svc.addr.addr[0].address:"["+info.asvc.addr.addr[0].address+"]"

		// The server reads everything after '~' and uses it as an object-storage
		// id: `l.storage.get( ws.url.split("~")[1] )` in server/db.mjs. So this
		// slot has to carry OUR PAWN ID, not the login service key that used to
		// go here -- a service key is a fresh per-session value, so the lookup
		// always missed and createPawn ran every single connect. That is why a
		// new world appeared each launch, and why server.os filled with pawns.
		//
		// playerId is written to localStorage from the server's init reply (see
		// handleMessage below), so the first ever connect sends the service key,
		// gets an id back, and every connect after that reclaims the same pawn.
		// "none" was the placeholder this file used to assign over the stored
		// id; reject it explicitly so a localStorage file already holding it
		// cannot keep asking the server for a pawn by that name.
		const known = ( l.playerId && l.playerId !== "none" ) ? l.playerId : null;
		// A guest name stands in for the service key on a FIRST connect, so the
		// server mints a pawn for it instead of for whoever the service says we
		// are. Once that pawn has an id, the id is what reclaims it.
		const ident = known || guestName || info.svc.key[1];
		const url = (location.protocol==="https:"?"wss://":"ws://") + addr + ":"
			+ info.svc.addr.port + "/" + info.svc.key[0] + '/~' + ident;
		console.log( "connecting as", known ? "known pawn " + ident : "new player" );
		const ws = this.websocket = makeSocket( url, "VOXDB" );
		this.player.name = info.name;
		l.serviceId = info.svc.key;
		if( ws ) {
			ws.onmessage = this.handleMessage.bind(this);
			ws.onopen = this.onOpen.bind(this);
			ws.onerror = (err)=>{
				console.log( "ERROR (connection failure usually)?", err );
				this.connected = true;
				this.player.on("name", this.player.name = "No Server..." );
					if( this.onComplete ) {
						this.onComplete();
					}			
			};
			ws.onclose = this.onClose.bind(this);
		}
	}
	onOpen() {
		//this.send( {op:"init", sid:l.serviceId } );
	}
	onClose(code,reason) {
		const _code = sack?code:code.code;
		const _reason = sack?reason:code.reason;
		console.log( "Websocket closed. Code:", _code, "Reason:", _reason );
		//this.send( {op:"init", sid:l.serviceId } );
	}
	init(cb,required) {
		if( required ) l.requiredLoad = required;
		// Ask for a world before loading voxel types. This used to call
		// initialVoxelTypeLoad directly, so db.world.loadWorld never ran at all
		// and db.world.id stayed null for the whole session -- which is why
		// editing a voxel sent {op:"store", wid:null} and the server answered
		// "missing world id". (The one live-looking loadWorld call further down
		// this file sits inside a /* */ block that opens at line 313.)
		//
		// Passing null lets the server decide: it reuses the world already on
		// the pawn, and only creates one if the pawn has never had any.
		//
		// Deliberately NOT awaited. An earlier version chained the voxel load
		// behind this request, which put a round trip in front of every
		// callback the editor's setup depends on. The world id is only needed
		// when a sector is loaded or stored, which is far later than this.
		// VOX_WORLD joins a specific world instead of whichever one the pawn
		// last used. Needed to put two different pawns in the same world --
		// without it a fresh pawn is always given a brand new one -- and it is
		// the mechanism a world selector or a portal would use.
		const joinWorld = globalThis.process?.env?.VOX_WORLD || null;
		if( joinWorld ) console.log( "joining world", joinWorld );

		const start = ()=>{
			db.world.loadWorld( joinWorld );
			initialVoxelTypeLoad(cb,required);
		};
		if( this.connected )
			start();
		else
			this.onComplete = start;
	}
	send( msg_ ) {
		const msg = JSOX.stringify( msg_ );
		this.websocket.send( msg );		
	}
	handleMessage( evt ) {	
		const msg = JSOX.parse( sack?evt:evt.data );
		if( msg.op === "init" ) {
			l.playerId = msg.id;
			localStorage.setItem( playerSlot, msg.id );
				if( "name" in msg )
					this.player.on( "name", this.player.name = msg.name );
				try {
				var f = new Function( "JSON", "localStorage", msg.code );
				f.call( this.websocket, JSOX, localStorage );
				// remoteMethods.js is eval'd with only JSOX and localStorage in
				// scope, so it cannot reach Voxelarium. Hand it a hook for
				// sectors the server pushes at us when another client in this
				// world makes an edit.
				this.websocket.onSectorPush = ( msg )=>db.world.applySectorPush( msg );
				this.websocket.onPlayer = ( msg )=>{
					if( msg.op === "playerGone" ) removePlayer( msg.id );
					else updatePlayer( msg );
				};
				// A named guest wears its name, so the other players see who
				// it is rather than whatever the service calls everyone.
				//
				// After the eval above, not before: setName goes through
				// db.websocket.setName, which this very line of code is what
				// installs.
				if( guestName && msg.name !== guestName ) {
					this.player.setName( guestName );
					// setName only TELLS the server; the local name is set from
					// the init reply and nothing echoes the change back, so
					// without this the guest shows its old name to itself.
					this.player.on( "name", this.player.name = guestName );
				}
				console.log( "Call oncomplete:", this.onComplete );
				this.connected = true;
				if( this.onComplete ) {
					this.onComplete();
					this.onComplete = null;
				}
			} catch( err ) {
				console.log( "Function compilation error:", err,"\n", msg.code );
			}		
		} else if( msg.op === "ident" ) {
			l.name = msg.name;
			db.on("name");
		} else if( msg.op === "refresh" ) {
			// Handled HERE rather than falling through to remoteMethods.js --
			// that is code the server generates, and a dev command should not
			// need a round trip through it.
			refreshAll();
		} else {
			// Was db.pawn.handleMessage -- but the client Db has no `pawn`, so
			// every message that was not init/ident died here with a TypeError.
			// The handler is the one remoteMethods.js installs on the socket at
			// init (it assigns this.handleMessage, with `this` bound to the
			// websocket), which is what the commented-out line beneath always
			// said. Sector and world replies both arrive through here.
			if( db.websocket && db.websocket.handleMessage )
				db.websocket.handleMessage( msg );
			else
				console.log( "no socket handler installed yet for:", msg.op );
		}
	}
	
	
}
const db = new Db();

Voxelarium.db = db;

// One entry point for "this sector's voxels changed". Exposed because the edit
// path (three.js/gameMouse.js) used to inline its own sequence --
// SectorUpdateFaceCulling then MakeSectorRenderingData -- which had two
// problems: it crashed on a sector whose FaceCulling had never been allocated
// (culling is initialised inside MakeSectorRenderingData, i.e. after), and it
// knew nothing about the isosurface, so edits never rebuilt the smooth mesh.
Voxelarium.remeshSector = remeshSector;

export {db};










// Adopt the voxel types a stored world carries.
//
// NOTE: nothing calls this. initialVoxelTypeLoad below assigns
// `db.world.voxelInfo` a plain object (see the field's declaration in db.world),
// and a plain object has no .path(), so this would throw on its first line if it
// ever ran -- it is a leftover of the gun-backed design, and
// src/voxelarium.gun.db.js still calls its copy. Kept and kept in step with the
// format, because it is the only description of how a client would take on a
// world's own types rather than its local ones.
function loadVoxels(cb, val){
	// Counted, not scanned: `val.voxelTypeCount` describes the stored set, while
	// what has to be waited for is the textures still decoding. The old version
	// mixed the two -- it decremented the count twice on the textured path and
	// once more after the walk -- so cb() fired partway through the load, which
	// on this path means "the world is ready" with types still missing.
	let pending = 1;                       // the walk itself; released at the end
	const done = () => { if( !--pending ) cb(); };

	db.world.voxelInfo.path( "voxelTypes" ).map().on( (data,field)=>{
		if( Voxelarium.Voxels.types[Number(field)] ) return;   // already have it locally
		const t = unpackVoxelType( data );
		if( !t ) return;
		pending++;
		attachWireTexture( t, done );      // always calls back exactly once
	});
	done();
}


function initialVoxelTypeLoad(cb,required) {
    console.log( "Loading initial voxels...")
    Voxelarium.Voxels.load( 254, ()=>{
        // Declarative: id, title, attributes, texture. See src/voxelWire.js for
        // why the source-code form had to go -- and note it had to go NOW
        // regardless of taste, because the loader imports the type files as
        // modules instead of fetching their text, so `codeData` is always null
        // and this would have shipped `code: null` to every client.
        db.world.voxelInfo = packVoxelTypes( Voxelarium.Voxels.types );
        cb();
    }, required );
}


function doDefaultInit( data ) {
    if( !db.player.id ) {
        console.log( "do default init... pick a player ID and give him an initial world_id")

        db.player.id = new Date().getTime();
        db.player.world_id = 0;

        console.log( "put local.id=player.id")

        db.player.local.path("id").put( db.player.id )

        console.log( "put local.world_id=player.world_id")

        db.player.local.path("world_id").put( db.player.world_id )

        console.log( "done putting world_id")
    }else {
        console.log( "skipped redundant init")
    }
    // the val() in init will fire here; so global gets initialized in normal path...
}

function doDefaultInitTrigger() {
    console.log( "put init=true")
	  db.player.local.path( "init" ).put( true );
    console.log( "local put init has finished for inital Db Kick;" );
}

function doDefaultGlobalInitTrigger() {
    console.log( " kick global?")
    db.player.global.path( "init" ).put( true );
    console.log( "global put init has finished for inital Db Kick")

}

function playerConnect( val, field ) {
  //console.log( "player has connected", val, field );
}
/*


var defaultTimeout;
var defaultGlobalTimeout;
db.init = function( cb ) {
    // defaultTimeout = setTimeout( doDefaultInitTrigger, 250 );
    db.player.local.path("id").not( doDefaultInit ).val( (data)=>{
        console.log( "value is ", data)
        //clearTimeout( defaultTimeout );
        db.player.id = data;
        db.globalDb.path( "player" ).map( playerConnect );
        db.player.global = db.globalDb.path( "player" ).path( data );
        console.log( "going to request world_id...")
        db.player.local.path("world_id").val( (data)=> {
            console.log( "received world_id", data)
          db.player.world_id = data;
          db.world.db = db.globalDb.path( "world" ).path( db.player.world_id );
          db.player.global.map().val( playerConnect );
          db.player.global.path("position").on( playerPositionChange );
          loadWorld( cb );
        } );
        console.log( "requested world id - done with val callback")
    })
    //db.player.local.path("id").put( new Date().getTime() )
}

// Called from the editor's frame loop about twice a second.
//
// Sends our position when it has actually moved, so other clients can draw a
// marker for us. The threshold matters: without it this writes a message every
// half second forever, for a camera standing still.
// `everSent` rather than sentinel values: initialising these to NaN and
// comparing with `Math.abs(x - NaN) > threshold` is always FALSE, so the first
// update never fired and remote players stayed at the pawn's stored position
// until someone happened to move.
const lastSent = { x:0, y:0, z:0, X:0, Y:0, Z:0 };
let everSent = false;

let animateLogged = false;
db.animate = function() {
    const m = Voxelarium.camera?.matrix;
    if( !animateLogged ) {
        animateLogged = true;
        console.log( "[animate] first tick: matrix=", !!m,
            "world=", db.world.id, "send=", typeof db.websocket?.send );
    }
    if( !m || !db.world.id || !db.websocket?.send ) return;

    const o = m.origin;
    const fwd = m.forward;
    const moved = !everSent
               || Math.abs( o.x - lastSent.x ) > 0.001
               || Math.abs( o.y - lastSent.y ) > 0.001
               || Math.abs( o.z - lastSent.z ) > 0.001
               || Math.abs( fwd.x - lastSent.X ) > 0.001
               || Math.abs( fwd.y - lastSent.Y ) > 0.001
               || Math.abs( fwd.z - lastSent.Z ) > 0.001;

    if( moved ) {
        everSent = true;
        lastSent.x = o.x; lastSent.y = o.y; lastSent.z = o.z;
        lastSent.X = fwd.x; lastSent.Y = fwd.y; lastSent.Z = fwd.z;
        // `t` is this machine's clock: when the move was made. The server
        // keeps it as sent and adds its own `st` when it forwards -- see the
        // synchronisation convention on Pawn.presence.
        db.websocket.send( { op:"move", t:Date.now(),
            pos:{ x:o.x, y:o.y, z:o.z },
            rot:{ x:fwd.x, y:fwd.y, z:fwd.z } } );
    }
    // `forward` hands back a pooled vector; release it, as voxel_inventory.js
    // does.
    if( fwd?.delete ) fwd.delete();
};

db.animateOld = function() {
    //db.player.put( {position:Voxelarium.camera.position} )
    if( !db.player.global )
        return;
    var m = Voxelarium.camera.matrix;
    var oldq = db.player._quat
    var newq = db.player.quat.setFromRotationMatrix( m );
    var oldo = db.player._origin
    var newo = db.player.origin.copy( m.origin );


    if( oldq.x !== newq.x ||
        oldq.y !== newq.y ||
        oldq.z !== newq.z ||
        oldq.w !== newq.w ||
        oldo.x !== newo.x ||
        oldo.y !== newo.y ||
        oldo.z !== newo.z )
    {
        var a = ( oldo.x - newo.x );
        var b = ( oldo.y - newo.y );
        var c = ( oldo.z - newo.z );

        var d = ( oldq.x - newq.x );
        var e = ( oldq.y - newq.y );
        var f = ( oldq.z - newq.z );
        var g = ( oldq.w - newq.w );
        //console.log( `a is ${a*a+b*b+c*c}  b is ${d*d+e*e+f*f+g*g}`)
        if( ( a*a+b*b+c*c > 0.001 )
            ||( d*d+e*e+f*f+g*g > 0.001 ) )
        {
            var pos_msg = {qx:newq.x,qy:newq.y,qz:newq.z,qw:newq.w
                            ,ox:m.origin.x,oy:m.origin.y,oz:m.origin.z}
            //console.log( "put", pos_msg )
            //db.player.local.path( "position").put( pos_msg )
            db.player.global.path( "position").put( pos_msg )
            oldq.copy( newq );
            oldo.copy( newo );
        }
    }
}


function storeSector( sector ) {
    if( !db.world.cluster )
      db.world.cluster = sector.cluster;
    addListener( sector );
    //console.log( "put sector update " )
    var string;
      this.db.path(getPath(sector)).put( string = sector.stringify() );
      console.log( "put-ed sector update ", string )
}

function loadSector( sector ) {
      addListener( sector );
      //this.db.path(getPath(sector)).on( cb );
}

//gun.get( `org.d3x0r.voxelarium.universe.${universe}.player.${self}`)

	

*/