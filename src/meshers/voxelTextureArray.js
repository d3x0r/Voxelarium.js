import THREE from "../../three.loader.js"
import { Voxelarium } from "../Voxelarium.core.js"

// A DataArrayTexture with one layer per voxel type, for the isosurface.
//
// The atlas exists because the cube mesher needs every voxel in ONE draw call,
// and it pays for that with the fractional UV arithmetic in
// textureAtlas.sack.image.js -- a tile's uvs are scalar*x_ofs .. +scalar, with
// a V flip on top. An array texture needs none of it: the layer IS the voxel
// type and the uv within a layer is just 0..1, which is what the triplanar
// mapping wants anyway (it generates uv from world position, so it cannot stay
// inside an atlas tile without a fract-and-rescale that breaks at the seams and
// at every mip level).
//
// The source is the ATLAS SURFACE, not the per-type images. The images arrive
// through a native path that blits them into a sack.Image, and re-reading them
// here would mean a second native call per type inside the mesh path -- which
// is exactly what took the process down before (a native abort cannot be
// caught). The atlas surface is already a plain JS typed array, and the tile
// geometry within it is known, so the layers are a memcpy with one fixup:
//
//   bottom-up -> top  tile row 0 lives at surface row H - y - size
//
// Established by measurement (see typeTint's orientation probe in
// sectorIsosurface.js), so this is the same read, just kept whole instead of
// averaged.
//
// Channels need NO fixup. sack-gui sets bGLColorMode to GL mode before every
// image load, so the decoders produce RGB on every platform; this copy used to
// swap B and R to undo the Windows-native BGRA order, which was wrong on an
// _OPENGL_DRIVER build.

let arrayTex = null;
let builtLayers = 0;       // layers allocated
let builtTiles = -1;       // atlas fill level the layers were copied at

// Force the next voxelTextureArray() to re-copy every tile.
//
// The "has anything new landed" test compares the atlas FILL LEVEL, which
// counts tiles placed -- so replacing the pixels of a tile that already exists
// does not change it and would be missed. Rather than infer that (and re-copy
// on a timer, or diff the surface), reloading a texture is a development-time
// action that says so explicitly. See Voxelarium.refreshAll().
export function invalidateTextureArray() {
	builtTiles = -1;
}

// How many tiles the atlas has accepted so far. add() walks x_ofs across a row
// of texture_count and then steps y_ofs, so this is a monotonic count and a
// cheap "has anything new landed" test.
function atlasFill( atlas ) {
	return atlas.y_ofs * atlas.texture_count + atlas.x_ofs;
}

// Layer index for a voxel type, or -1 when it has no texture to sample.
//
// ZVOXEL_DRAWINFO_SHADER types are drawn from FaceColor/EdgeColor and own a
// tile only as an inventory icon, so they deliberately get no layer -- the
// caller falls back to the face colour for them.
export function layerOf( index ) {
	const type = Voxelarium.Voxels.types[ index ];
	if( !type || !index ) return -1;                       // 0 is Void
	const props = type.properties || {};
	if( ( props.DrawInfo & Voxelarium.ZVOXEL_DRAWINFO_SHADER ) !== 0 ) return -1;
	if( !type.textureCoords?.coord?.size?.x ) return -1;   // tile not placed yet
	return index < builtLayers ? index : -1;
}

