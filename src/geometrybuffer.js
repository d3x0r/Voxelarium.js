
import THREE from "../three.loader.js"

const attribs = ["position","uv"
, "in_Color", "in_FaceColor", "in_Modulous"
, "normal", "in_Pow", "in_flat_color"
, "in_use_texture", "in_decal_texture", "in_face_index"
, "copies" /*internal*/, "types1", "types2", "typeDelta"
, "simplex"
, "in_Flags"          // packed unorm8x4: [use_texture, flat_color, decal_texture, _spare]
];
const attrib_bytes =     [4,4, 1,1,4, 4,4, 1,1,1,4 , 1,2,2,4 ,4 , 1]
const attrib_sizes =     [3,2, 4,4,3, 3,1, 1,1,1,1 , 1,3,3,3 ,3 , 4] // counts really
const attrib_normalize = [false,false, true,true,false, false,false, false,false,false,false, false,false,false,false ,false , true]
const attrib_buftype = [Float32Array,Float32Array
    ,Uint8Array,Uint8Array,Float32Array
    ,Float32Array,Float32Array
    , Uint8Array,Uint8Array, Uint8Array, Uint32Array
    , Uint8Array, Uint16Array, Uint16Array, Float32Array
   , Float32Array
   , Uint8Array ]

//THREE.GridGeometryBuffer = GeometryBuffer;

function colorByte( value ) {
    if ( value === undefined ) return 0;
    return value > 1 ? value : value * 255;
}

