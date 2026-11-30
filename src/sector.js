"use strict";

import  "./packedboolarray.js"
import "./modtracker.js"
import {BitStream} from "./bitstream.js"
import {Voxelarium} from "./Voxelarium.core.js"
import { JSOX } from "jsox";
import {makeVoxelRef} from "./voxelRef.js";

export class Sector {

	id = null; 
	next = null;
	pred = null;

	GlobalList_Next = null;
	GlobalList_Pred = null;

	near_sectors = new Array(27); // can index with relativeOrds-1 (self is not in this array)

	handle_x = 0; handle_y=0; handle_z = 0; // used in Genesis templates; 'origin' of this sector
	pos = new THREE.Vector3( 0, 0, 0 );

	// Version control : Added for handling better world evolution.
	ZoneType = 0;     // The type of the zone.
	ZoneVersion = 0;  // The version of the generator used for this zone.
	GeneratorVersion = 0; // Main generator version. Updated at world change.
	RingNum = 0;

	cluster = null;
	data = { data : null
		   , mass : null
		   , sleepState : null
		  , otherInfos : []
		  , FaceCulling : null
		 };
	ModifTracker = null;

	mesher = null;

	//THREE_solid = null;
	solid_geometry = null;
	transparent_geometry= null;
	//custom_geometry= null;
	cachedString = null;


	constructor() {

	}

	static create( cluster, x, y, z ) {
		const newSector = new Sector();
		newSector.pos.set( x, y, z );
		newSector.cluster = cluster;
		// Filled with Void, not left sparse. `new Array(n)` has n holes that
		// read as `undefined`, and the mesher dereferences voxel.properties --
		// so any sector that got meshed before something called fillSector()
		// threw "Cannot read properties of undefined". That used to be
		// unreachable because only the editor's hand-made sector was ever
		// meshed; it became reachable as soon as sectors arrive from the
		// network and neighbours are re-meshed around them.
		//
		// Void is a real type object with real properties, so this is a valid
		// empty sector rather than an absent one. mass 0 pairs with it: void
		// has no substance, and the isosurface work wants that distinction.
		newSector.data.data = new Array( cluster.sectorSize ).fill( Voxelarium.Voxels.types[0] )
		newSector.data.mass = new Array( cluster.sectorSize ).fill( 0 )
		newSector.data.sleepState = Voxelarium.PackedBoolArray( cluster.sectorSize )

		newSector.ModifTracker = Voxelarium.ModificationTracker( cluster.sectorSize );
		return newSector;
	}

	enableGeometry() {
		this.solid_geometry = this.cluster.mesher.getGeometryBuffer();
		this.transparent_geometry = this.cluster.mesher.getGeometryBuffer();
		//this.custom_geometry = Voxelarium.GeometryBuffer();
	}

	getOffset( x, y, z ) {
		const cluster = this.cluster;
		return cluster.lookupTables.ofTableX[x+1] + cluster.lookupTables.ofTableY[y+1] + cluster.lookupTables.ofTableZ[z+1];
		const offset = ( y % this.cluster.sectorSizeY )
			+ ( ( x % this.cluster.sectorSizeX ) * this.cluster.sectorSizeY )
			+ ( ( z % this.cluster.sectorSizeZ ) * ( this.cluster.sectorSizeY * this.cluster.sectorSizeX ) );
		return offset;
	}