// The array texture, built or refreshed as needed.
//
// Layer index is the VOXEL TYPE INDEX, not a compacted id. That wastes a layer
// on every type that has no texture (Void, the shader-drawn rocks), but it
// means nothing has to carry a mapping: the mesher writes the type index it
// already has and the shader samples it directly. At 64x64 RGBA a layer is
// 16KB, so the whole table is a few megabytes.
export function voxelTextureArray() {
	const atlas = Voxelarium.TextureAtlas;
	const types = Voxelarium.Voxels.types;
	const size = atlas?.texture_size;
	const H = atlas?.canvas?.height;

	// Two atlas implementations, two ways to reach the pixels.
	//
	//   textureAtlas.sack.image.js  (sack-gui) DataTexture over a sack surface:
	//       texture.image.data, allocated to pwidth, stored BOTTOM-UP.
	//   textureAtlas.canvas.js      (browser)  plain Texture over an
	//       HTMLCanvasElement: no image.data at all, pixels via getImageData,
	//       tightly packed and TOP-DOWN.
	//
	// Only the first was handled, and the bail was `if( !px ) return null` --
	// so in the browser this returned null forever, the isosurface never got an
	// array texture, and the material fell back to the flat per-vertex tint.
	// That is why the same surface was fully textured under `go` and a flat
	// colour in a browser tab: not a placeholder, just unreachable pixels.
	//
	// One whole-canvas read rather than one per tile: ~250 getImageData calls
	// would cost more than the single 16MB copy, and this runs only while tiles
	// are still arriving.
	let px = atlas?.texture?.image?.data;
	let stride, topDown = false;
	if( px ) {
		stride = ( px.length / H ) | 0;
	} else {
		const ctx = atlas?.context;
		if( !ctx?.getImageData ) return null;
		try {
			px = ctx.getImageData( 0, 0, atlas.canvas.width, H ).data;
		} catch( err ) {
			// A tainted canvas cannot be read back. Nothing to do here but let
			// the caller keep the flat tint.
			console.warn( "[texarray] atlas canvas is unreadable -", err.message );
			return null;
		}
		stride = atlas.canvas.width * 4;
		topDown = true;
	}

	// Rebuild when types appear (the table grows as voxels register) and
	// re-copy when tiles land. Tiles arrive asynchronously over the whole load,
	// so this is checked on every call and skipped the moment nothing changed.
	const fill = atlasFill( atlas );
	if( arrayTex && builtLayers >= types.length && builtTiles === fill )
		return arrayTex;

	// Allocate generously and never shrink.
	//
	// types.length GROWS throughout the load as voxel modules register, so
	// sizing exactly to it reallocated the array on nearly every call -- and a
	// reallocation is not free here: the texture node captures the object, so
	// the material is rebuilt with it and every mesh already carrying the old
	// material is left pointing at a dead texture. Rounding up to a block means
	// one allocation covers the whole table in practice.
	const BLOCK = 64;
	const want = Math.max( types.length, 256 );
	const layers = Math.max( builtLayers, Math.ceil( want / BLOCK ) * BLOCK );
	if( !arrayTex || builtLayers !== layers ) {
		const data = new Uint8Array( size * size * 4 * layers );
		arrayTex = new THREE.DataArrayTexture( data, size, size, layers );
		arrayTex.format = THREE.RGBAFormat;
		arrayTex.type = THREE.UnsignedByteType;
		// MIPMAPS ON -- this is the array's whole advantage over the atlas.
		//
		// The atlas cannot mip: its tiles are packed edge to edge in one sparse
		// 2048x2048 surface, so every level averages across tile boundaries and
		// into untouched memory. An array layer has no neighbours, so its mip
		// chain is of that image alone and is simply correct.
		//
		// It is also required here rather than optional. The triplanar mapping
		// puts one tile on every voxel, so a surface seen at a grazing angle is
		// minified hard; with NearestFilter and no mip chain that aliases
		// violently and the pattern reshuffles as the camera moves sub-pixel --
		// which reads on screen as z-fighting, though nothing is fighting for
		// depth. Anisotropy matters for the same reason: grazing angles are the
		// common case for a floor or an asteroid flank, and that is exactly
		// where an isotropic mip chain over-blurs along one axis.
		//
		// Magnification stays NEAREST so the pixel-art source stays crisp close
		// up; only minification is filtered.
		arrayTex.magFilter = THREE.NearestFilter;
		arrayTex.minFilter = THREE.LinearMipmapLinearFilter;
		arrayTex.generateMipmaps = true;
		arrayTex.anisotropy = 16;      // clamped to the device maximum
		arrayTex.wrapS = THREE.RepeatWrapping;
		arrayTex.wrapT = THREE.RepeatWrapping;
		builtLayers = layers;
	}

	const dst = arrayTex.image.data;
	let copied = 0;
	for( let t = 1; t < layers; t++ ) {
		const type = types[ t ];
		const coords = type?.textureCoords?.coord;
		if( !coords || !coords.size || !coords.size.x ) continue;
		const props = type.properties || {};
		if( ( props.DrawInfo & Voxelarium.ZVOXEL_DRAWINFO_SHADER ) !== 0 ) continue;

		const x0 = Math.round( coords.position.x * atlas.canvas.width );
		// Top-down source: the tile was blitted at texture_size * y_ofs, which
		// is exactly coords.position.y * H, and row 0 is row 0.
		const yTop = Math.round( coords.position.y * H );
		const y0 = topDown ? yTop : H - yTop - size;
		let out = t * size * size * 4;
		for( let y = 0; y < size; y++ ) {
			// Bottom-up source needs the flip: surface row (y0 + size-1 - y) is
			// tile row y. Top-down reads straight through.
			let i = ( topDown ? ( y0 + y ) : ( y0 + size - 1 - y ) ) * stride + x0 * 4;
			for( let x = 0; x < size; x++, i += 4, out += 4 ) {
				dst[ out + 0 ] = px[ i + 0 ];
				dst[ out + 1 ] = px[ i + 1 ];
				dst[ out + 2 ] = px[ i + 2 ];
				dst[ out + 3 ] = px[ i + 3 ];
			}
		}
		copied++;
	}

	arrayTex.needsUpdate = true;
	builtTiles = fill;
	// Every copy pass is logged while tiles are still arriving; a line whose
	// layer count CHANGED is the expensive case (material rebuild) and should
	// appear once.
	if( logged < 12 ) {
		logged++;
		console.log( "[texarray]", layers, "layers,", size + "x" + size,
			"- copied", copied, "tiles at atlas fill", fill,
			lastLayers !== layers ? "(REALLOCATED)" : "" );
	}
	lastLayers = layers;
	return arrayTex;
}
let logged = 0;
let lastLayers = 0;
