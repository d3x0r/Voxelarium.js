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
			}
			material.userData.edgeOnly.value = enabled ? 1 : 0;
			material.depthWrite = enabled ? false : material.userData.voxelariumDepthWrite;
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

	const glowBloom = bloom( glowPass, 1.0, 0.4, 0.0 );
	const bloomColor = vec4( glowBloom.rgb, float( 0 ) );
	let outputNode = backgroundPass.add( worldPass ).add( bloomColor );

	if ( sceneOver ) {
		const overPass = pass( sceneOver, camera );
		overPass.name = PASS_OVERLAY;
		outputNode = composeOver( outputNode, overPass );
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
