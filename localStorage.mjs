

const storage = new Map();
globalThis.localStorage = {

	getItem( name ) {
        	return storage.get(name);
        },
        setItem( name,val) {
        	return storage.set( name, val );
        }
        
}