import {JSOX} from "jsox"
import {Voxelarium} from "./Voxelarium.core.js"
import {importJSOX} from "./importJSOX.js"
// Also publishes Voxelarium.VoxelType, which is how the type files reach it:
// they are fetched and eval'd rather than imported, so they have globals and
// nothing else. See the loader below.
import {VoxelType} from "./voxel.js"

var XMLHttpRequest =  globalThis.XMLHttpRequest;

const voxelEvents = {};

// Attribute defaults now live where they belong: VoxelType.properties, the base
// of the class chain (see src/voxel.js). mergedProperties() applies them to
// every subclass for free. This function only has to fill them in for the
// LEGACY object-literal form, which has no chain to inherit from.
function legacyDefaults( properties ) {
	const base = VoxelType.properties;
	for( const key of Object.keys( base ) )
		if( typeof properties[ key ] === "undefined" ) properties[ key ] = base[ key ];
	return properties;
}

// A coercion rather than a default, so it runs for both forms and AFTER the
// defaults: requireFoundation is a list, and one name is the common case, so a
// bare string is accepted and wrapped. null is NOT an empty list -- [] would say
// "accepts no footing at all", i.e. a thing that can never be placed.
function coerceAttributes( properties ) {
	if( typeof properties.requireFoundation === "string" )
		properties.requireFoundation = [ properties.requireFoundation ];
	return properties;
}

const voxels = {
	types : [],
	add( type, properties,reaction ) {
			// A VoxelType subclass says everything the three arguments used to:
			// static id / title / properties, and react() instead of the
			// `reaction` function. Both forms are accepted while the 244 type
			// files are being converted.
			if( typeof type === "function" && type.prototype instanceof VoxelType ) {
				const voxel = new type();
				this[ voxel.name ] = voxel;
				coerceAttributes( voxel.properties );

				// Placed HERE, at its own declared id, instead of by the loader.
				//
				// The loader used to compute the slot -- and got it wrong once in
				// each of its two code paths (`types[n]` with ten fetches in
				// flight; see the note further down), which wrote voxels over each
				// other and lost placed blocks on reload. The id is in the file
				// now, so nobody downstream has to agree about what it is.
				//
				// A collision is a real data bug: two files claiming one id means
				// one of them cannot be stored or restored at all.
				const prior = this.types[ voxel.ID ];
				if( prior && prior !== voxel )
					console.error( "[voxels] id", voxel.ID, "claimed by both",
						JSON.stringify( prior.name ), "and", JSON.stringify( voxel.name )
						+ " - the first is now unreachable" );
				this.types[ voxel.ID ] = voxel;

				this.on( "new", voxel );
				return voxel;
			}
        	//this.types.push(
			const voxelEvents = {};
			const proto = {
				 ID : this.types.length
			    , name : type
			    , properties : properties
				, reaction : reaction
			 	, createVoxelExtension : null
				, deleteVoxelExtension : null
				, textureCoords : {}
				, image : null
				, texture : null
				, textureData : null
				, on(event,arg) {
					if( "function" === typeof arg ) {
						if( event in voxelEvents ) {
							voxelEvents[event].push( arg );
						}else {
							voxelEvents[event] = [arg];
						}
					} else {
						if( event in voxelEvents ) {
							voxelEvents[event].forEach( cb=>cb(arg) );
						}
					}
				}
			}
			this[type] = proto;

			coerceAttributes( legacyDefaults( properties ) );
			this.on( "new", proto );
			return this[type];
	},
	on(event,arg) {
		if( "function" === typeof arg ) {
			if( event in voxelEvents ) {
				voxelEvents[event].push( arg );
			}else {
				voxelEvents[event] = [arg];
			}
		} else {
			if( event in voxelEvents ) {
				voxelEvents[event].forEach( cb=>cb(arg) );
			}
		}
	}
/*
Is_PlayerCanPassThrough = false;
Draw_TransparentRendering = false;
Draw_FullVoxelOpacity = true;
DrawInfo = VoxelGlobalSettings.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY;
ExtensionType = 0;
Is_VoxelExtension = false;
Is_HasAllocatedMemoryExtension = false;
MiningHardness = 1000.0f;
MiningType = 2;
Is_NoType = false;
Is_UserTypeTransformable = true;
Is_Harming = false;
FrictionCoef = 0.001;
Grip_Horizontal = 0.9;
Grip_Vertical = 0.0;
Is_SpaceGripType = false;
Is_KeepControlOnJumping = true;
HarmingLifePointsPerSecond = 0.0;
Is_Active = false;
Is_CanBeReplacedBy_Water = false;
Is_CanBeReplacedBy_GreenAcid = false;
Is_CanBeReplacedBy_MustardGaz = false;
Is_CombinableWith_GreenAcid = true;
Is_CanTriggerBomb = false;
Is_Liquid = false;
Is_Gaz = false;
Is_Interface_StoreBlock = false;
Is_Interface_PushBlock = false;
Is_Interface_PullBlock = false;
Is_Interface_GetInfo = false;
Is_Interface_SetInfo = false;
Is_Pumpable_ByPump_T1 = false;
Is_Pumpable_ByPump_T2 = false;
Is_Loadable_ByLoader_L1 = true;
BvProp_MoveableByTreadmill = true;
BvProp_FastMoving = false;
Is_Rideable = false;
Is_HasHelpingMessage = false;
BvProp_CanBePickedUpByRobot = true;
BvProp_XrRobotPickMinLevel = 1;
BvProp_PrRobotReplaceMinLevel = 0;
BvProp_PrRobotPickMinLevel = 0;
BvProp_PrRobotMoveMinLevel = 0;
BvProp_AtomicFireResistant = false;
BvProp_EgmyT1Resistant = false;
LiquidDensity = 0.0;
BlastResistance = 1;
FabInfo = null;
Documentation_PageNum = 0;
*/

}
Voxelarium.Voxels = voxels;

