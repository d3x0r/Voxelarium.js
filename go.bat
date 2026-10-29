: --inspect-brk 
:set VOX_PASS=overlay
:set VOX_NO_PLAYER_LIGHT=1
:set VOX_LIGHT_HELPER=1
:set VOX_LIGHT_AIM=down
:set VOX_DEBUG_FLAGS=1
:set VOX_WORLD=
set VOX_DAY=48 
set VOX_SUN_AZ=60 
set VOX_SUN_EL=25
: VOX_SMOOTH is gone - each voxel type declares `rigid`, so terrain meshes as an isosurface and manufactured shapes as cubes with nothing to switch
: this is a decent midlan... 1.0 is almost moon solar albedo
set VOX_EXPOSURE=0.5
: aces (filmic, familiar), neutral (default, holds colour), agx (most highlight headroom, most desaturation), linear/none (the old clipping).
set VOX_TONEMAP=aces
node  --import @d3x0r/sack-gui/import --import ./localStorage.mjs --import @d3x0r/sack-gui/document Voxelarium-Editor.js