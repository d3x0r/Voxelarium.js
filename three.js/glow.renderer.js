import THREE from "../three.loader.js";
import { float, pass, vec4 } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { Voxelarium } from "../src/Voxelarium.core.js";

const glow = {
	renderer: null,
	render: null,
};

let postProcessing;
let overlayScene;
let flatScene;
let glowScene;

const PASS_BACKGROUND = "voxelarium-background-pass";
const PASS_WORLD = "voxelarium-world-pass";
const PASS_GLOW = "voxelarium-glow-pass";
const PASS_OVERLAY = "voxelarium-overlay-pass";

function setSceneEdgeMode( scene, enabled ) {
	if ( !scene ) return;

	scene.traverse( ( object ) => {
		const material = object.material;
		if ( material?.userData?.edgeOnly ) {
			if ( material.userData.voxelariumDepthWrite === undefined ) {
				material.userData.voxelariumDepthWrite = material.depthWrite;
				material.userData.voxelariumBlending = material.blending;
			}
			material.userData.edgeOnly.value = enabled ? 1 : 0;

			// Depth behaviour follows the same x-ray flag the selector uses.
			//
			// Occluded (the default): the edge material draws the full
			// geometry, so letting it write depth costs nothing and gives the
			// pass exactly the occlusion the solid world has.
			//
			// X-ray: no depth writes, AND additive blending. Additive is not
			// decoration here. Each pass() owns its own depth buffer, so with
			// nothing writing to it the surviving edge is simply whichever drew
			// last -- and three sorts opaques front-to-back by distance, so the
			// winner flips as you cross a world axis. That is the inconsistency
			// x-ray had. Additive accumulation is order-independent, so it
			// looks the same from every side.
			const seeThrough = enabled && ( Voxelarium.Settings?.glow_xray ?? true );
			material.depthWrite = seeThrough ? false : material.userData.voxelariumDepthWrite;
			material.blending = seeThrough ? THREE.AdditiveBlending
				: material.userData.voxelariumBlending;
		}
	} );
}

function composeOver( under, over ) {
	const invAlpha = float( 1 ).sub( over.a );
	return vec4(
		over.rgb.mul( over.a ).add( under.rgb.mul( invAlpha ) ),
		over.a.add( under.a.mul( invAlpha ) )
	);
}

glow.makeComposers =
function makeComposers( renderer, sceneFlat, preFlatSetup, sceneGlow, preGlowSetup, sceneOver ) {
	glow.renderer = renderer;
	flatScene = sceneFlat;
	glowScene = sceneGlow;
	overlayScene = sceneOver;

	if ( Voxelarium.Settings.use_basic_material ) return;

	if ( sceneFlat ) {
		sceneFlat.onBeforeRender = () => {
			preFlatSetup?.();
			setSceneEdgeMode( sceneFlat, false );
		};
	}

	if ( sceneGlow ) {
		// BROKEN, and it is why the edge-only glow is not running at all:
		// this tests the SCENE's name, and nothing ever names a scene
		// PASS_GLOW -- so isGlowPass is always false, edgeOnly stays 0, and
		// glowPass is just bloom over the textured world.
		//
		// It cannot be repaired here either: worldPass and glowPass render the
		// SAME scene object, so scene.onBeforeRender has no way to tell which
		// of the two it is being called for. Making the edge pass real needs
		// either a second scene, or per-pass material overrides, not a name
		// test. Left as-is deliberately rather than half-fixed.
		sceneGlow.onBeforeRender = () => {
			const isGlowPass = sceneGlow.name === PASS_GLOW;
			if ( isGlowPass ) {
				preGlowSetup?.();
			} else {
				preFlatSetup?.();
			}
			setSceneEdgeMode( sceneGlow, isGlowPass );
		};
	}

	if ( sceneOver ) {
		sceneOver.onBeforeRender = () => {
			setSceneEdgeMode( sceneOver, false );
		};
	}

	const camera = Voxelarium.camera;
	const backgroundPass = pass( sceneFlat, camera );
	backgroundPass.name = PASS_BACKGROUND;

	const worldPass = pass( sceneGlow || sceneFlat, camera );
	worldPass.name = PASS_WORLD;

	const glowPass = pass( sceneGlow || sceneFlat, camera );
	glowPass.name = PASS_GLOW;

	// bloom( node, strength, radius, threshold ).
	//
	// Threshold stays 0 on purpose: the glow pass renders *only* edges, so
	// there is nothing in it that should be held back. Strength and radius are
	// the two knobs worth touching.
	//
	// Note the edge artifact this interacts with. Bloom can only spread light
	// from pixels that were rendered, so wherever geometry runs off the side of
	// the viewport the glow stops dead at the border instead of fading out.
	// That is missing source data, not a filter bug, and the only real fix is
	// overscan -- render wider than the window and crop, so the blur has
	// off-screen neighbours to pull from. Until then, lower strength and a
	// tighter radius both make the discontinuity less obvious, because there is
	// less halo to be cut off in the first place.
	const GLOW_STRENGTH = 0.6;    // was 1.0
	const GLOW_RADIUS   = 0.4;
	const glowBloom = bloom( glowPass, GLOW_STRENGTH, GLOW_RADIUS, 0.0 );
	const bloomColor = vec4( glowBloom.rgb, float( 0 ) );

	// NB the names mislead: backgroundPass is the *textured world* (sceneFlat,
	// drawn with edge_only=0) and worldPass is the *edge-only* pass (sceneGlow,
	// edge_only=1). Adding them is deliberate -- that is what paints the neon
	// edges over the solid world.
	let outputNode = backgroundPass.add( worldPass ).add( bloomColor );

	if ( sceneOver ) {
		const overPass = pass( sceneOver, camera );
		overPass.name = PASS_OVERLAY;
		outputNode = composeOver( outputNode, overPass );
	}

	// VOX_PASS isolates one pass instead of compositing, to find which one an
	// artifact actually lives in rather than reasoning about the sum:
	//
	//   VOX_PASS=background   sceneFlat only   (the grid / flat scene)
	//   VOX_PASS=world        sceneGlow only   (the textured voxels)
	//   VOX_PASS=glow         bloom only       (neon edges)
	//   VOX_PASS=overlay      sceneOver only   (inventory, selector)
	//
	// An edge that appears in exactly one pass belongs to that scene's
	// geometry or material; an edge present in all of them is the camera,
	// the projection, or the pipeline -- which is a different search.
	const only = globalThis.process?.env?.VOX_PASS;
	if( only ) {
		const isolated = {
			background: backgroundPass,
			world: worldPass,
			glow: vec4( glowBloom.rgb, float( 1 ) ),
			overlay: sceneOver ? pass( sceneOver, camera ) : null,
		}[ only ];
		if( isolated ) {
			console.log( "glow: VOX_PASS isolating", only );
			outputNode = isolated;
		} else {
			console.warn( "glow: VOX_PASS=" + only + " unknown;"
				+ " expected background | world | glow | overlay" );
		}
	}

	postProcessing = new THREE.RenderPipeline( renderer );
	postProcessing.outputNode = outputNode;
};

glow.render = function glowRender() {
	const camera = Voxelarium.camera;

	if ( Voxelarium.Settings.use_basic_material || !postProcessing ) {
		glow.renderer.clear();
		glow.renderer.render( flatScene, camera );
		if ( glowScene ) glow.renderer.render( glowScene, camera );
		if ( overlayScene ) glow.renderer.render( overlayScene, camera );
		return;
	}

	postProcessing.render();
};

export { glow };
