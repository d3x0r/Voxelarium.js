Voxelarium.Voxels.add( class BlackRockGray extends Voxelarium.VoxelType {
static id = 9;
static title = "BlackRock Gray";
static properties = {
rigid : false,
Draw_TransparentRendering:0,
Draw_FullVoxelOpacity:1,
MiningHardness : 3000,
MiningType     : 3,
Documentation_PageNum : 1329,
EdgeColor :  new THREE.Vector4( 141/255,141/255,141/255, 1 ),
FaceColor :  new THREE.Vector4( 0,0,0, 1 ),
EdgePower : 400,
       DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_SHADER | Voxelarium.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY
};
}
)