	setCube( x, y, z, CubeValue, mass ) {
		var offset = this.getOffset( x, y, z );
		this.data.data[offset] = CubeValue;
		// Mass must follow the type, or deleting a block leaves it solid.
		//
		// `mass||1` gave EVERY setCube a mass of 1 -- including setCube(Void),
		// which is how a delete is performed. The isosurface reads mass as the
		// density field, so a deleted voxel kept density +1 and the surface did
		// not move: the block vanished from the cube mesh and stayed in the
		// smooth one.
		//
		// Void is -1 (vacuum), anything else defaults to +1 (full), and an
		// explicit mass is honoured as-is so a partially mined voxel can be
		// written directly. Note `=== undefined` rather than `||`: mass 0 and
		// mass -0.5 are meaningful values, not "unset".
		//
		// An explicit mass is honoured for BOTH, void included. It used to be
		// forced to -1 whenever the type was Void, which defeated a partial
		// erosion: addMass() writing Void at -0.25 got -1 back and the surface
		// snapped to the cell face instead of creeping. The default stays -1,
		// so a plain setCube(Void) still empties the voxel completely.
		//
		// The invariant is the SIGN, not the magnitude: a void voxel's density
		// must stay negative, because the isosurface classifies by sign alone.
		const isVoid = !CubeValue || CubeValue === Voxelarium.Voxels.types[0];
		this.data.mass[offset] = mass === undefined ? ( isVoid ? -1 : 1 ) : mass;
		if( CubeValue && CubeValue.extension )
			this.data.otherInfos[offset] = CubeValue.extension();
		else
			this.data.otherInfos[offset] = null;
		this.Flag_Render_Dirty = true;
	}

	getCube( x, y, z ) {
		var offset = getOffset( x, y, z );
		return { mass:this.data.mass[offset], type:this.data.data[offset] };
	}

	// Move a voxel's density by `delta` instead of writing a whole cube.
	//
	// This is what makes an edit ANALOG. setCube writes ±1, so the isosurface's
	// zero crossing can only land on a cell boundary and a placed or mined voxel
	// comes out cube-shaped -- the smooth world edited with blocky tools. Here
	// the crossing between this voxel and its neighbours moves a fraction of a
	// cell per call, which is the sub-voxel freedom the isosurface exists for.
	//
	// `type` is the type to deposit, and is only consulted when the voxel
	// becomes solid; eroding keeps whatever was already there, so mining rock
	// does not need to know it is rock.
	//
	// Returns the new density.
	addMass( x, y, z, delta, type ) {
		const offset = this.getOffset( x, y, z );
		const voidType = Voxelarium.Voxels.types[0];
		const cur = this.data.mass[offset];
		const have = this.data.data[offset];

		// 0 means "never written, derive from the type" -- the same convention
		// the isosurface and the save path use. Resolve it before adding, or
		// the first nudge would be measured from the wrong end.
		const from = cur ? cur
			: ( ( have && have !== voidType ) ? 1 : -1 );

		let next = from + delta;
		if( next > 1 ) next = 1;
		if( next < -1 ) next = -1;
		// Never exactly 0: the isosurface reads 0 as "no density" and falls
		// back to the type, which would snap the surface back to a cell face --
		// the precise thing this call exists to avoid.
		//
		// Which side of zero follows the DIRECTION of the edit, and that is not
		// cosmetic. gameMouse clamps a step so it cannot carry a cell past its
		// own zero in one application; landing exactly on zero is therefore the
		// normal end of filling a cell, not an edge case. Resolving it to -1e-3
		// regardless meant a cell being filled arrived at zero, was pushed back
		// to void, and then moved 0.001 per application forever: placing simply
		// stopped once a cell came up to full. Digging never showed it, because
		// for digging -1e-3 IS the right answer.
		if( next === 0 ) next = delta > 0 ? 1e-3 : -1e-3;

		if( next > 0 ) this.setCube( x, y, z, ( have && have !== voidType ) ? have : type, next );
		else           this.setCube( x, y, z, voidType, next );
		return next;
	}

	fillSector( type ) {
		var x, y, z;
		var Cnt;
		if( type ) Cnt = type;
		else if( this.Pos_y < 0 ) { Cnt = Voxelarium.Voxels.types[0]; this.Flag_Void_Regular = false; this.Flag_Void_Transparent = true; }
		else { Cnt = null; this.Flag_Void_Regular = true; this.Flag_Void_Transparent = true; }
		for( z = 0; z < this.cluster.sectorSizeX; z++ )
		{
			for( y = 0; y < this.cluster.sectorSizeY; y++ )
			{
				for( x = 0; x < this.cluster.sectorSizeZ; x++ )
				{
					this.setCube( x, y, z, Cnt );
				}
			}
		}
	}

