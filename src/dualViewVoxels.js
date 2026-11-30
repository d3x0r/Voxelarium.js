import THREE from "../three.loader.js"
import { Voxelarium } from "./Voxelarium.core.js"
import { VoxelType } from "./voxel.js"

// The dual-view page's own voxel inventory.
//
// The main world's 244 types live in src/voxels/voxel_<n>.js, and most of them
// are terrain: `rigid: false`, which hands them to the isosurface mesher. This
// page has no isosurface pass -- it is a relativity demo of a cube lattice -- so
// those types would draw as nothing. Rather than reinterpret the world's types,
// the page defines its own: a handful of rigid, shader-drawn cubes, no textures,
// nothing to fetch. That is also what lets it run from a plain static server.
//
// Colours here are the cube colours of the ordinary material; the Lorentz
// material (src/geometrymaterial-lt.js) replaces them with a hue from the light
// delay, so under it the type mostly decides EdgePower -- how fine the grid
// lines are.

const palette = [
	//  title          edge rgb               power
	[ "Grid Red",     [ 1.00, 0.20, 0.20 ],  400 ],
	[ "Grid Orange",  [ 0.97, 0.49, 0.13 ],  400 ],
	[ "Grid Yellow",  [ 0.95, 0.90, 0.20 ],  400 ],
	[ "Grid Green",   [ 0.20, 0.95, 0.30 ],  400 ],
	[ "Grid Cyan",    [ 0.20, 0.90, 0.95 ],  400 ],
	[ "Grid Blue",    [ 0.25, 0.40, 1.00 ],  400 ],
	[ "Grid Magenta", [ 0.95, 0.25, 0.90 ],  400 ],
	[ "Grid White",   [ 0.90, 0.90, 0.90 ],   40 ],   // soft, wide lines
];

let registered = null;

// Registers the types (once) and calls cb. Signature matches what the local db
// expects from a voxel loader: it is handed only the completion callback.
export function loadDualViewVoxels( cb ) {
	if( !registered ) {
		registered = palette.map( ( [ title, rgb, power ], i ) => {
			const cls = class extends VoxelType {
				static id = i + 1;
				static title = title;
				static properties = {
					rigid : true,
					Draw_TransparentRendering : 0,
					Draw_FullVoxelOpacity : 1,
					EdgeColor : new THREE.Vector4( rgb[0], rgb[1], rgb[2], 1.0 ),
					FaceColor : new THREE.Vector4( 0, 0, 0, 1 ),
					EdgePower : power,
					DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_SHADER | Voxelarium.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY,
				};
			};
			return Voxelarium.Voxels.add( cls );
		} );
	}
	cb?.();
	return registered;
}