export function GridGeometryBuffer( options = {} ) {
    var buffer = {};
    // RGB by default, matching the EdgeColor the voxel type configures.
    //
    // This used to default to "bgr", which transposed c.x and c.z when packing
    // in_Color -- so BlackRock's configured blue EdgeColor (101,126,229) came
    // out orange (229,126,101) on world cubes, while the inventory and the
    // player markers looked right because they pass "rgb" explicitly, and the
    // isosurface looked right because it writes EdgeColor straight through.
    //
    // It was a local patch for a symptom, not a format: in_FaceColor is packed
    // fc.x/y/z just below with no swap, so face colour and edge colour
    // disagreed inside one function. The option is kept so a caller can still
    // ask for the old order, but nothing in the tree does.
    const edgeColorOrder = options.edgeColorOrder || "rgb";
     buffer.geometry = new THREE.BufferGeometry();

     buffer.geometry.uniforms = {
             edge_only : false,
     	};
    // create a simple square shape. We duplicate the top left and bottom right
    // vertices because each vertex needs to appear once per triangle.
    buffer.position     = new Float32Array( [] );
    buffer.uv           = new Float32Array( [] );
    buffer.in_Color     = new Uint8Array( [] );
    buffer.in_FaceColor = new Uint8Array( [] );
    buffer.normal       = new Float32Array( [] );
    buffer.in_Pow       = new Float32Array( [] );
    buffer.in_use_texture = new Uint8Array( [] );
    buffer.in_flat_color = new Uint8Array( [] );
    buffer.in_decal_texture = new Uint8Array( [] );
    buffer.in_Modulous = new Float32Array( [] );  // must match attrib_buftype[4]
    buffer.in_face_index = new Uint32Array( [] );
    buffer.in_Flags = new Uint8Array( [] );

    buffer.copies       = new Uint8Array( [] );
    buffer.types1 = new Uint16Array( [] );
    buffer.types2 = new Uint16Array( [] );
    buffer.typeDelta  = new Float32Array( [] );

    buffer.simplex = new Float32Array( [] );

    buffer.available = 0;
    buffer.used = 0;
    buffer.availableFaces = 0;
    buffer.usedFaces = 0;
    buffer.resultedPoints = [];

    buffer.clear = function() {
        this.used = 0;
        this.usedFaces = 0;
        // resultedPoints MUST be dropped too.
        //
        // addPoint pushes one object per vertex, each holding subarray views
        // into position/normal. Resetting only the counters left that list
        // growing across every rebuild, so a sector remeshed 50 times retained
        // 50 times its vertices -- and expand() walks the whole list to re-point
        // those views, so it got linearly slower as well. Streaming made this
        // fatal rather than merely wasteful: with sectors arriving and textures
        // landing, a client reached a 4GB heap and died in about 20 seconds,
        // having rendered one frame.
        //
        // Dropping them is safe: the points describe the build that is being
        // thrown away. A caller still holding one keeps its own object; it is
        // simply no longer updated when the buffers move, which is correct for
        // a vertex that no longer exists.
        this.resultedPoints.length = 0;
    }

    // WebGPU vertex formats don't allow Uint8x1, Int8x3, Uint16x3, etc.
    // Only attach attributes whose (type, size) maps to a real WebGPU format.
    // The skipped ones still live on `buffer.*` for CPU-side use.
    // WebGPU caps at 8 vertex buffers per pipeline; one buffer per attribute
    // in three.js. Keep this set ≤ 8 (in_face_index is the index, not counted).
    // `simplex` + `typeDelta` left out: smooth mesher path is dormant.
    const wgpuSafe = new Set( [
        "position", "uv", "normal",
        "in_Color", "in_FaceColor", "in_Pow", "in_Modulous",
        "in_Flags",
        "in_face_index",
    ] );
    attribs.forEach( (att,index)=>{
        if ( att === "copies" ) return;
        if ( !wgpuSafe.has( att ) ) return;
        buffer.geometry.setAttribute( att, new THREE.BufferAttribute( buffer[att], attrib_sizes[index], attrib_normalize[index] ) );
    } );
    // geometry.index intentionally NOT set here — markDirty assigns it only
    // when usedFaces > 0 (the smooth mesher uses addFace; the basic mesher
    // emits non-indexed triangles via addPoint).

    buffer.expand = function () {
        var newbuf;
        this.available = (this.available + 1) * 2;
        attribs.forEach( (att, index) => {
            if ( att === "in_face_index" ) return;
            newbuf = new attrib_buftype[index](
                new ArrayBuffer( this.available * ( attrib_bytes[index] * attrib_sizes[index] ) )
            );
            newbuf.set( buffer[att] );
            buffer[att] = newbuf;
            if ( att === "normal" ) {
                for ( var p of this.resultedPoints ) p.normalBuffer = newbuf.subarray( p.id * 3, p.id * 3 + 3 );
            }
            if ( att === "position" ) {
                for ( var p of this.resultedPoints ) p.vertBuffer = newbuf.subarray( p.id * 3, p.id * 3 + 3 );
            }
        } );
    };

    buffer.expandFaces = function () {
        var newbuf;
        this.availableFaces = ( this.availableFaces + 1 ) * 2;
        newbuf = new attrib_buftype[10]( new ArrayBuffer( this.availableFaces * ( attrib_bytes[10] * attrib_sizes[10] ) ) );
        newbuf.set( buffer.in_face_index );
        buffer.in_face_index = newbuf;
    };

    // usedFaces counts indices, not triangles (addFace increments it 3 times per face).
    buffer.markDirty = function () {
        const indexed = this.usedFaces > 0;
        attribs.forEach( (att, index) => {
            if ( att === "copies" ) return;
            if ( !wgpuSafe.has( att ) && att !== "in_face_index" ) return;
            if ( att === "in_face_index" && !indexed ) return;   // non-indexed: skip the empty index attr
            let attrib = this.geometry.getAttribute( att );
            // expand() swapped the typed array — install a fresh BufferAttribute
            if ( !attrib || attrib.array !== buffer[att] ) {
                attrib = new THREE.BufferAttribute( buffer[att], attrib_sizes[index], attrib_normalize[index] );
                this.geometry.setAttribute( att, attrib );
                if ( att === "in_face_index" ) this.geometry.index = attrib;
            } else {
                attrib.needsUpdate = true;
            }
        } );
        if ( indexed ) {
            this.geometry.setDrawRange( 0, this.usedFaces );
        } else {
            this.geometry.index = null;
            this.geometry.setDrawRange( 0, this.used );
        }
    };

     buffer.addPoint = function( v, t, tBase, c, fc, n, p, ut, flat, dt, mod, type1, type2, typeDelta ) {
         if( this.used >= this.available )
            this.expand();
            const u2 = this.used * 2;
            const u3 = this.used * 3;
            const u4 = this.used * 4;
        if( t ) {
            this.uv[u2+0] = t[tBase+0];
            this.uv[u2+1] = t[tBase+1];
        }
        else {
            this.uv[u2+0] = 0;
            this.uv[u2+1] = 0;
        }
        this.copies[this.used] = 0;

        this.position[u3 + 0 ] = v.x;
        this.position[u3 + 1 ] = v.y
        this.position[u3 + 2 ] = v.z

        if( c ) {
            const r = edgeColorOrder === "rgb" ? c.x : c.z;
            const b = edgeColorOrder === "rgb" ? c.z : c.x;
	        this.in_Color[u4 + 0 ] = colorByte( r );
   	     this.in_Color[u4 + 1 ] = colorByte( c.y );
      	  this.in_Color[u4 + 2 ] = colorByte( b );
	        this.in_Color[u4 + 3 ] = colorByte( c.w ); }

        if( fc ) {
        this.in_FaceColor[u4 + 0 ] = colorByte( fc.x );
        this.in_FaceColor[u4 + 1 ] = colorByte( fc.y );
        this.in_FaceColor[u4 + 2 ] = colorByte( fc.z );
        this.in_FaceColor[u4 + 3 ] = colorByte( fc.w ); }

        this.normal[u3 + 0] = n?n.x:0;
        this.normal[u3 + 1] = n?n.y:0;
        this.normal[u3 + 2] = n?n.z:1;

        this.in_Pow[ this.used ] = p;
        this.in_use_texture[ this.used ] = ut;
        this.in_flat_color[ this.used ] = flat;
        this.in_decal_texture[ this.used ] = dt;
        // Packed copy for GPU upload (single legal-format attribute).
        this.in_Flags[u4 + 0] = ut   ? 255 : 0;
        this.in_Flags[u4 + 1] = flat ? 255 : 0;
        this.in_Flags[u4 + 2] = dt   ? 255 : 0;
        this.in_Flags[u4 + 3] = 0;

        this.in_Modulous[u3 + 0] = mod[0];
        this.in_Modulous[u3 + 1] = mod[1];
        this.in_Modulous[u3 + 2] = 0;//mod.z;

        let result = {
            id:this.used++,
            normalBuffer:this.normal.subarray(u3,u3+3),
            vertBuffer:this.position.subarray(u3,u3+3),
            type1:type1, type2:type2, typeDelta:typeDelta, // saved just as meta for later
        }
        this.resultedPoints.push(result);
        return result;
    };

    buffer.copyPoint = function( p, n, bc, i, t, td ) {

	if( n && !this.copies[p]++ ) {
	        this.normal[p*3 + 0] = n[0];
        	this.normal[p*3 + 1] = n[1];
	        this.normal[p*3 + 2] = n[2];		

		this.simplex[p*3+0] = bc[0];
		this.simplex[p*3+1] = bc[1];
		this.simplex[p*3+2] = bc[2];

		this.types1[p*3+0] = t[0];//this.type1[p];
		this.types1[p*3+1] = t[1];//this.type2[p];
		this.types1[p*3+2] = t[2];//this.type1[p];
		this.types2[p*3+0] = t[3];//this.type1[p];
		this.types2[p*3+1] = t[4];//this.type1[p];
		this.types2[p*3+2] = t[5];//this.type1[p];
		this.typeDelta[p*3+0] = td[0];//this.typeDelta[p];
		this.typeDelta[p*3+1] = td[1];//this.typeDelta[p];
		this.typeDelta[p*3+2] = td[2];//this.typeDelta[p];

		return p; // first 'copy' doesn't need to be copied.
	}
//	else if( n ) {
//		if( Math.abs(this.normal[p*3+0] - n[0] )<0.0001 && Math.abs(this.normal[p*3+1]- n[1]) < 0.0001&& Math.abs(this.normal[p*3+2] - n[2]) < 0.0001 )
//			return p;
//	}

	if( bc && !this.copies[p]++ ) {
	
		this.simplex[p*3+0] = bc[0];
		this.simplex[p*3+1] = bc[1];
		this.simplex[p*3+2] = bc[2];
	
		this.types1[p*3+0] = t[0];//this.type1[p];
		this.types1[p*3+1] = t[1];//this.type2[p];
		this.types1[p*3+2] = t[2];//this.type1[p];
		this.types2[p*3+0] = t[3];//this.type1[p];
		this.types2[p*3+1] = t[4];//this.type1[p];
		this.types2[p*3+2] = t[5];//this.type1[p];
		//console.log( "First copy; set deltas:", td );
		this.typeDelta[p*3+0] = td[0];//this.typeDelta[p];
		this.typeDelta[p*3+1] = td[1];//this.typeDelta[p];
		this.typeDelta[p*3+2] = td[2];//this.typeDelta[p];
		return p; // first 'copy' doesn't need to be copied.
	}
        if( this.used >= this.available )
           this.expand();
           const u2 = this.used * 2;
           const u3 = this.used * 3;
           const u4 = this.used * 4;


        this.uv[u2+0] = this.uv[p*2+0];
        this.uv[u2+1] = this.uv[p*2+1];

       this.position[u3 + 0 ] = this.position[p*3 + 0 ];
       this.position[u3 + 1 ] = this.position[p*3 + 1 ];
       this.position[u3 + 2 ] = this.position[p*3 + 2 ];

       this.in_Color[u4 + 0 ] = this.in_Color[p*4 + 0 ] ;
       this.in_Color[u4 + 1 ] = this.in_Color[p*4 + 1 ] ;
       this.in_Color[u4 + 2 ] = this.in_Color[p*4 + 2 ] ;
       this.in_Color[u4 + 3 ] = this.in_Color[p*4 + 3 ];

       this.in_FaceColor[u4 + 0 ] = this.in_FaceColor[p*4 + 0 ];
       this.in_FaceColor[u4 + 1 ] = this.in_FaceColor[p*4 + 1 ];
       this.in_FaceColor[u4 + 2 ] = this.in_FaceColor[p*4 + 2 ];
       this.in_FaceColor[u4 + 3 ] = this.in_FaceColor[p*4 + 3 ];

       if(n){
        this.normal[u3 + 0] = n[0];
        this.normal[u3 + 1] = n[1];
        this.normal[u3 + 2] = n[2];
       } else {
        this.normal[u3 + 0] = this.normal[p*3 + 0];
        this.normal[u3 + 1] = this.normal[p*3 + 1];
        this.normal[u3 + 2] = this.normal[p*3 + 2];
       }

	if( bc ) {
		this.simplex[u3+0] = bc[0];
		this.simplex[u3+1] = bc[1];
		this.simplex[u3+2] = bc[2];
	

		this.types1[u3+0] = t[0];//this.type1[p];
		this.types1[u3+1] = t[1];//this.type2[p];
		this.types1[u3+2] = t[2];//this.type2[p];
		this.types2[u3+0] = t[3];//this.type2[p];
		this.types2[u3+1] = t[4];//this.type2[p];
		this.types2[u3+2] = t[5];//this.type2[p];
		//console.log( "2+ copy Setting type deltas:", td );
		this.typeDelta[u3+0] = td[0];//this.typeDelta[p];
		this.typeDelta[u3+1] = td[1];//this.typeDelta[p];
		this.typeDelta[u3+2] = td[2];//this.typeDelta[p];
	}
       this.in_Pow[ this.used ]            = this.in_Pow[ p ]           ;
       this.in_use_texture[ this.used ]    = this.in_use_texture[ p ]   ;
       this.in_flat_color[this.used]       = this.in_flat_color[p]      ;
       this.in_decal_texture[this.used]    = this.in_decal_texture[p]   ;
       this.in_Flags[u4 + 0]               = this.in_Flags[p * 4 + 0]   ;
       this.in_Flags[u4 + 1]               = this.in_Flags[p * 4 + 1]   ;
       this.in_Flags[u4 + 2]               = this.in_Flags[p * 4 + 2]   ;
       this.in_Flags[u4 + 3]               = this.in_Flags[p * 4 + 3]   ;
       this.in_Modulous[this.used * 3 + 0] = this.in_Modulous[p * 3 + 0];
       this.in_Modulous[this.used * 3 + 1] = this.in_Modulous[p * 3 + 1];
       this.in_Modulous[this.used * 3 + 2] = this.in_Modulous[p * 3 + 2];

       return this.used++;
   };

	// barycentric coordinate anchors.
	const face_i = [1,0,0];
	const face_j = [0,1,0];
	const face_k = [0,0,1];

    buffer.addFace = function( a,b,c, n, i, types, deltaTypes ){
        while( (this.usedFaces+3) >= this.availableFaces )
            this.expandFaces();

            a = this.copyPoint( a, n, face_i, i, types, deltaTypes );
            b = this.copyPoint( b, n, face_j, i, types, deltaTypes );
            c = this.copyPoint( c, n, face_k, i, types, deltaTypes );

        this.in_face_index[this.usedFaces++] = a;
        this.in_face_index[this.usedFaces++] = b;
        this.in_face_index[this.usedFaces++] = c;
    }

     //buffer.

     buffer.AddQuad = function( norm, P1,P2,P3,P4,faceColor,color,pow ) {
         const min = 0;
         const max = 1;
         this.addPoint( P1, undefined, undefined, color, faceColor, norm, pow, false, false, false, [min,min] );
         this.addPoint( P2, undefined, undefined, color, faceColor, norm, pow, false, false, false, [max,min] );
         this.addPoint( P3, undefined, undefined, color, faceColor, norm, pow, false, false, false, [min,max] );
         this.addPoint( P2, undefined, undefined, color, faceColor, norm, pow, false, false, false, [max,min] );
         this.addPoint( P4, undefined, undefined, color, faceColor, norm, pow, false, false, false, [max,max] );
         this.addPoint( P3, undefined, undefined, color, faceColor, norm, pow, false, false, false, [min,max] );
     }
     // pow/colour default rather than being left undefined. This matters in the
     // edge_only (glow) pass, which computes
     //     ea = pow( |0.25 - ma^2| * 4, in_Pow )  ...  g = min( 1, ea + eb )
     //     edgeOnlyRGB = g * in_Color
     // in_Pow controls how tightly the highlight hugs the edge. Passing
     // undefined wrote a non-value into the float attribute, and with an
     // exponent of zero pow(x,0) is 1 everywhere -- so g = 1 across the WHOLE
     // face and the full edge colour got added over every textured surface,
     // not just its border. Against the dark grid that reads as a cyan wash;
     // in a lit area, pale blue. The texture underneath was correct all along,
     // which is why it looked like a channel being amplified.
     //
     // Leaving c/fc undefined was the same class of bug: addPoint guards those
     // with `if(c)`, so the slots kept whatever the previous vertex left there.
     //
     // 200 and white match addSimpleQuadTex, which is why inventory cubes --
     // built by makeVoxCube through that function -- always looked right.
     buffer.AddQuadTexture = function( norm, P1,P2,P3,P4,textureCoords, pow ) {
         const min = 0;
         const max = 1;
         if( pow === undefined ) pow = 200;
         this.addPoint( P1, textureCoords.uv_array, 0, white, white, norm, pow, 255, false, false, [min,min] );
         this.addPoint( P2, textureCoords.uv_array, 2, white, white, norm, pow, 255, false, false, [max,min] );
         this.addPoint( P3, textureCoords.uv_array, 4, white, white, norm, pow, 255, false, false, [min,max] );
         this.addPoint( P2, textureCoords.uv_array, 2, white, white, norm, pow, 255, false, false, [max,min] );
         this.addPoint( P4, textureCoords.uv_array, 6, white, white, norm, pow, 255, false, false, [max,max] );
         this.addPoint( P3, textureCoords.uv_array, 4, white, white, norm, pow, 255, false, false, [min,max] );
     }
     buffer.addSimpleQuad = function( quad, color, faceColor, norm, pow ) {
         var min = 0;
         var max = 1;
         this.addPoint( quad[0], undefined, undefined, color, faceColor, norm, pow, false, false, false, [min,min] );
         this.addPoint( quad[1], undefined, undefined, color, faceColor, norm, pow, false, false, false, [max,min] );
         this.addPoint( quad[2], undefined, undefined, color, faceColor, norm, pow, false, false, false, [min,max] );
         this.addPoint( quad[1], undefined, undefined, color, faceColor, norm, pow, false, false, false, [max,min] );
         this.addPoint( quad[3], undefined, undefined, color, faceColor, norm, pow, false, false, false, [max,max] );
         this.addPoint( quad[2], undefined, undefined, color, faceColor, norm, pow, false, false, false, [min,max] );
     }
     const white = new THREE.Vector4( 0.5, 0, 0, 1 );
     buffer.addSimpleQuadTex = function( quad, uvs, norm, pow ) {
         var min = 0;
         var max = 1.0;
         this.addPoint( quad[0], uvs, 0, white, white, norm, pow, 255, false, false, [min,min] );
         this.addPoint( quad[1], uvs, 2, white, white, norm, pow, 255, false, false, [max,min] );
         this.addPoint( quad[2], uvs, 4, white, white, norm, pow, 255, false, false, [min,max] );
         this.addPoint( quad[1], uvs, 2, white, white, norm, pow, 255, false, false, [max,min] );
         this.addPoint( quad[3], uvs, 6, white, white, norm, pow, 255, false, false, [max,max] );
         this.addPoint( quad[2], uvs, 4, white, white, norm, pow, 255, false, false, [min,max] );
     }

     // Outward face normals for the unit cube below, named by the axis they
     // actually point along.
     //
     // Not THREE.Vector3Forward / Left / etc: those name the direction you would
     // travel, which is the opposite of a face's outward normal, and
     // Vector3Left/Right are additionally inverted from three's sense. Passing
     // them here gave the +Z face a -Z normal and the +X face a -X normal, while
     // Up/Down happened to come out right -- so the top and bottom of every
     // inventory cube lit correctly and all four sides lit inverted. The world
     // mesher had the identical bug; see the normals table in mesher.basic.js.
     const FACE_PX = Object.freeze( new THREE.Vector3(  1,  0,  0 ) );
     const FACE_NX = Object.freeze( new THREE.Vector3( -1,  0,  0 ) );
     const FACE_PY = Object.freeze( new THREE.Vector3(  0,  1,  0 ) );
     const FACE_NY = Object.freeze( new THREE.Vector3(  0, -1,  0 ) );
     const FACE_PZ = Object.freeze( new THREE.Vector3(  0,  0,  1 ) );
     const FACE_NZ = Object.freeze( new THREE.Vector3(  0,  0, -1 ) );

     // v1..v8 sit at +/-1 on each axis, so each quad below is identified by the
     // coordinate its four corners share:
     //   v1,v2,v3,v4  z=+1   v6,v5,v8,v7  z=-1
     //   v5,v6,v1,v2  y=+1   v3,v4,v7,v8  y=-1
     //   v5,v1,v7,v3  x=+1   v2,v6,v4,v8  x=-1
     buffer.makeVoxCube = function( size, voxelType ) {
        var v1 = new THREE.Vector3(1,1,1);
        var v2 = new THREE.Vector3(-1,1,1);
        var v3 = new THREE.Vector3(1,-1,1);
        var v4 = new THREE.Vector3(-1,-1,1);
        var v5 = new THREE.Vector3(1,1,-1);
        var v6 = new THREE.Vector3(-1,1,-1);
        var v7 = new THREE.Vector3(1,-1,-1);
        var v8 = new THREE.Vector3(-1,-1,-1);
        var quad;
        if( voxelType && voxelType.image
				   && (( voxelType.properties.DrawInfo & Voxelarium.ZVOXEL_DRAWINFO_SHADER ) == 0 )
           ) {
            var in_uvs = voxelType.textureCoords.uvs;
            var uvs = voxelType.textureCoords.uv_array;
            buffer.addSimpleQuadTex( quad=[v1.clone().multiplyScalar(size),v2.clone().multiplyScalar(size),v3.clone().multiplyScalar(size),v4.clone().multiplyScalar(size)]
                , uvs
                , FACE_PZ
                , 200 )
                quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();

            buffer.addSimpleQuadTex( quad = [v6.clone().multiplyScalar(size),v5.clone().multiplyScalar(size),v8.clone().multiplyScalar(size),v7.clone().multiplyScalar(size)]
                , voxelType.textureCoords.uvs
                , FACE_NZ
                , 200 )
                quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
            buffer.addSimpleQuadTex( quad = [v5.clone().multiplyScalar(size),v6.clone().multiplyScalar(size),v1.clone().multiplyScalar(size),v2.clone().multiplyScalar(size)]
                    , voxelType.textureCoords.uvs
                    , FACE_PY
                    , 200 )
                    quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
            buffer.addSimpleQuadTex( quad = [v3.clone().multiplyScalar(size),v4.clone().multiplyScalar(size),v7.clone().multiplyScalar(size),v8.clone().multiplyScalar(size)]
                    , voxelType.textureCoords.uvs
                    , FACE_NY
                    , 200 )
                    quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
            buffer.addSimpleQuadTex( quad = [v5.clone().multiplyScalar(size),v1.clone().multiplyScalar(size),v7.clone().multiplyScalar(size),v3.clone().multiplyScalar(size)]
                    , voxelType.textureCoords.uvs
                    , FACE_PX
                    , 200 )
                    quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
            buffer.addSimpleQuadTex( quad = [v2.clone().multiplyScalar(size),v6.clone().multiplyScalar(size),v4.clone().multiplyScalar(size),v8.clone().multiplyScalar(size)]
                    , voxelType.textureCoords.uvs
                    , FACE_NX
                    , 200 )
                    quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();

        }else {
        buffer.addSimpleQuad( quad=[v1.clone().multiplyScalar(size),v2.clone().multiplyScalar(size),v3.clone().multiplyScalar(size),v4.clone().multiplyScalar(size)]
            , voxelType && voxelType.properties.EdgeColor || new THREE.Vector4( 0.2, 0.0, 1, 1.0 )
            , voxelType && voxelType.properties.FaceColor || new THREE.Vector4( 0, 0, 0, 0.5 )
            , FACE_PZ
            , 200 )
            quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
        buffer.addSimpleQuad( quad = [v6.clone().multiplyScalar(size),v5.clone().multiplyScalar(size),v8.clone().multiplyScalar(size),v7.clone().multiplyScalar(size)]
            , voxelType && voxelType.properties.EdgeColor || new THREE.Vector4( 0.2, 1, 0, 1.0 )
            , voxelType && voxelType.properties.FaceColor || new THREE.Vector4( 0, 0, 0, 0.5 )
            , FACE_NZ
            , 200 )
            quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
        buffer.addSimpleQuad( quad = [v5.clone().multiplyScalar(size),v6.clone().multiplyScalar(size),v1.clone().multiplyScalar(size),v2.clone().multiplyScalar(size)]
                , voxelType && voxelType.properties.EdgeColor || new THREE.Vector4( 1, 0.0, 0, 1.0 )
                , voxelType && voxelType.properties.FaceColor || new THREE.Vector4( 0, 0, 0, 0.5 )
                , FACE_PY
                , 200 )
                quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
        buffer.addSimpleQuad( quad = [v3.clone().multiplyScalar(size),v4.clone().multiplyScalar(size),v7.clone().multiplyScalar(size),v8.clone().multiplyScalar(size)]
                , voxelType && voxelType.properties.EdgeColor || new THREE.Vector4( 0, 1, 1, 1.0 )
                , voxelType && voxelType.properties.FaceColor || new THREE.Vector4( 0, 0, 0, 0.5 )
                , FACE_NY
                , 200 )
                quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
        buffer.addSimpleQuad( quad = [v5.clone().multiplyScalar(size),v1.clone().multiplyScalar(size),v7.clone().multiplyScalar(size),v3.clone().multiplyScalar(size)]
                , voxelType && voxelType.properties.EdgeColor || new THREE.Vector4( 1, 0.0, 1, 1.0 )
                , voxelType && voxelType.properties.FaceColor || new THREE.Vector4( 0, 0, 0, 0.5 )
                , FACE_PX
                , 200 )
                quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
        buffer.addSimpleQuad( quad = [v2.clone().multiplyScalar(size),v6.clone().multiplyScalar(size),v4.clone().multiplyScalar(size),v8.clone().multiplyScalar(size)]
                , voxelType && voxelType.properties.EdgeColor || new THREE.Vector4( 1, 1, 0, 1.0 )
                , voxelType && voxelType.properties.FaceColor || new THREE.Vector4( 0, 0, 0, 0.5 )
                , FACE_NX
                , 200 )
                quad[0].delete(); quad[1].delete(); quad[2].delete(); quad[3].delete();
        }
        this.markDirty(  );
     }

     //var material = new THREE.MeshBasicMaterial( { color: 0xff0000 } );
     //var mesh = new THREE.Mesh( geometry, material );
     return buffer;
}




function updatePosition() {
    buffer.geometry.attributes.position.needsUpdate = true;
}
