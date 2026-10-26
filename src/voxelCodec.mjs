// Palette + run-length codec for a sector's voxel data.
//
// Produces and consumes a plain Uint8Array, so it can go straight into a JSOX
// message (JSOX encodes TypedArray natively) or into object storage without a
// string-escaping pass.
//
// This replaces the bit-packed encoder in src/sector.js, which could not have
// round-tripped: the BitStream it builds on allocates `new ArrayBuffer(512)`
// and then indexes it, so every "byte" was an expando property on the
// ArrayBuffer object rather than storage; its grow path calls an undefined
// `Expand()`; its writer never advances `bit_counter`, so any value spanning
// more than two bytes repeats a shifted byte; and its reader masks a
// left-shifted value with 0xFF, discarding the bits being merged in. The
// format here is byte-oriented on purpose -- for voxel data the runs are long
// enough that bit-packing the palette index buys little, and correctness that
// can be read in a hex dump is worth more than a few percent.
//
// Layout, all integers LEB128 unsigned varints:
//
//   magic        0x56 0x31          "V1"
//   voxelCount   varint             total voxels, so the reader can size output
//   paletteLen   varint             number of distinct type ids
//   palette      paletteLen varints global voxel type ids
//   runs...      (runLength, paletteIndex) pairs until voxelCount is reached
//
// A wholly uniform sector -- which in an asteroid field is most of them --
// encodes as magic + count + a one-entry palette + a single run: about seven
// bytes regardless of sector size.

const MAGIC_0 = 0x56;   // 'V'
const MAGIC_1 = 0x31;   // '1' run-length form
const MAGIC_RAW = 0x52; // 'R' raw form, see encodeVoxels

function pushVarint( out, value ) {
	// Callers pass lengths and ids; a negative or non-integer here means the
	// caller has a bug, and silently writing garbage would surface much later
	// as a corrupt sector.
	if( !Number.isInteger( value ) || value < 0 )
		throw new Error( "voxelCodec: varint needs a non-negative integer, got " + value );
	let v = value;
	do {
		let byte = v & 0x7f;
		v >>>= 7;
		if( v ) byte |= 0x80;
		out.push( byte );
	} while( v );
}

function readVarint( bytes, cursor ) {
	let result = 0, shift = 0, byte;
	do {
		if( cursor.i >= bytes.length )
			throw new Error( "voxelCodec: truncated varint at offset " + cursor.i );
		byte = bytes[ cursor.i++ ];
		result |= ( byte & 0x7f ) << shift;
		shift += 7;
		if( shift > 35 )
			throw new Error( "voxelCodec: varint too long at offset " + cursor.i );
	} while( byte & 0x80 );
	return result >>> 0;
}

// indices: array-like of global voxel type ids, one per voxel, in the sector's
// own storage order. Returns Uint8Array.
export function encodeVoxels( indices ) {
	const len = indices.length;
	const out = [];

	// Palette in first-seen order. A Map keeps this O(n) rather than the
	// findIndex-per-voxel scan the old encoder did, which was O(n * palette)
	// over 32768 voxels.
	const palette = [];
	const indexOf = new Map();
	for( let n = 0; n < len; n++ ) {
		const id = indices[ n ];
		if( !indexOf.has( id ) ) {
			indexOf.set( id, palette.length );
			palette.push( id );
		}
	}

	out.push( MAGIC_0, MAGIC_1 );
	pushVarint( out, len );
	pushVarint( out, palette.length );
	for( const id of palette ) pushVarint( out, id );

	let runStart = 0;
	while( runStart < len ) {
		const id = indices[ runStart ];
		let runEnd = runStart + 1;
		while( runEnd < len && indices[ runEnd ] === id ) runEnd++;
		pushVarint( out, runEnd - runStart );
		pushVarint( out, indexOf.get( id ) );
		runStart = runEnd;
	}

	// Run-length coding can expand its input: every voxel differing from its
	// neighbour costs a length varint on top of the index. Unstructured data
	// with a large palette is the pathological case -- 32768 voxels of noise
	// across 300 types encodes to ~85KB against 64KB raw. Real sectors never
	// look like that, but a codec that can grow what it is given is a trap, so
	// fall back to a raw form whenever it would.
	const rawBytes = 2 + varintSize( len ) + len * 2;
	if( out.length > rawBytes ) {
		const raw = [ MAGIC_0, MAGIC_RAW ];
		pushVarint( raw, len );
		for( let n = 0; n < len; n++ ) {
			raw.push( indices[ n ] & 0xff, ( indices[ n ] >>> 8 ) & 0xff );
		}
		return Uint8Array.from( raw );
	}

	return Uint8Array.from( out );
}

