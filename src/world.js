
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
            // Letters, not terrain. This is interface built out of voxels, and
            // two things follow from it:
            //
            //  - the basic mesher is the only pass it will ever see, whatever
            //    voxel type it is drawn with, so it must not route smooth types
            //    to an isosurface mesher that does not exist here;
            //  - the mouse CLICKS it instead of digging it. Without that, a
            //    right-click on a menu item erodes the letter.
            //
            // See mesher.basic.js and three.js/gameMouse.js.
            cluster.uiCluster = true;

			for( let x = 0; x < 8; x++ )
				cluster.setCube( x, 1, 0, v );
			
            return cluster;
		}

        createTextCluster( text, v, mesher, font, voxelUnitSize ) {
            var cluster = Voxelarium.Cluster(text.length*8,8,1);
            cluster.mesher = mesher;
            cluster.voxelUnitSize = voxelUnitSize || 20;
            cluster.getGeometryBuffer = Voxelarium.GeometryBufferMono;
            cluster.uiCluster = true;      // interface -- see createTextCursor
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
					cluster.uiCluster = true;      // interface -- see createTextCursor
					fonts.drawCharacter( cluster, {x:0,y:0}, v, ch, font )
			
				voxelTypeCache[ch] = [];//{ cluster: cluster, sector:sector, threeObject:threeObject };
				cluster.SectorList.forEach( (sector)=>{
					mesher.MakeSectorRenderingData( sector );
					voxelTypeCache[ch].push( { cluster: cluster, sector:sector, chars:[] } );
				} );
			}



			const newWord = new THREE.Object3D();

			const resultPhrase =  {
				object: newWord,

				// Re-point the existing child meshes rather than rebuilding
				// them.
				//
				// This used to remove every child and construct a new
				// THREE.Mesh per character on every call, each with a freshly
				// bound onBeforeRender and a fresh Vector3. The character
				// geometry is cached, so it looked cheap -- but a new Mesh is a
				// new RENDER OBJECT to the WebGPU backend, with its own bind
				// group and uniform buffer allocated on the device, and those
				// go away when the renderer disposes them rather than when the
				// Mesh is collected. A clock line re-set once per animation
				// frame is a few thousand device allocations a second.
				//
				// The meshes are interchangeable -- same material, and the
				// geometry is a reference into the per-character cache -- so a
				// character change is an assignment, and only a change in
				// LENGTH adds or removes anything.
				setText(text){
					const o = this.object;
					let n = 0;
					for( var i = 0; i < text.length; i++ ) {
						const ch = text.codePointAt(i);
						if( !voxelTypeCache[ch] ) {
							renderChar(ch);
						}
						const xofs = i*(8*voxelUnitSize);
						for( const data of voxelTypeCache[ch] ) {
							let mesh = o.children[n];
							if( !mesh ) {
								mesh = new THREE.Mesh( data.sector.solid_geometry.geometry, opts.shader );
								mesh.onBeforeRender = data.sector.solid_geometry.updateUniforms.bind( mesh, opts );
								o.add( mesh );
							} else
								mesh.geometry = data.sector.solid_geometry.geometry;
							mesh.userData = { cluster:data.cluster, sector:data.sector };
							mesh.position.set( xofs, 0, 0 );
							n++;
						}
					}
					// Whatever a shorter string no longer needs.
					for( var i = o.children.length - 1; i >= n; i-- )
						o.remove( o.children[i] );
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
