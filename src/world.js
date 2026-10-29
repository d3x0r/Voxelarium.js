
import {Voxelarium} from "./Voxelarium.core.js"

import  "./cluster.js"
import {fonts} from "./voxel.fonts.js";

const typeCache = new Map();
Voxelarium.World = newWorld;
function newWorld() {
	return new World();
}
class World {
        clusters = [];

        // `id` makes the cluster persistent -- its sectors load from and save to
        // the server, keyed under it. It must be STABLE across sessions, so it
        // is a caller's decision, not a generated value: an id minted per run
        // would write each session's edits to a fresh key and read back nothing.
        // Omit it for throwaway clusters (createTextCluster and friends), which
        // should never reach the server.
        createCluster( mesher, voxelUnitSize, id, generated ) {
            var cluster = Voxelarium.Cluster(32,32,32,
                { id:id || null, generated:!!generated });
            cluster.mesher = mesher;
            cluster.voxelUnitSize = voxelUnitSize || 20;
            cluster.getGeometryBuffer = Voxelarium.Settings.use_basic_material
                ? Voxelarium.GeometryBasicBuffer
                : Voxelarium.GeometryBuffer;
            this.clusters.push( cluster );
            return cluster;
        }

		createTextCursor( opts ){
			const font = opts.font || Voxelarium.Fonts.TI99;
			const voxelUnitSize = opts.voxelUnitSize || 1;
			const v = opts.voxelType || Voxelarium.Voxels.BlackRockType
            var cluster = Voxelarium.Cluster(8,8,1);
            cluster.mesher = opts.mesher ;
            cluster.voxelUnitSize = voxelUnitSize;
            cluster.getGeometryBuffer = Voxelarium.GeometryBufferMono;
            // Letters, not terrain: the basic mesher is the only pass these ever
            // see, whatever voxel type they are drawn with. See mesher.basic.js.
            cluster.cubesOnly = true;

			for( let x = 0; x < 8; x++ )
				cluster.setCube( x, 1, 0, v );
			
            return cluster;
		}

        createTextCluster( text, v, mesher, font, voxelUnitSize ) {
            var cluster = Voxelarium.Cluster(text.length*8,8,1);
            cluster.mesher = mesher;
            cluster.voxelUnitSize = voxelUnitSize || 20;
            cluster.getGeometryBuffer = Voxelarium.GeometryBufferMono;
            cluster.cubesOnly = true;      // letters -- see createTextCursor
            this.clusters.push( cluster );
            //var sector = cluster.createSector( 0, 0, 0 );
            var pos = { x:0, y:0};

            for( var n = 0; n < text.length; n++ ) {
                var ch = text.codePointAt(n);

                var w = fonts.drawCharacter( cluster, pos, v, ch, font )
                pos.x += w;
            }


            return cluster;
        }
	
        createDynamicTextCluster( text, opts ) {
			const v = opts.type;
			const mesher = opts.mesher;
			const font = opts.font;
			const voxelUnitSize = opts.size || 1;

			let voxelTypeCache_ = typeCache.get(v);
			if( !voxelTypeCache_ ) typeCache.set(v,voxelTypeCache_ = []);
			let voxelTypeCache = voxelTypeCache_.find( vtc=>vtc.voxelUnitSize===voxelUnitSize)
			if( !voxelTypeCache ) voxelTypeCache_.push( voxelTypeCache = {voxelUnitSize:voxelUnitSize,cache:{}})
			voxelTypeCache = voxelTypeCache.cache

			function renderChar( ch ) {
					var cluster = Voxelarium.Cluster(8,8,1);
				cluster.mesher = mesher;
					cluster.voxelUnitSize = voxelUnitSize;
					cluster.getGeometryBuffer = Voxelarium.GeometryBufferMono;
					cluster.cubesOnly = true;      // letters -- see createTextCursor
					fonts.drawCharacter( cluster, {x:0,y:0}, v, ch, font )
			
				voxelTypeCache[ch] = [];//{ cluster: cluster, sector:sector, threeObject:threeObject };
				cluster.SectorList.forEach( (sector)=>{
					mesher.MakeSectorRenderingData( sector );
					voxelTypeCache[ch].push( { cluster: cluster, sector:sector, chars:[] } );
				} );
			}



			const newWord = new THREE.Object3D();

			function putch(word, xofs, ch ) {
				// reuse the same cached geometry for the character.
				for( const data of voxelTypeCache[ch] ) {
					const threeObject = new THREE.Mesh( data.sector.solid_geometry.geometry, opts.shader );
					threeObject.userData = {
						cluster:data.cluster,
						sector:data.sector
					}
					threeObject.onBeforeRender = data.sector.solid_geometry.updateUniforms.bind( threeObject, opts );
					//objectData.chars.push( threeObject );
					//threeObject.onBeforeRender = data.sector.solid_geometry.updateUniforms.bind( data.sector.THREE_solid, opts );
					threeObject.position.add( new THREE.Vector3( xofs, 0, 0 ) );
					word.add( threeObject );
				}
			}


			const resultPhrase =  {
				object: newWord,
				
				setText(text){
					const o = this.object;
					for( var i = o.children.length - 1; i >= 0; i--) {
						o.remove(o.children[i]);
					}


					//newWord.userData = objectData;
					for( var n = 0; n < text.length; n++ ) {
						var ch = text.codePointAt(n);
						if( !voxelTypeCache[ch] ) {
							renderChar(ch);
						}
						putch( o, n*(8*voxelUnitSize), ch );
					}

					
				},
				mouseOver( ray ) {
					console.log( "detect if the mouse is voer this?" );
				}
			}

			resultPhrase.setText( text );
			return resultPhrase;
			// so it can be added to the scene?
		}

    }
