"use strict";
import THREE from "../three.loader.js"
import {sack} from "@d3x0r/sack-gui"

import {Voxelarium} from "./Voxelarium.core.js"

Voxelarium.TextureAtlas = {
    texture : null,
    texture_count : 0,
    texture_size : 0,
    renderTarget : null,
    canvas : null,
    context : null,
    texture : null,
    x_ofs : 0,
    y_ofs : 0,
    init : function( count, size ) {
        // init() replaces canvas+texture wholesale, so a second call silently
        // discards everything add() has blitted so far.
        if( this.canvas )
            console.warn( "[atlas] init() called AGAIN - discarding", this.x_ofs, this.y_ofs, "already-added tiles" );
        console.log( "[atlas] init( count=" + count + ", size=" + size + " )" );
        this.texture_count = count;
        this.texture_size = size;
        this.canvas = sack.Image( 2048, 2048 );
        //this.canvas = document.createElement('canvas');
        //this.canvas.width = 2048;
        //this.canvas.height = 2048;
        //this.context = this.canvas.getContext('2d');
        //this.context.fillStyle="clear";
        //this.context.fillRect(0,0,2048,2048);
        //this.context.clearRect(20,20,100,50);
        const pixels = this.canvas.imageSurface();
        this.texture = new THREE.DataTexture(
            pixels,
            this.canvas.width,
            this.canvas.height,
            THREE.RGBAFormat,
            THREE.UnsignedByteType
        );
        this.texture.magFilter = THREE.NearestFilter;
        this.texture.minFilter = THREE.NearestFilter;
        this.texture.needsUpdate = true;

        // No mipmaps. This is a sparse atlas: 32x32 tile slots in a 2048x2048
        // surface, with only ~250 voxel types, so most of it is untouched
        // memory -- black, alpha 0. Mip generation averages across tile
        // boundaries and into all that emptiness, so distant faces get darker,
        // desaturated and partly transparent, and whatever is behind them
        // bleeds through. Close-up geometry samples near mip 0 and looks fine,
        // which is why the inventory looked correct while the world did not.
        //
        // Proper mipmaps here need per-tile padding (or an array texture, one
        // layer per tile) so no level can sample a neighbour. Until then,
        // nearest sampling also suits the pixel-art source better.
        this.texture.magFilter      = THREE.NearestFilter;
        this.texture.minFilter      = THREE.NearestFilter;
        this.texture.generateMipmaps = false;

        // imageSurface() is height * pwidth * 4, where pwidth is the ALLOCATED
        // row width. DataTexture has no stride concept and assumes width*4, so
        // a mismatch skews every row without erroring.
        const expect = this.canvas.width * this.canvas.height * 4;
        console.log( "[atlas] surface", pixels.length, "bytes, expected", expect,
            pixels.length === expect ? "(stride ok)" : "(STRIDE MISMATCH - rows will skew)" );
        //this.texture = new THREE.Texture(this.canvas)
        //this.texture.magFilter = THREE.NearestFilter;
        //this.texture.minFilter = THREE.NearestFilter;
    	  //this.texture.needsUpdate = true;

    },
    // Zeroed coordinates for a tile that could not be placed. Same shape the
    // atlas-full path returns, so callers need no new case.
    add : function( image )
   {
       // The usual failure is add() landing before init(), in which case this
       // throws on canvas.drawImage and voxels.js swallows it -- the voxel then
       // has no textureCoords, so its faces are emitted with use_texture=false
       // and the shader falls through to the modulous edge highlight.
       // These guards must RETURN, not just log.
       //
       // They used to fall through to the drawImage below, which hands the bad
       // value to the native blit -- and that does
       // `args[0]->ToObject(context).ToLocalChecked()` (sack_image_module.cc
       // :934). ToObject on a non-object returns an EMPTY MaybeLocal and
       // ToLocalChecked aborts the whole process: "FATAL ERROR:
       // v8::ToLocalChecked Empty MaybeLocal". So a voxel PNG that failed to
       // download -- which happens when the server drops a keep-alive
       // connection mid-request -- took the client down with it.
       //
       // Returning zeroed coords instead leaves the voxel untextured, which is
       // what the rest of the code already copes with: no textureCoords means
       // faces are emitted with use_texture=false and the shader falls back to
       // the modulous edge highlight.
       if( !this.canvas ) {
           console.error( "[atlas] add() BEFORE init() - no canvas yet; this tile is lost" );
           return emptyCoords();
       }
       if( !image || !image.width || !image.height ) {
           console.error( "[atlas] add() got no usable image:", image,
               "- skipping the blit; this voxel will render untextured" );
           return emptyCoords();
       }
       if( this.addLogged === undefined || this.addLogged < 3 ) {
           this.addLogged = ( this.addLogged || 0 ) + 1;
           console.log( "[atlas] add #" + this.addLogged, image.width + "x" + image.height,
               "-> slot", this.x_ofs + "," + this.y_ofs );
       }

       var coords = {
           uvs : new Array(8),
           uv_array : null,
           coord : { position : { x : 0, y : 0 }, size : {x : 0,y:0 } }
       }
       if( this.y_ofs >= 32 )
       {
           for(  var n = 0; n < 8; n++ )
               uvs[n] = 0;
           coords.coord.position.x = 0;
           coords.coord.position.y = 0;
           coords.coord.size.x = 0;
           coords.coord.size.y = 0;
           return coords;
       }
       var scalar = 1.0 / ( this.texture_count);
       //Log.log( "output texture to atlas... {0} {1}", x_ofs, y_ofs );
       coords.coord.position.x = ( scalar ) * this.x_ofs;
       coords.coord.position.y = ( scalar ) * this.y_ofs;
       coords.coord.size.x = ( scalar );
       coords.coord.size.y = ( scalar );

       coords.uvs[0 * 2 + 0] = ( scalar ) * this.x_ofs;
       coords.uvs[0 * 2 + 1] = 1-(( scalar ) * this.y_ofs);
       coords.uvs[1 * 2 + 0] = coords.uvs[0 * 2 + 0] + ( scalar );
       coords.uvs[1 * 2 + 1] = coords.uvs[0 * 2 + 1];
       coords.uvs[2 * 2 + 0] = coords.uvs[0 * 2 + 0];
       coords.uvs[2 * 2 + 1] = (coords.uvs[0 * 2 + 1] - ( scalar ));
       coords.uvs[3 * 2 + 0] = coords.uvs[1 * 2 + 0];
       coords.uvs[3 * 2 + 1] = coords.uvs[2 * 2 + 1];

       var in_uvs = coords.uvs;
       coords.uv_array = [in_uvs[1*2+0]
                   ,in_uvs[1*2+1]
                   ,in_uvs[0*2+0]
                   ,in_uvs[0*2+1]
                   ,in_uvs[3*2+0]
                   ,in_uvs[3*2+1]
                   ,in_uvs[2*2+0]
                   ,in_uvs[2*2+1]
               ];

       this.canvas.drawImage( image, this.texture_size * this.x_ofs, this.texture_size * this.y_ofs, this.texture_size, this.texture_size );
       //this.context.drawImage( image, this.texture_size * this.x_ofs, this.texture_size * this.y_ofs, this.texture_size, this.texture_size )

       this.texture.needsUpdate = true;

       this.x_ofs++;
       if( this.x_ofs == this.texture_count )
       {
           this.x_ofs = 0;
           this.y_ofs++;
       }
//		const png = this.canvas.png;
  //      	sack.Volume().write( "frame"+(zz++)+".png", png );
       return coords;
   }
}


// Zeroed coordinates for a tile that could not be placed -- same shape as the
// atlas-full path already returns, so callers need no new case.
function emptyCoords() {
    const coords = {
        uvs : new Array( 8 ).fill( 0 ),
        uv_array : new Array( 8 ).fill( 0 ),
        coord : { position : { x:0, y:0 }, size : { x:0, y:0 } },
    };
    return coords;
}

var zz = 1;