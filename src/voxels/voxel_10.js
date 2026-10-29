Voxelarium.Voxels.add( class BlackRockWhite extends Voxelarium.VoxelType {
static id = 10;
static title = "BlackRock White";
static properties = {
    rigid : false,
    Draw_TransparentRendering:0,
    Draw_FullVoxelOpacity:1,
    BvProp_CombinableWith_GreenAcid : 0,
    BvProp_CanTriggerBomb:1,
    MiningHardness : 4000,
    MiningType     : 1,
    Documentation_PageNum : 1331,
    EdgeColor :  new THREE.Vector4( 255/255,255/255,255/255, 1 ),
    FaceColor :  new THREE.Vector4( 0,0,0, 1 ),
    EdgePower : 200,
       DrawInfo : Voxelarium.ZVOXEL_DRAWINFO_SHADER | Voxelarium.ZVOXEL_DRAWINFO_DRAWFULLVOXELOPACITY
};
}
);
