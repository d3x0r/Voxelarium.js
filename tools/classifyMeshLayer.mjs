// Classify each voxel texture as RIGID (cube-meshed) or TERRAIN (isosurface).
//
// There is no property that separates them -- Copper Bar and Gold carry almost
// identical fields -- but the ARTWORK does. A manufactured item is drawn as an
// object: a framed plate, or an icon on a flat background. An ore or rock is a
// repeating material texture that has to tile against itself, so it has no
// frame and no uniform background.
//
// Two tests, both cheap:
//
//   border   the 2px ring around the tile is much more uniform than the
//            interior, i.e. the tile is framed
//   flat bg  one colour (often white, sometimes black) covers a large share of
//            the tile -- an icon sitting on a background rather than a material
//
// Run:  node --import @d3x0r/sack-gui/import tools/classifyMeshLayer.mjs
//
// This is a FIRST PASS meant to be read and corrected, not trusted. It prints
// its confidence and the numbers behind each call so disagreements are easy to
// spot.

import { sack } from "@d3x0r/sack-gui";

const DIR = "src/voxels/images";
const vol = sack.Volume();

function tileStats( px, w, h, stride ) {
	// Mean absolute deviation within a set of pixels: low means uniform.
	const at = ( x, y ) => {
		const i = y * stride + x * 4;
		return [ px[ i ], px[ i + 1 ], px[ i + 2 ], px[ i + 3 ] ];
	};

	const ring = [], inner = [];
	const edge = 1;   // a frame is a thin uniform ring; 4px dilutes it with content
	for( let y = 0; y < h; y++ )
		for( let x = 0; x < w; x++ ) {
			const onRing = x < edge || y < edge || x >= w - edge || y >= h - edge;
			( onRing ? ring : inner ).push( at( x, y ) );
		}

	const spread = ( list ) => {
		if( !list.length ) return 0;
		let mr = 0, mg = 0, mb = 0;
		for( const p of list ) { mr += p[0]; mg += p[1]; mb += p[2]; }
		mr /= list.length; mg /= list.length; mb /= list.length;
		let d = 0;
		for( const p of list )
			d += Math.abs( p[0] - mr ) + Math.abs( p[1] - mg ) + Math.abs( p[2] - mb );
		return d / list.length / 3;
	};

	// Dominant colour share, quantised, over the whole tile.
	const bins = new Map();
	for( let y = 0; y < h; y++ )
		for( let x = 0; x < w; x++ ) {
			const p = at( x, y );
			const k = ( p[0] >> 4 ) + "," + ( p[1] >> 4 ) + "," + ( p[2] >> 4 );
			bins.set( k, ( bins.get( k ) || 0 ) + 1 );
		}
	let top = 0, topKey = "";
	for( const [ k, n ] of bins ) if( n > top ) { top = n; topKey = k; }

	return {
		ringSpread: spread( ring ),
		innerSpread: spread( inner ),
		domShare: top / ( w * h ),
		domKey: topKey,
	};
}

const rows = [];
for( let id = 0; id < 256; id++ ) {
	const path = DIR + "/voxel_" + id + ".png";
	let bytes;
	try { bytes = vol.read( path ); } catch( e ) { bytes = null; }
	if( !bytes ) continue;

	let img;
	try { img = sack.Image( bytes ); } catch( e ) {
		console.log( id, "- decode failed:", e.message );
		continue;
	}
	if( !img || !img.width ) continue;

	const px = img.imageSurface();
	const stride = ( px.length / img.height ) | 0;
	const s = tileStats( px, img.width, img.height, stride );

	// SHADER types are decided before any pixel is looked at.
	//
	// ZVOXEL_DRAWINFO_SHADER means the voxel is drawn from FaceColor/EdgeColor
	// and its tile is only an inventory icon -- so the artwork says nothing
	// about the material. These are the procedural rock/terrain types
	// (voxel_1..10), and a framed icon would otherwise classify them rigid and
	// route asteroid rock to the cube mesher.
	let shaderType = false;
	try {
		const src = vol.read( "src/voxels/voxel_" + id + ".js" );
		if( src ) shaderType = /ZVOXEL_DRAWINFO_SHADER/.test( src.toString() );
	} catch( e ) { /* no script for this id */ }

	// A framed tile has a ring far more uniform than its interior. A material
	// texture is about equally busy everywhere.
	const framed = s.innerSpread > 1 && s.ringSpread < s.innerSpread * 0.2;
	// An icon sits on a background; a material does not have one colour
	// covering a third of it.
	const iconish = s.domShare > 0.33;

	const rigid = shaderType ? false : ( framed || iconish );
	rows.push( { id, rigid, framed, iconish, shaderType, ...s } );
}

const rigid = rows.filter( r => r.rigid );
console.log( "scanned", rows.length, "tiles ->", rigid.length, "rigid,",
	rows.length - rigid.length, "terrain\n" );

console.log( "id    rigid  why          ringSpread innerSpread domShare" );
for( const r of rows )
	console.log(
		String( r.id ).padStart( 4 ), " ",
		( r.rigid ? "RIGID" : "terr " ), " ",
		r.shaderType ? "shader " : ( ( r.framed ? "framed " : "" ) + ( r.iconish ? "icon" : "" ) || "-" ),
		"".padEnd( Math.max( 0, 12 - ( ( r.framed ? 7 : 0 ) + ( r.iconish ? 4 : 0 ) ) ) ),
		r.ringSpread.toFixed( 1 ).padStart( 6 ),
		r.innerSpread.toFixed( 1 ).padStart( 10 ),
		r.domShare.toFixed( 2 ).padStart( 9 ) );

console.log( "\nrigid ids:", rigid.map( r => r.id ).join( "," ) );