function varintSize( value ) {
	let n = 1, v = value >>> 7;
	while( v ) { n++; v >>>= 7; }
	return n;
}

// Returns a Uint16Array of global voxel type ids. Pass `into` to fill an
// existing buffer (it must be at least voxelCount long).
export function decodeVoxels( bytes, into ) {
	if( !bytes || bytes.length < 2 || bytes[ 0 ] !== MAGIC_0
		|| ( bytes[ 1 ] !== MAGIC_1 && bytes[ 1 ] !== MAGIC_RAW ) )
		throw new Error( "voxelCodec: not a voxel payload" );

	const cursor = { i: 2 };

	if( bytes[ 1 ] === MAGIC_RAW ) {
		const rawCount = readVarint( bytes, cursor );
		const rawOut = into || new Uint16Array( rawCount );
		if( rawOut.length < rawCount )
			throw new Error( "voxelCodec: target holds " + rawOut.length
				+ " voxels, payload has " + rawCount );
		if( bytes.length - cursor.i < rawCount * 2 )
			throw new Error( "voxelCodec: truncated raw payload" );
		for( let n = 0; n < rawCount; n++ )
			rawOut[ n ] = bytes[ cursor.i++ ] | ( bytes[ cursor.i++ ] << 8 );
		return rawOut;
	}

	const voxelCount = readVarint( bytes, cursor );
	const paletteLen = readVarint( bytes, cursor );

	const palette = new Array( paletteLen );
	for( let n = 0; n < paletteLen; n++ ) palette[ n ] = readVarint( bytes, cursor );

	const result = into || new Uint16Array( voxelCount );
	if( result.length < voxelCount )
		throw new Error( "voxelCodec: target holds " + result.length
			+ " voxels, payload has " + voxelCount );

	let outPos = 0;
	while( outPos < voxelCount ) {
		const runLength = readVarint( bytes, cursor );
		const paletteIndex = readVarint( bytes, cursor );
		if( paletteIndex >= paletteLen )
			throw new Error( "voxelCodec: palette index " + paletteIndex
				+ " out of range (" + paletteLen + ")" );
		if( outPos + runLength > voxelCount )
			throw new Error( "voxelCodec: run overruns voxel count at " + outPos );
		const id = palette[ paletteIndex ];
		for( let n = 0; n < runLength; n++ ) result[ outPos++ ] = id;
	}

	return result;
}

// ---- density plane -------------------------------------------------------
//
// Density is a signed field over [-1,+1] carried ALONGSIDE the type payload,
// not inside it, so sectors stored before density existed stay readable.
//
// Quantised to a byte: 256 steps across the range is far finer than the eye
// can resolve on a surface, and it keeps whole untouched regions identical
// (every vacuum voxel is the same byte, every full voxel is the same byte), so
// the same palette+RLE that compresses types compresses this to a handful of
// bytes for the common cases.
//
// 0 maps to -1 and 255 maps to +1, which puts the zero crossing between 127
// and 128. Nothing lands exactly on 0.0, which suits a field whose zero is a
// surface rather than a value.

export function quantizeDensity( d ) {
	const v = Math.round( ( d + 1 ) * 127.5 );
	return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function dequantizeDensity( q ) {
	return q / 127.5 - 1;
}

// `density` is any array-like of floats in [-1,+1]. Returns Uint8Array.
export function encodeDensity( density ) {
	const q = new Uint16Array( density.length );
	for( let n = 0; n < density.length; n++ ) q[ n ] = quantizeDensity( density[ n ] );
	return encodeVoxels( q );
}

// Fills `into` (array-like) with floats in [-1,+1], or returns a Float32Array.
export function decodeDensity( bytes, into ) {
	const q = decodeVoxels( bytes );
	const out = into || new Float32Array( q.length );
	const n = Math.min( q.length, out.length );
	for( let i = 0; i < n; i++ ) out[ i ] = dequantizeDensity( q[ i ] );
	return out;
}

// True when every voxel is the same type -- the cheap test for "this sector is
// empty", which lets callers skip storing and meshing it entirely.
export function isUniform( bytes ) {
	if( !bytes || bytes.length < 2 ) return false;
	if( bytes[ 1 ] === MAGIC_RAW ) return false;   // raw form is never uniform
	const cursor = { i: 2 };
	readVarint( bytes, cursor );                 // voxelCount
	return readVarint( bytes, cursor ) === 1;    // paletteLen
}

// The single type id of a uniform payload, or -1.
export function uniformType( bytes ) {
	if( !isUniform( bytes ) ) return -1;
	const cursor = { i: 2 };
	readVarint( bytes, cursor );
	readVarint( bytes, cursor );
	return readVarint( bytes, cursor );
}
