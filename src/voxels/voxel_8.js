Voxelarium.Voxels.add( class BlackRockLightGreen extends Voxelarium.VoxelType {
static id = 8;
static title = "BlackRock Light Green";
static properties = {
rigid : false,
Draw_TransparentRendering:0,
Draw_FullVoxelOpacity:1,
MiningHardness : 2000,
MiningType     : 3,
Documentation_PageNum : 1328,
EdgeColor :  new THREE.Vector4( 170/255,248/255,34/255, 1 ),
FaceColor :  new THREE.Vector4( 0,0,0, 1 ),
EdgePower : 400,
       DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_SHADER | Voxelarium.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY
};
}
)