Voxelarium.Voxels.types.push(
Voxelarium.Voxels.add( "Void", {
      Is_PlayerCanPassThrough : true,
      Draw_TransparentRendering : false,
      Draw_FullVoxelOpacity : false,
      DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_VOID,
      Is_Harming : false,
      FrictionCoef : 0.0001,
      Grip_Vertical : 0.0,
      Grip_Horizontal : 0.8,
      Is_SpaceGripType : false,
      Is_KeepControlOnJumping : true,
      Is_Active : false,
      Is_CanBeReplacedBy_Water : true,
      Is_CombinableWith_GreenAcid : false,
      Is_CanBeReplacedBy_GreenAcid : true,
      Is_CanBeReplacedBy_MustardGaz : true,
      BvProp_CanBePickedUpByRobot : false,
      BvProp_XrRobotPickMinLevel : 255,
      BvProp_PrRobotReplaceMinLevel : 0,
      BvProp_PrRobotPickMinLevel : 255,
      BvProp_PrRobotMoveMinLevel : 0,
      BvProp_AtomicFireResistant : true,
      Is_Liquid : false,
      Is_Gaz : true,
      Is_Loadable_ByLoader_L1 : false,
      BvProp_MoveableByTreadmill : false,
      BvProp_EgmyT1Resistant : false,
      LiquidDensity : 0.0,
} ) );

let loadList = [];
let loaded = 0;
let loading = 0;

Voxelarium.Voxels.getIndex = function( type ) {
	var types = Voxelarium.Voxels.types;
	return types.findIndex( (v)=>v === type );
}

