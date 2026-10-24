
export const l = {
	storage : null,
	rootDir : null,
	configFile : null,
	waiters : [],
	dbs : [],
	expectations : new Map(),
	// Connected pawns by id. Lives here rather than in db.mjs so pawn.mjs can
	// reach it to broadcast sector changes to everyone else in the same world.
	pawns : new Map(),
	config : {
       	userIndex : null, // reference of the index root
    },
    saveConfig() {
        return l.configFile.write( l.config );
    },
	storageSetupResolve: null,
	storageSetup : null,

}

l.storageSetup = new Promise( (res,rej)=>{
	l.storageSetupResolve = res;
});
