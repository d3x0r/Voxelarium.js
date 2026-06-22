import THREE from "../three.loader.js";
// if this isn't used, leave it around, might want to switch later....
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from "three/webgpu";
// if this isn't used, leave it around, might want to switch later....
import { MeshPhongNodeMaterial } from "three/webgpu";
import {
    attribute, vec3, vec4, float,
    mod, abs, pow, max, min, select, texture, uv,
    uniform,
} from "three/tsl";
import { Voxelarium } from "./Voxelarium.core.js";

// Phong-ish voxel material:
//   - modulous edge highlight (2D basic-mesher or 3D simplex via auto-switch)
//   - face / edge color blending
//   - TextureAtlas sampling (when in_Flags.x set)
//   - edge_only mode for the glow-pass scene
// Lorentz/aberration vertex transform still lives in
// Voxelarium-Editor-dual-view.js.

// Reusable 1×1 placeholder so texture() has a real THREE.Texture at material
// construction time, before TextureAtlas.init() has run. Atlas swap is done
// later via `material.uniforms.map.value = atlasTexture`.
const PLACEHOLDER_TEX = ( () => {
    const data = new Uint8Array( [ 255, 0, 255, 255 ] );      // magenta = "not bound yet"
    const t = new THREE.DataTexture( data, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType );
    t.needsUpdate = true;
    return t;
} )();

Voxelarium.GeometryShader = function ( options = {} ) {
    const m = options.unlit
        ? new MeshBasicNodeMaterial( { side: THREE.FrontSide } )
        : new MeshStandardNodeMaterial( {
            side: THREE.FrontSide,
            roughness: 0.7,
            metalness: 0.0,
        } );

    const inColor     = attribute( "in_Color" );      // vec4 unorm: edge color
    const inFaceColor = attribute( "in_FaceColor" );  // vec4 unorm: face center color
    const inModulous  = attribute( "in_Modulous" );   // vec3 float: per-vertex UV in grid
    const inPow       = attribute( "in_Pow" );        // float: edge-falloff exponent
    const inFlags     = attribute( "in_Flags" );      // vec4 unorm: [useTex, flat, decal, _]

    const edgeOnly  = uniform( 0 );                                       // toggled per-frame for glow pass
    let atlasTexture = PLACEHOLDER_TEX;
    const atlasNode = texture( atlasTexture, uv() );

    // --- modulous edge math (2D — basic mesher only for now) ----------------
    // When smooth mesher comes back online, re-add a `simplex` attribute and
    // restore the hasSimplex selector for 3D modulous. WebGPU's 8-buffer cap
    // means something else has to drop in trade — natural candidate is
    // packing in_Pow into a spare byte of in_Flags.
    const half = float( 0.5 ), one = float( 1 ), four = float( 4 ), qtr = float( 0.25 );

    const ma = mod( inModulous.x.add( half ), one ).sub( half );
    const mb = mod( inModulous.y.add( half ), one ).sub( half );

    const ea = pow( abs( qtr.sub( ma.mul( ma ) ).mul( four ) ), inPow );
    const eb = pow( abs( qtr.sub( mb.mul( mb ) ).mul( four ) ), inPow );

    const sum = ea.add( eb );
    const g   = min( one, sum );                                          // 0 face-center → 1 edge
    const h   = max( sum.sub( one ), float( 0 ) ).div( float( 3 ) );

    // white tint matches the brightest channel of the edge color.
    const maxC  = max( max( inColor.x, inColor.y ), inColor.z );
    const white = vec3( maxC );

    // diffuse =   faceColor.a * (1-g) * faceColor.rgb
    //         + h * (white - faceColor.rgb)
    //         + g * inColor.rgb
    const oneG  = one.sub( g );
    const term1 = inFaceColor.w.mul( oneG ).mul( inFaceColor.xyz );
    const term2 = h.mul( white.sub( inFaceColor.xyz ) );
    const term3 = g.mul( inColor.xyz );
    const modulousRGB   = term1.add( term2 ).add( term3 );
    const modulousAlpha = oneG.mul( inFaceColor.w ).add( g.mul( inColor.w ) );

    // --- flag branch (texture > flat-test > modulous) -----------------------
    const useTex = inFlags.x.greaterThan( half );
    const isFlat = inFlags.y.greaterThan( half );
    // const useDecal = inFlags.z.greaterThan( half );   // TODO decal layering

    const flatRGB = vec3( 1, 0, 1 );

    // --- edge_only override (glow pass) -------------------------------------
    const edgeOnlyMode = edgeOnly.greaterThan( half );
    const edgeOnlyRGB  = g.mul( inColor.xyz );
    const edgeOnlyA    = g.mul( inColor.w );

    function applyMaterialNodes() {
        const branchRGB = select( useTex, atlasNode.rgb, select( isFlat, flatRGB, modulousRGB ) );
        const branchA   = select( useTex, atlasNode.a,   select( isFlat, one,     modulousAlpha ) );

        m.colorNode   = select( edgeOnlyMode, edgeOnlyRGB, branchRGB );
        m.opacityNode = select( edgeOnlyMode, edgeOnlyA,   branchA   );
    }

    applyMaterialNodes();
    m.transparent = true;

    function setAtlasTexture( value ) {
        atlasTexture = value || PLACEHOLDER_TEX;
        atlasNode.value = atlasTexture;
        m.userData.atlasNode = atlasNode;
        applyMaterialNodes();
        m.needsUpdate = true;
    }

    const mapUniform = {};
    Object.defineProperty( mapUniform, "value", {
        get() {
            return atlasTexture;
        },
        set( value ) {
            setAtlasTexture( value );
        },
    } );

    Object.defineProperty( m, "map", {
        configurable: true,
        get() {
            return atlasTexture;
        },
        set( value ) {
            setAtlasTexture( value );
        },
    } );

    // External handles for runtime mutation. Callers do:
    //   material.uniforms.edge_only.value = 1;            // toggle glow pass
    //   material.uniforms.map.value = atlasTexture;       // bind real atlas
    m.userData.edgeOnly = edgeOnly;
    m.userData.atlasNode = atlasNode;
    m.uniforms = {
        edge_only: edgeOnly,
        map:       mapUniform,
    };

    return m;
};
