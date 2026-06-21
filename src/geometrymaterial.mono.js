import THREE from "../three.loader.js";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { uniform, vec4 } from "three/tsl";

// MINIMAL STUB — single-color variant. Caller sets material.colorUniform.value.
// TODO: port full mono fragment (modulous edge + face color blend) from old GLSL.

Voxelarium.GeometryShaderMono = function() {
    const m = new MeshBasicNodeMaterial( {
        transparent: true,
    } );

    const inColor = uniform( new THREE.Color( 1, 1, 1 ) );
    m.colorUniform = inColor;            // caller writes .value
    m.colorNode = vec4( inColor, 1.0 );

    return m;
};
