import THREE from "../three.loader.js";
import { MeshBasicNodeMaterial } from "three/webgpu";
import {
    attribute, vec3, vec4, float,
    mod, abs, pow, max, min, select,
    uniform, positionLocal, normalLocal,
} from "three/tsl";

// The single-colour-pair variant of Voxelarium.GeometryShader.
//
// Same modulous edge math as geometrymaterial.js -- see the comments there --
// but the face and edge colours are UNIFORMS rather than per-vertex attributes,
// which is what "mono" means: one pair for the whole mesh, driven per frame
// from a TimeGradient by geometrybuffer.mono.js updateUniforms. That is how the
// front page's letters animate, and it is also why the mono buffer never fills
// in_Color / in_FaceColor attributes (they are commented out in it).
//
// This file was a stub -- one flat colour and a TODO -- which cost the front
// page its black faces: with only one colour to give, a black face gradient and
// a neon edge gradient collapse to whichever one you pick.

Voxelarium.GeometryShaderMono = function() {
    const m = new MeshBasicNodeMaterial( {
        transparent: true,
    } );

    const inColor     = uniform( new THREE.Vector4( 1, 1, 1, 1 ) );   // edge
    const inFaceColor = uniform( new THREE.Vector4( 0, 0, 0, 1 ) );   // face
    const inPow       = uniform( float( 20 ) );                        // edge falloff
    const edgeOnly    = uniform( 0 );                                  // glow pass

    const inModulous = attribute( "in_Modulous" );   // vec2: position within the cell

    const half = float( 0.5 ), one = float( 1 ), four = float( 4 ), qtr = float( 0.25 );

    const ma = mod( inModulous.x.add( half ), one ).sub( half );
    const mb = mod( inModulous.y.add( half ), one ).sub( half );

    const ea = pow( abs( qtr.sub( ma.mul( ma ) ).mul( four ) ), inPow );
    const eb = pow( abs( qtr.sub( mb.mul( mb ) ).mul( four ) ), inPow );

    const sum = ea.add( eb );
    const g   = min( one, sum );
    const h   = max( sum.sub( one ), float( 0 ) ).div( float( 3 ) );

    const maxC  = max( max( inColor.x, inColor.y ), inColor.z );
    const white = vec3( maxC );

    const oneG  = one.sub( g );
    const rgb   = inFaceColor.w.mul( oneG ).mul( inFaceColor.xyz )
        .add( h.mul( white.sub( inFaceColor.xyz ) ) )
        .add( g.mul( inColor.xyz ) );
    const alpha = oneG.mul( inFaceColor.w ).add( g.mul( inColor.w ) );

    const edgeOnlyMode = edgeOnly.greaterThan( half );

    m.colorNode   = select( edgeOnlyMode, g.mul( inColor.xyz ), rgb );
    m.opacityNode = select( edgeOnlyMode, g.mul( inColor.w ),   alpha );

    // The handles geometrybuffer.mono.js writes every frame. Named as the old
    // GLSL ShaderMaterial named them, because that is what the caller uses.
    m.uniforms = {
        in_Color:     inColor,
        in_FaceColor: inFaceColor,
        in_Pow:       inPow,
        edge_only:    edgeOnly,
    };

    return m;
};

// The same mono shading, for an ISOSURFACE.
//
// Voxelarium.GeometryShaderMono above reads in_Modulous, a per-vertex position
// within the cell that the cube mesher writes. An isosurface has no faces to
// parameterise and no such attribute -- but it does not need one: the grid is a
// property of the voxel LATTICE, so it can be derived from position. That is
// what sectorIsosurface.isoMaterial does, and this borrows the derivation and
// throws away everything else it does, because the type colours, the texture
// array and the triplanar sampling are exactly what makes it the wrong material
// for a page whose whole look is two gradients.
//
// Unlit, like its cube sibling. The lit iso material is why the smooth letters
// first drew black on black.
//
// One material per caller, NOT shared: each text cluster has its own voxel size
// and its own pair of gradients.
Voxelarium.IsoShaderMono = function( voxelUnitSize = 1/80 ) {
    const m = new MeshBasicNodeMaterial( { transparent: true } );

    const inColor     = uniform( new THREE.Vector4( 1, 1, 1, 1 ) );   // edge
    const inFaceColor = uniform( new THREE.Vector4( 0, 0, 0, 1 ) );   // face
    const inPow       = uniform( float( 200 ) );

    const unit = uniform( voxelUnitSize );
    // positionLocal is cluster space -- the mesher bakes geometry there -- so
    // dividing by the voxel size gives position in voxel units, and the
    // fractional part is the position within a cell.
    const p = positionLocal.div( unit );

    const half = float( 0.5 ), one = float( 1 ), four = float( 4 ), qtr = float( 0.25 );
    const cellEdge = ( c ) => {
        const d = mod( c.add( half ), one ).sub( half );
        return pow( abs( qtr.sub( d.mul( d ) ).mul( four ) ), inPow );
    };

    // Weight each axis by how TANGENT it is to the surface: on a face pointing
    // down +Y the Y term would sit at the cell boundary everywhere and wash the
    // whole face out, so (1 - |n.y|) drops it and leaves the X and Z lines --
    // which is what the cube material draws on that face.
    const n = abs( normalLocal );
    const g = min( one,
        cellEdge( p.x ).mul( one.sub( n.x ) )
            .add( cellEdge( p.y ).mul( one.sub( n.y ) ) )
            .add( cellEdge( p.z ).mul( one.sub( n.z ) ) ) );

    const maxC  = max( max( inColor.x, inColor.y ), inColor.z );
    const white = vec3( maxC );
    const oneG  = one.sub( g );
    const h     = max( g.sub( one ), float( 0 ) ).div( float( 3 ) );

    m.colorNode = inFaceColor.w.mul( oneG ).mul( inFaceColor.xyz )
        .add( h.mul( white.sub( inFaceColor.xyz ) ) )
        .add( g.mul( inColor.xyz ) );
    m.opacityNode = oneG.mul( inFaceColor.w ).add( g.mul( inColor.w ) );

    m.uniforms = {
        in_Color:     inColor,
        in_FaceColor: inFaceColor,
        in_Pow:       inPow,
    };

    return m;
};