Voxelarium.Voxels.load = async function( m, cb, req ) {
	var n = 1
	const { sack } = await import("@d3x0r/sack-gui").catch( err=>({sack:null }));
	const http = sack?.HTTP;

	importJSOX( new URL( "./voxels/inventory.jsox", import.meta.url ).href ).then( (content)=>{
		loadList = content;
		loaded = 0;
		loading = 0;
		loadAVoxel( n );
	})
	//xhrObj = new XMLHttpRequest();
	//var xhrObj2 = new XMLHttpRequest();

async function loadAVoxel( n ) {
	if( (loading+loaded+1) > req ) {
		// required means we can trigger the callback sooner than loading the full set...
		if( loaded+1 > req ) {
			let n;
			for( n = 0; n < req; n++ ) if( !Voxelarium.Voxels.types[n]) break;
			if( n === req ) {
				if( cb ) cb();
				cb = null;
			}
		}
	}
	loading++;
	const index = loaded+loading;
	if( loading < 10 && (loading+loaded< loadList.length)) {
		loadAVoxel( n+1 );
	}

	// Every exit from here shares this tail: hand the slot back, then either
	// start the next fetch or, if this was the last one in flight, fire the
	// callback. It was written out five times with differences between the
	// copies -- two of them forgot the `loading--`, which leaks the in-flight
	// count: a voxel with no PNG left `loading` permanently above zero, so the
	// completion callback could only ever fire through the `req` early-trigger
	// above. The arithmetic is unchanged by fixing it, since this moves one
	// count from `loading` to `loaded` and `index` is the sum of the two.
	function next() {
		loading--;
		loaded++;
		if( loading < 10 && (loading + loaded < loadList.length) )
			loadAVoxel( n + 1 );
		else if( loading === 0 ) {
			if( cb ) cb();
			cb = null;
		}
	}

	// The type files are MODULES now, not text to eval.
	//
	// They used to be fetched and eval'd -- over XHR in the browser, over sack's
	// HTTP client under sack-gui -- which cost three things: two hand-maintained
	// copies of the same load sequence, a type whose array slot was computed by
	// the loader rather than declared by the file, and arbitrary code executed
	// from whatever answered the request. import() replaces all three. One line,
	// both paths, and the file registers itself: Voxels.add() places it at its
	// own `static id`.
	//
	// Relative dynamic import already works on both paths -- inventory.jsox and
	// meshLayer.jsox are loaded exactly this way, under sack-gui too, through
	// sack.vfs's import hook.
	//
	// The files still read `Voxelarium` and `THREE` as globals, as they did when
	// they were eval'd. Voxelarium is published here rather than left to
	// whichever entry point ran first: Voxelarium-single-view.js and
	// -dual-view.js set only `window.Voxelarium`.
	globalThis.Voxelarium ??= Voxelarium;
	let t;
	try {
		await import( `./voxels/voxel_${index}.js` );
		t = Voxelarium.Voxels.types[ index ];
		// Imported, but nothing landed in the slot -- the file's `static id`
		// disagrees with its own filename. Not cosmetic: index == voxel id is
		// what the sector codec writes, so a type at the wrong index cannot be
		// stored or restored.
		if( !t ) throw new Error( "registered no type at index " + index
			+ " (does its static id match the filename?)" );
	} catch( err ) {
		// One bad voxel must not cost every voxel after it. The eval path threw
		// on the line after, which killed the whole load chain.
		console.error( "[voxels] voxel_" + index + ".js did not load:", err.message );
		next();
		return;
	}

	if (XMLHttpRequest) {
		const xhrObj = new XMLHttpRequest();
		xhrObj.open('GET', `./src/voxels/images/voxel_${index}.png`);
		xhrObj.responseType = "blob";
		xhrObj.onerror = (err) => {
			console.log( "[voxels] voxel_" + index + ".png failed:", err );
			next();
		}
		xhrObj.onload = () => {
			if (!(xhrObj.status === 200 && xhrObj.response.size > 0)) { next(); return; }
			t.image = new Image();
			const reader = new FileReader();
			reader.onload = ( e ) => {
				t.image.src = t.textureData = e.target.result;
				t.image.onerror = (err) => { console.log("image load error?", err) }
				// Wait for the decode before adding to the atlas: the <img> has
				// no width until then, and the atlas needs its size.
				t.image.onload = () => {
					t.textureCoords = Voxelarium.TextureAtlas.add(t.image)
					t.on("load", t);
				}
				next();
			};
			reader.readAsDataURL(xhrObj.response);
		}
		xhrObj.send(null);
	} else {
		http.get({
			hostname: location.hostname,
			port: location.port,
			path: `/src/voxels/images/voxel_${index}.png`,
			onReply(reply) {
				const img = sack.Image(reply.bytes)
				// Keep the decoded image on the type, not just its atlas coords.
				// The browser path does this implicitly because it builds t.image
				// as an <img> and hands THAT to the atlas; here the decode
				// produces a local, so without this the type has coords but no
				// .image -- and every consumer gates the textured path on
				// `voxelType.image` being truthy (geometrybuffer.makeVoxCube, the
				// basic mesher), so the cubes silently fall through to the
				// untextured branch and render as edge-highlight outlines.
				t.image = img;
				try {
					t.textureCoords = Voxelarium.TextureAtlas.add(img)
					t.on("load", t);
				} catch( err ) {
					// This catch is why a broken atlas looks like "no textures"
					// instead of an error: the voxel keeps going without
					// textureCoords, so its faces get use_texture=false and
					// render as the modulous edge highlight.
					console.error( "[voxels] atlas add FAILED for voxel_" + index
						+ " - this voxel will render untextured:", err.message,
						"| atlas inited:", !!Voxelarium.TextureAtlas.canvas );
				}
				next();
			}
		});
	}
		//require( `./voxels/voxel_${n}.js` )
	}
}

//Voxelarium.Voxels.types[0] = Voxelarium.Voxels.types.Void;
//Voxelarium.Voxels.types[1] = Voxelarium.Voxels.types["BlackRock Blue"];
export { voxels };
