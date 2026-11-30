@echo off
REM Same as go.bat with Voxelarium.Settings.VR on.
REM
REM Settings come from the environment because the updateVoxelariumSettings()
REM hook in Voxelarium.js only works for the browser pages -- under ESM the
REM imported module finishes evaluating before the importer can define that
REM global. See envFlag() in Voxelarium.js. Other flags: VOX_ALTSPACE,
REM VOX_BASIC_MATERIAL, VOX_VIVE.
REM
REM NOTE: the VR path in Voxelarium-Editor.js is written against the legacy
REM WebVR shape -- an `effect` wrapper with submitFrame(), plus ViveController.
REM sack-gui does not provide that; it exposes a native OpenXR binding as
REM sack.xr, with a JS layer at @d3x0r/sack-gui/xr and /xr-three. So expect
REM this to need rewiring to that, not to just work.

set VOX_VR=1
node --import @d3x0r/sack-gui/import --import ./localStorage.mjs --import @d3x0r/sack-gui/document Voxelarium-Editor.js