	getVoxelRef (x,y,z) {
		if( x < 0 ) x += this.cluster.sectorSizeX;
		if( y < 0 ) y += this.cluster.sectorSizeY;
		if( z < 0 ) z += this.cluster.sectorSizeZ;
		return makeVoxelRef( this.cluster, this, x, y, z ); 
	}

	stringify() {
		var v = v|| VoxelCompressor();
		var data = v.CompressVoxelData( this.data.data );
		var massData = this.data.mass;
		var n = 0;
		var string = "";
		//var sv = new StringView( data.data );
		//var testString = sv.toString();
		//var testString2 = '\u0008\u0000\u0000\u0001\u0002\u0033\u00ef'
		for( n = 0; n < data.bytes_used; n++ ) {
			var val = data.data[n];
			if( !val )
				string += "\\0";
			else {
				var out = String.fromCodePoint( val );
				if( out === "\\" )
					string += "\\/";
				else if( out === "/" )
					string += "\\|";
				else
					string += out;
			}
		}
			var array = new ArrayBuffer(string.length);
		var escape = false;
		var out = 0;
		for( n = 0; n < string.length; n++ )
			{ var val = string.codePointAt( n );
				if( escape ) {
					if( val === 48 )
						val = 0;
					escape = false;
				}else {
					if( val == 92 ) {
						escape = true;
						continue;
					}
				}
				array[out++] = val;
				//console.log( val )
			 };
			 //console.log( "Buffer was", data.data );
			 //console.log( "which became", string );
				 /*
			 {
				 var test_out = [];
				 console.log( "decoding string just encoded to see if it's valid;if failed, debugger; will trigger")
				var a = JSON.stringify(string);
				 var xfer = JSON.parse( a );
				 if( xfer !== string )
					 debugger;
				 decodeString( string, test_out );
				 if( test_out.length === data.data.length ) {
					 for( var n = 0; n < test_out.length; n++ ) {
						 if( test_out[n] !== data.data[n] )
							 debugger;
						 }
				 }
			 }
			 */
		 this.cachedString = string;
		 return JSOX.stringify( {id: this.id, x:this.pos.x, y:this.pos.y, z:this.pos.z, zData:string });
		//return string;
	}

	parse( string ) {
		console.log( "decode", string );
		if( string === this.cachedString )
			return; // already have this as the thing.
		this.cachedString = string;
		decodeString( string, this.data.data )
		this.Flag_Render_Dirty = true;
		this.cluster.mesher.SectorUpdateFaceCulling( this, true )
		//basicMesher.SectorUpdateFaceCulling_Partial( cluster, sector, Voxelarium.FACEDRAW_Operations.ALL, true )
		this.cluster.mesher.MakeSectorRenderingData( this );
	}
	
}

Voxelarium.Sector = Sector.create;

function decodeString( string, into ){
	var bytes = 0;
			for( var n = 0; n < string.length; n++ ){
				if( string[n] === '\\' ) {
					continue;
				} else bytes++;
			}

			var buffer = new ArrayBuffer(bytes);
			bytes = 0;
			for( var n = 0; n < string.length; n++ ){
				if( string[n] === '\\' ) {
					if( string[n+1] === '0' )
						buffer[bytes++] = 0;
					else if( string[n+1] === '/' )
						buffer[bytes++] = '\\';
					else if( string[n+1] === '|' )
						buffer[bytes++] = '/';
					else
						throw new Error( "Invalid encoding" );
					n++;
					continue;
				}
				else
					buffer[bytes++] = string.codePointAt( n );
			}


			var v = v|| VoxelCompressor();
			var data = v.DecompressVoxelData( buffer, into );


    //return newSector;
}


