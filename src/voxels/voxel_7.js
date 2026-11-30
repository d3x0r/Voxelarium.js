Voxelarium.Voxels.add( class BlackRockPink extends Voxelarium.VoxelType {
static id = 7;
static title = "BlackRock Pink";
static properties = {
rigid : false,
Draw_TransparentRendering:0,
Draw_FullVoxelOpacity:1,
MiningHardness : 3000,
MiningType     : 3,
Documentation_PageNum : 1330,
EdgeColor :  new THREE.Vector4( 255/255,27/255,225/255,1.0 ),
FaceColor :  new THREE.Vector4( 0,0,0,1.0 ),
EdgePower : 400,
       DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_SHADER | Voxelarium.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY
};
}
)
