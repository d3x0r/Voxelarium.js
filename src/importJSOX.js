import {JSOX} from "jsox"

// Load a .jsox data file from either kind of server.
//
// The sack.vfs server (and sack-gui's import hook) wraps a .jsox file as a
// module -- `export default <parsed content>` -- so a plain dynamic import()
// works there. A plain static file server (python -m http.server, npx serve,
// GitHub Pages...) serves it as text or octet-stream instead, and the browser's
// strict module MIME check rejects the import before a byte is evaluated.
//
// So: try the import, and when it is refused fetch the raw text and parse it
// here. The fallback is only ever reached in a browser; under sack-gui the
// import succeeds.
//
// `url` must be absolute -- pass new URL( "x.jsox", import.meta.url ) -- because
// a relative specifier would resolve against THIS file, not the caller.
export async function importJSOX( url ) {
	try {
		return ( await import( url ) ).default;
	} catch( err ) {
		if( typeof fetch !== "function" ) throw err;
		const res = await fetch( url );
		if( !res.ok ) throw new Error( "importJSOX: " + url + " -> HTTP " + res.status );
		return JSOX.parse( await res.text() );
	}
}