function VoxelCompressor() {
		/*
						{
						VoxelDataCompressor vdc = new VoxelDataCompressor();
						ushort[] decompress = new ushort[32 * 32 * 32];
						byte[] data;
						int bytes;
						vdc.CompressVoxelData( Sector.Data.Data, out data, out bytes );
						Log.log( "compressed sector is {0}", bytes, 0 );
						vdc.DecompressVoxelData( data, decompress );
						{
							int n;
							for( n = 0; n < 32 * 32 * 32; n++ )
								if( decompress[n] != Sector.Data.Data[n] )
								{
									int a = 3;
								}
						}
					}

		*/

			/// <summary>
			/// Handles compressing and decompressing ushort array that is the sector content
			/// </summary>
	var vc = {

			WriteCubes : function( stream, bits, count, index )
			{
				// 1 count 2 bits = 3   vs 9
				// 1 count 3 bits = 4   vs 10
				// 1 count  4 bits  = 5     vs 11
				// 1 count  5 bits  = 6     vs 12
				// 1 count  6 bits  = 7     vs 13
				// 1 count  7 bits  = 8     vs 14

				// 2 count 2 bits = 6   vs 9
				// 2 count 3 bits = 8   vs 10
				// 2 count  4 bits  = 10    vs 11
				// 2 count  5 bits  = 12    vs 12
				// 2 count  6 bits  = 14    vs 13
				// 2 count  7 bits  = 16    vs 14

				// 3 count 2 bits = 9   vs 9
				// 3 count 3 bits = 12  vs 10
				// 3 count  4 bits  = 15    vs 11
				// 3 count  5 bits  = 18    vs 12
				// 3 count  6 bits  = 21    vs 13
				// 3 count  7 bits  = 24    vs 14


				if( ( (bits +1) * count ) <= ( 7 + bits ) )
				{
					for( var n = 0; n < count; n++ )
					{
						stream.write( 0, 1 );
						stream.write( index, bits );
					}
				}
				else
				{
					stream.write( 1, 1 );
					//Log.log( "Write count {0}", count );
					/*
					if( ( count & 0x8000 ) != 0 )
					{
						stream.Write( ( ( count >> 15 ) & 0x1F ) | 0x20, 7 );
						stream.Write( ( ( count >> 10 ) & 0x1F ) | 0x20, 7 );
						stream.Write( ( ( count >> 5 ) & 0x1F ) | 0x20, 7 );
						stream.Write( ( ( count  ) & 0x1F ), 7 );
					}
					else */
					count -= 2; // always at least 1, and then this value always starts at atleast 2; and very small delta sets can be 3, but typically 2.
					if( ( count & 0xFC00 ) != 0 )
					{
						stream.write( ( ( count >> 10 ) & 0x1F ) | 0x20, 6 );
						stream.write( ( ( count >> 5 ) & 0x1F ) | 0x20, 6 );
						stream.write( ( ( count ) & 0x1F ), 6 );
					}
					else if( ( count & 0xFFE0 ) != 0 )
					{
						stream.write( ( ( count >> 5 ) & 0x1F ) | 0x20, 6 );
						stream.write( ( ( count ) & 0x1F ) , 6 );
					}
					else
					{
						stream.write( ( ( count ) & 0x1F ), 6 );
					}
					//stream.Write( count, 16 );
					stream.write( index, bits );
				}

			},

			CompressVoxelData : function( data )
			{
				var stream = BitStream();
				var len = data.length;
				var n;
				var types = [];

				for( n = 0; n < len; n++ )
				{
					var vox = Voxelarium.Voxels.getIndex( data[n] )
					if( types.findIndex( (v) => v===vox ) < 0 )
						types.push( vox );
				}

				var bits = BitStream.GetMinBitsNeededForValue( types.length - 1 ); // 4 is 0,1,2,3; needs only 2 bits...
				//bits = (bits + 7 ) & 0xf8;
				stream.seek( 16 ); // seek bit count
				stream.write( bits, 8 );
				stream.write( types.length-1, bits );
				types.forEach( (type)=>{
					stream.write( type, 16 ); } );
				var prior_cube = 0xFFFF, cube;
				var index = 0;
				var count = 0;
	            for( n = 0; n < len; n++ )
				{
					var cube = Voxelarium.Voxels.getIndex( data[n] )
					if( prior_cube != cube )
					{
						if( count > 0 )
							vc.WriteCubes( stream, bits, count, index );
						index = types.findIndex( (v)=>(v=== cube ) );
						prior_cube = cube;
						count = 1;
					}
					else
						count++;
				}
				vc.WriteCubes( stream, bits, count, index );

				var result = stream.getBytes();
				result.data[0] = (( result.bytes_used ) & 0xFF);
				result.data[1] = ( ( result.bytes_used ) >> 8);
				// already compressed as can be.
				if( result.bytes_used < 20 )
					return result;

				/* can gzip the stream at this point too and save 10-20% more */
				/*
				MemoryStream final_stream = new MemoryStream();
				final_stream.Seek( 2, SeekOrigin.Begin );
				//DeflateStream gz_stream = new DeflateStream( final_stream, CompressionMode.Compress );
				//GZipStream gz_stream = new GZipStream( final_stream, CompressionMode.Compress );
				GZipStream gz_stream = new GZipStream( final_stream, CompressionLevel.Fastest );
				//for( n = 2; n < bytes_used; n++ )
				//	gz_stream.WriteByte( result[n] );
				gz_stream.Write( result, 2, bytes_used - 2 );
				gz_stream.Close();
				result = final_stream.ToArray();//.GetBuffer();
				Log.log( "Compressed another {0}%", (float)( 100.0f * (float)( bytes_used - result.Length ) / ( bytes_used - 2 ) ) );
				// store old length so we know how much to request decompressing.
				result[0] = (byte)( ( bytes_used ) & 0xFF );
				result[1] = (byte)( ( bytes_used ) >> 8 );
				bytes_used = result.Length;// (int)final_stream.Length;
				gz_stream.Dispose();
				*/
				return result;
			},

			DecompressVoxelData : function(  data, result )
			{
				var stream;
				var DataBytes;
				{
					stream = BitStream( data );
					stream.seek( 16 ); // seek by bit position
				}
				var types = [];

				var bits;
				var TypeCount;
				bits = stream.read( 8);
				TypeCount = stream.read( bits );
				TypeCount++; // always at least one.
				var n;
				for( n = 0; n < TypeCount; n++ )
				{
					var val;
					val = stream.read( 16 );
					var assertVal;
					assertVal = Voxelarium.Voxels.types[val];
					if( assertVal )
						types.push( assertVal );
					else
						types.push( Voxelarium.Voxels.Void );
				}

				var outpos = 0;
				do
				{
					var vox;
					var val;
					var count;
					val = stream.read( 1 );
					if( val == 0 )
					{
						val = stream.read( bits );
						vox = types[val];
						if( !vox ) debugger;
						result[outpos++] = vox;
					}
					else
					{
						var count_tmp;
						count_tmp = stream.read( 6  );
						count = count_tmp & 0x1F;
						if( ( count_tmp & 0x20 ) != 0 )
						{
							count <<= 5;
							count_tmp = stream.read( 6 );
							count |= count_tmp & 0x1F;
							if( ( count_tmp & 0x20 ) != 0 )
							{
								count <<= 5;
								count_tmp = stream.read( 6 );
								count |= count_tmp & 0x1F;
							}
						}
						count += 2;
						//stream.Read( 16, out count );
						//Log.log( "Read count {0}", count );
						val = stream.read( bits );
						vox = types[val];
						if( !vox ) {
							vox = types[0];
							debugger;
						}
						//console.log( "Set vox to ", vox )
						for( n = 0; n < count; n++ )
							result[outpos++] = vox;
					}
				} while( outpos < result.length );

			}

		}
	return vc;
}

