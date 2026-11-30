// Entry point for the world generation service.
//
//   node --import sack.vfs/import services/worldgen/server/server.mjs
//
// or services/worldgen/go.bat. WORLDGEN_PORT overrides the default 7998, and
// WORLDGEN_STORE overrides where world descriptors are kept.
//
// This runs apart from the voxelarium server on purpose: generation is pure
// CPU with no shared state, so it can be restarted, moved to another machine,
// or run several times over without the game server noticing.

import { protocol } from "./protocol.mjs";
import * as generators from "./generators/index.mjs";

console.log( "worldgen: generators ->",
	generators.list().map( g => g.name + " v" + g.version ).join( ", " ) );
console.log( "worldgen: listening on", protocol.port ?? process.env.WORLDGEN_PORT ?? 7998 );

export { protocol };
