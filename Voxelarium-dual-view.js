import {Voxelarium} from "./src/Voxelarium.core.js"

// Library entry for index2-dual-view.html -- the relativity demo.
//
// A cut-down Voxelarium.js for a page that must run from a PLAIN STATIC SERVER:
//   - no world service: src/Voxelarium-local.db.js answers init() locally and
//     the page builds its own world (Voxelarium-Editor-dual-view.js);
//   - no world voxel types: src/dualViewVoxels.js registers a small rigid set,
//     so nothing is fetched but code;
//   - no post-processing: two cameras into two viewports, drawn directly.
// It shares everything else with the main editor, which is why it was able to
// rot: this copy was still building a WebGLRenderer and the old EffectComposer
// chain after the rest moved to WebGPURenderer.

const readies = [];
Voxelarium.onready = function(cb) {
	readies.push(cb);
}

globalThis.Voxelarium = window.Voxelarium = Voxelarium;
Object.assign( Voxelarium, { VERSION : "0.0.1",
	  Settings : {
	     VR : false,
	     AltSpace : false,
	     // false: the Lorentz material IS the page. (This defaulted to true and
	     // relied on the page's updateVoxelariumSettings() to turn it off, but
	     // that hook cannot fire under ESM -- see the note in Voxelarium.js.)
	     use_basic_material : false,
	     use_vive : false,
	     glow_xray : false,
	  }
	}
);

if( typeof updateVoxelariumSettings === 'function' ){
  updateVoxelariumSettings();
}

Object.freeze( Voxelarium.Settings );

import THREE from "./three.loader.js"

import  "./three.js/personalFill.js"

import {db} from "./src/Voxelarium-local.db.js"
import {loadDualViewVoxels} from "./src/dualViewVoxels.js"

db.voxelLoader = loadDualViewVoxels;
db.connect( null );

Voxelarium.Stats = function(){};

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

import {myPerspective} from './three.js/my_perspective.js'

// Left half: orthographic overview. Right half: the observer's perspective.
//
// The orthographic camera copies the observer's pose, so depth is flattened
// and anything BEHIND you would draw over the same spot as what is in front.
// near = 0 clips it. The clip happens after the vertex shader, against the
// position the Lorentz material outputs, so it trims what ends up behind you
// after contraction / light delay / aberration -- which is what you would see.
// (It was -500: everything within 500 units either side.)
Voxelarium.camera2 = new THREE.OrthographicCamera( -2, 2, window.innerHeight/(window.innerWidth/4), -window.innerHeight/(window.innerWidth/4), 0, 500 );
Voxelarium.camera = new THREE.PerspectiveCamera( 90, window.innerWidth/2 / window.innerHeight, 0.001, 10000 );
// recomputes using a slightly different procedure than ThreeJS.
myPerspective( Voxelarium.camera.projectionMatrix, 90, window.innerWidth/2 / window.innerHeight, 0.01, 10000 );

import {controls as oControls } from "./three.js/orbit_controls.js"
Voxelarium.controls.orbit = new oControls(Voxelarium.camera);
import {controls as nControls } from "./three.js/NaturalCamera.js"
Voxelarium.controls.natural = new nControls(Voxelarium.camera);
import {controls as gControls } from "./three.js/gameMouse.js"
Voxelarium.controls.game = new gControls(Voxelarium.camera);
import {controls as coreControls } from "./src/controls-local.js"
Voxelarium.controls.core = new coreControls(Voxelarium.camera);

//--- fonts ---
Voxelarium.Fonts = {};
import( "./src/fonts/TI99.js")

import( "./src/constants.js")
import( "./src/bitstream.js")  // read and write bits

import( "./src/sector.js")
import( "./src/cluster.js")
import( "./src/world.js")

import( "./src/geometrybasicbuffer.js")
import( "./src/geometrybuffer.js").then( (module)=>Voxelarium.GeometryBuffer = module.GridGeometryBuffer );
import( "./src/geometrymaterial-lt.js")
import( "./src/geometrybuffer.mono.js")
import( "./src/geometrymaterial.mono.js")

import( "./src/voxelSelector.js")

import( "./src/sorting.tree.js")
import( "./src/mesher.basic.js")

import( "./src/voxels.js" )

// No inventory and no texture atlas: the inventory only existed to show the
// types, which is also what loaded their textures into the atlas, and this
// page's types (src/dualViewVoxels.js) are untextured.

function tick() {
	if( Voxelarium.GeometryShader && Voxelarium.GeometryBuffer && Voxelarium.World
	 && Voxelarium.db && Voxelarium.Voxels && Voxelarium.Sector
	 && Voxelarium.BasicMesher )
	{
		if( readies.length ) readies[0]();
	} else setTimeout( tick, 100 );
}tick();

export {Voxelarium}
