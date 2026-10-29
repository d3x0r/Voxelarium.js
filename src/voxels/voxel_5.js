Voxelarium.Voxels.add( class BlackRockBlueSky extends Voxelarium.VoxelType {
static id = 5;
static title = "BlackRock Blue Sky";
static properties = {
rigid : false,
Draw_TransparentRendering:0,
Draw_FullVoxelOpacity:1,
MiningHardness : 2000,
MiningType     : 3,
Documentation_PageNum : 1325,
EdgeColor : new THREE.Vector4( 34/255,241/255,248/255,1),
FaceColor : new THREE.Vector4( 0,0,0,1),
EdgePower : 400,
       DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_SHADER | Voxelarium.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY
};
}
)
