import THREE from "../three.loader.js"
import { Voxelarium } from "./Voxelarium.core.js"
import { VoxelType } from "./voxel.js"

// How a voxel type travels between a client and the world database.
//
// It used to travel as SOURCE CODE. Each type carried `codeData`, the exact text
// of its voxel_<n>.js, which the db shipped as `{ ID, code, texture }` and the
// receiving end ran through eval(). Three problems, in increasing order of how
// much they matter:
//
//   - The text only existed because the loader fetched it as text. Now that the
//     type files are imported as modules (see voxels.js) there is no source
//     string to send, so this had to change regardless: the packer would have
//     shipped `code: null` to every client.
//   - A type's identity lived in prose. "What does this block do" could only be
//     answered by executing it, so nothing could inspect, diff, validate or
//     migrate a type without running it.
//   - Anything that could answer the request could run arbitrary code in the
//     client. The world db is not a trusted compiler.
//
// So a type now travels as what it IS: an id, a title, its attributes, and its
// texture. unpack() builds a real VoxelType subclass from that -- which means
// the defaults, the property merge and the id placement are the same code path
// a locally-declared type takes, not a second implementation of it.
//
// What is deliberately NOT carried: react(). Behaviour belongs to a class in the
// source tree, and a type that arrives from the db does not get to bring any.
// If a world ever needs its own behaviour, that is a named archetype the client
// already has, selected by name -- not a function literal off the wire.

// Colours in a type's attributes (EdgeColor, FaceColor) are THREE.Vector4
// instances, and the meshers call Vector4 methods on them, so they have to
// arrive as Vector4s and not as plain {x,y,z,w}.
//
// They travel TAGGED -- { kind:"vec4", x, y, z, w } -- and are rebuilt below.
//
// The obvious alternative was JSOX's typed-object notation: register the class
// with JSOX.addType and let `"Vector4"{x:..,y:..}` carry it. That was the first
// version of this file and it failed two ways, neither of which was a fault in
// jsox -- an earlier revision of this comment blamed the library, and was wrong:
//
//   - The faults were in common/JSOX.js, a vendored copy dated September 2023,
//     from before version stamping. It revived by calling `new Ctor( fieldBag )`
//     and emitted a top-level typed object with the class name unquoted, which
//     its own parser then rejected. Every published version from 1.2.119 on
//     round-trips correctly, and that copy is now gone: everything imports the
//     installed `jsox` package through the importmap, as most of the tree
//     already did.
//   - `from` in addType( name, Class, to, from ) is a PER-FIELD reviver, called
//     once per field with `this` already the instance -- not a one-shot "build
//     an instance from these fields" hook. The zero-argument callback written
//     here returned a new Vector4 per field, so field x was assigned a whole
//     Vector4 and y, z, w kept their defaults. That is the real source of the
//     ".x holds the field bag, length() is NaN" symptom, and it reproduces on a
//     CORRECT parser. For a class that only carries data, pass no callbacks at
//     all: `addType( "Vector4", THREE.Vector4 )` is the whole thing.
//
// Tagging plain data is kept anyway, because it is better for stored data: a
// world's voxel rows stay readable, and reading them does not require the reader
// to have THREE loaded or the same classes registered. Typed objects are a
// working option again -- just not a reason to switch.
function packValue( v ) {
	if( v instanceof THREE.Vector4 ) return { kind : "vec4", x : v.x, y : v.y, z : v.z, w : v.w };
	if( v instanceof THREE.Vector3 ) return { kind : "vec3", x : v.x, y : v.y, z : v.z };
	return v;
}

function unpackValue( v ) {
	if( !v || typeof v !== "object" ) return v;
	if( v.kind === "vec4" ) return new THREE.Vector4( v.x, v.y, v.z, v.w );
	if( v.kind === "vec3" ) return new THREE.Vector3( v.x, v.y, v.z );
	// A tag this client does not know: a newer world, or a newer attribute kind.
	// Passed through rather than dropped -- an attribute nothing reads is
	// harmless, while a missing one can mean a block that cannot be placed.
	if( v.kind )
		console.log( "[voxelWire] unknown tagged value kind", JSON.stringify( v.kind ),
			"- passed through as plain data" );
	return v;
}

const mapValues = ( props, fn ) =>
	Object.fromEntries( Object.entries( props || {} ).map( ( [ k, v ] ) => [ k, fn( v ) ] ) );

// The wire shape, one entry per type, keyed by id:
//
//     { id, title, properties, texture }
//
// `texture` is the data: URL the loader already builds (type.textureData), kept
// as-is -- that part was never the problem.
export function packVoxelTypes( types ) {
	const out = {};
	let n = 0;
	for( const type of types ) {
		// Skip Void (id 0) as the old packer did via `if( !type.ID ) return` --
		// every world has it, and it is declared inline in voxels.js rather than
		// loaded, so there is nothing to ship.
		if( !type || !type.ID ) continue;
		n++;
		out[ type.ID ] = {
			id : type.ID,
			title : type.name,
			properties : mapValues( type.properties, packValue ),
			texture : type.textureData || null,
		};
	}
	return { voxelTypes : out, voxelTypeCount : n };
}

// Build and register a type from a wire entry. Returns the type, or null if the
// entry is unusable.
//
// Accepts the old `{ ID, code }` shape only to say what is wrong with it: a
// stored world written by an older client still has those rows, and silently
// treating one as a type with no attributes would produce a block that renders
// as untextured void and saves over good data. Better to name it.
export function unpackVoxelType( data ) {
	if( !data ) return null;
	if( data.code !== undefined && data.properties === undefined ) {
		console.error( "[voxelWire] type", data.ID ?? data.id,
			"is stored in the old source-code format, which is no longer executed."
			+ " Re-save the world's voxel types from a client that has them loaded locally." );
		return null;
	}
	const id = data.id ?? data.ID;
	if( !( id > 0 ) ) {
		console.error( "[voxelWire] type entry has no usable id:", data );
		return null;
	}

	// A real subclass, so Voxels.add() takes the same branch it takes for a
	// locally-declared type: properties merged over VoxelType's defaults, placed
	// at its declared id, "new" fired. The class is anonymous because the name
	// a wire type would have is its title, and titles are not identifiers (five
	// of them are "To discard").
	const cls = class extends VoxelType {};
	cls.id = id;
	cls.title = data.title ?? String( id );
	cls.properties = mapValues( data.properties, unpackValue );

	const type = Voxelarium.Voxels.add( cls );
	type.textureData = data.texture || null;
	return type;
}

// Attach a wire entry's texture, calling back once it is in the atlas.
//
// Shared because all three db modules had the identical copy of this, and all
// three had the same accounting bug around it (see the callers): the texture is
// asynchronous, so whatever is counting outstanding types has to be told from
// in here, not after the call.
export function attachWireTexture( type, onReady ) {
	if( !type?.textureData ) { onReady?.( false ); return false; }
	const img = type.image = new Image();
	img.onerror = ( err ) => {
		console.error( "[voxelWire] texture for type", type.ID, "failed to decode:", err );
		onReady?.( false );
	};
	img.onload = () => {
		// Only after the decode: the atlas needs the image's size.
		type.textureCoords = Voxelarium.TextureAtlas.add( img );
		type.on( "load", type );
		onReady?.( true );
	};
	img.src = type.textureData;
	return true;
}
