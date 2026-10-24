: World generation service. Runs apart from goserver.bat on purpose --
: generation is pure CPU with no shared state, so it can be restarted or moved
: without the game server losing anything.
set EXTRA_ARGS=
:set EXTRA_ARGS=--inspect=:9229

: default 7998; WORLDGEN_URL on the game server side must agree
:set WORLDGEN_PORT=7998
: where world descriptors live (ids, seeds, generator versions -- not voxels)
:set WORLDGEN_STORE=.data/worlds.jsox

node %EXTRA_ARGS% --import sack.vfs/import services/worldgen/server/server.mjs
%0
