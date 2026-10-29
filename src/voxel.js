import { Voxelarium } from "./Voxelarium.core.js"
// For the DrawInfo default below. `static properties` is evaluated when this
// class is DEFINED, i.e. at module load, while the old attributeDefaults() read
// the constant lazily inside a function call and so never had to say this. The
// constants are installed as a side effect of this module (see Voxelarium.D),
// and without it the default would quietly be undefined.
import "./constants.js"

// Base class for a voxel type.
//
// Replaces the anonymous `proto` object literal that Voxels.add() used to build
// per type. Three things that were awkward there become ordinary here:
//
//   - on() lived on every type object instead of on a shared prototype.
//   - "what kind of thing is this" had nowhere to live, so it was guessed back
//     out of the artwork (see src/voxels/meshLayer.jsox) and then stamped onto
//     244 files one at a time.
//   - behaviour was a `reaction` function passed as a third argument, which
//     nothing could inherit or extend.
//
// An ARCHETYPE is just an intermediate class: `class Conveyor extends Machine`,
// with Machine extending this. That is the whole mechanism -- no registry of
// archetype names, no merge rules beyond the ones JS already has for classes.
//
// A subclass declares:
//   static id          the voxel id. EXPLICIT, not implied by filename or load
//                      order: the sector codec stores this number, and when it
//                      drifted from the file index once before, placed blocks
//                      came back as Void on reload.
//   static title       the display name. Free-form -- spaces, trailing spaces,
//                      duplicates are all fine, because nothing looks a type up
//                      by it. Deliberately NOT derived from the class name, and
//                      the class name not derived from it: five types are
//                      titled "To discard", so that mapping is not injective in
//                      either direction.
//   static properties  the declarative attributes (DrawInfo, rigid, shape,
//                      foundation, MiningHardness, ...). Merged down the class
//                      chain; see mergedProperties below.
//
// and may override react().
export class VoxelType {
	static id = -1;
	static title = "";

	// The base of the property chain, which makes it the place DEFAULTS live.
	//
	// That is the one thing the class is unambiguously better at than the object
	// literal it replaced: mergedProperties() merges base-to-leaf, so a value
	// here IS the default for every type, and a subclass declaring the same key
	// overrides it. No separate pass walking 244 property bags to fill holes, and
	// an archetype halfway down the chain can re-default for its own kind.
	//
	// New-style attributes are lower case -- the capitalised ones (DrawInfo,
	// EdgeColor, MiningHardness) are C++ legacy.
	//
	//   shape              path to a mesh to load. PRE-EMPTS rigid: a type that
	//                      draws its own geometry belongs to neither voxel
	//                      mesher. `rigid` is the degenerate case -- "a cube".
	//   foundation         the NAME of the footing this type provides. A name
	//                      rather than a boolean so several types can offer the
	//                      same one ("deck", "rail bed") without anything
	//                      enumerating them.
	//   requireFoundation  names of footings this type accepts under it. A LIST:
	//                      a machine that can sit on either a deck or bare rock
	//                      is the normal case. A bare string is wrapped by
	//                      voxels.js, since one name is the common case.
	//
	// null is NOT an empty list: [] would say "accepts no footing at all", i.e.
	// a thing that can never be placed. `rigid` has no default on purpose --
	// meshLayers.js tests `typeof rigid === "boolean"`, so absent means "says
	// nothing" and falls through to the table.
	//
	// Nothing enforces foundation/requireFoundation yet; see the placement
	// supervisor section in TODO.md for why the server has to be the authority.
	static properties = {
		DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY,
		shape : null,
		foundation : null,
		requireFoundation : null,
	};

	// Flat-merge `static properties` from the base of the chain to the leaf.
	//
	// FLAT, not a prototype chain, for two reasons. Inherited properties do not
	// enumerate, and these are enumerated -- Voxelarium.db.js ships a type's
	// attributes over the wire. And a subclass declaring `static properties`
	// REPLACES the base's rather than extending it, which is the opposite of
	// what an archetype means, so the merge has to be explicit anyway.
	//
	// Derived wins over base, key by key.
	static mergedProperties( cls ) {
		const chain = [];
		for( let c = cls; c && c !== Object; c = Object.getPrototypeOf( c ) ) {
			// Own property only: reading `c.properties` would see the base's
			// through the class chain and merge it once per level.
			if( Object.hasOwn( c, "properties" ) ) chain.push( c.properties );
			if( c === VoxelType ) break;
		}
		const out = {};
		for( let i = chain.length - 1; i >= 0; i-- ) Object.assign( out, chain[ i ] );
		return out;
	}

	constructor() {
		const cls = new.target;

		// Kept under the old names: every consumer in the tree reads `.ID`,
		// `.name`, `.properties`, `.image`, `.textureCoords` off a type, and
		// renaming them is a separate change from introducing the class.
		this.ID = cls.id;
		this.name = cls.title;
		this.properties = VoxelType.mergedProperties( cls );

		this.textureCoords = {};
		this.image = null;
		this.texture = null;
		// The texture as a data: URL, set by the loader, and the one part of a
		// type that still travels over the wire as-is (src/voxelWire.js).
		//
		// There was a `codeData` beside it -- the type's own source text, which
		// existed only because the loader fetched it as text and the db shipped
		// it to be eval'd. Both of those are gone, so it is too.
		this.textureData = null;

		this.createVoxelExtension = null;
		this.deleteVoxelExtension = null;

		// Per-type subscriptions. Was a closure variable captured by each
		// proto's on(); an instance field says the same thing and lets on()
		// live on the prototype.
		this.events = {};
	}

	// Subscribe when `arg` is a function, dispatch otherwise -- the same
	// overload the rest of the tree uses (see sack.vfs/Events).
	on( event, arg ) {
		if( "function" === typeof arg ) {
			if( event in this.events ) this.events[ event ].push( arg );
			else this.events[ event ] = [ arg ];
		} else if( event in this.events ) {
			this.events[ event ].forEach( cb => cb( arg ) );
		}
	}

	// The type's own behaviour, for subclasses to override.
	//
	// Separate from on(), which is for outside subscribers: this is what an
	// archetype exists to provide, and a subclass overriding it is the point of
	// the class chain. Dispatches to any "react" subscribers so the two
	// mechanisms stay one thing; returning false means "nothing happened",
	// matching the old `reaction` argument.
	react( self, tick ) {
		if( this.events.react ) this.on( "react", { self, tick } );
		return false;
	}
}

Voxelarium.VoxelType = VoxelType;
