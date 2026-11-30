
import * as THREE_ from "three/webgpu"

// A mutable copy of the three namespace, NOT the namespace itself.
//
// `import * as` produces a module namespace object, and those are sealed by
// the spec -- Object.assign onto one throws "object is not extensible". This
// project predates ESM: the scripts were loaded as peers on a web page where
// THREE was a plain extensible global, so personalFill.js could hang its own
// helpers off it (THREE.Vector3Up, THREE.Vector3Forward, ...) and the rest of
// the code could read them back.
//
// After the move to modules those writes became impossible. They did not throw
// where it mattered, they just never happened, so every reader got `undefined`
// -- and geometrybuffer.addPoint quietly substitutes (0,0,1) for a missing
// normal, which meant the entire voxel world was normalled +Z. See the note in
// three.js/personalFill.js for what that looked like on screen.
//
// Spreading copies class references, so instanceof, prototypes and patches
// applied via THREE.Matrix4.prototype all still refer to the same classes that
// a direct `import { ... } from "three/webgpu"` elsewhere resolves to.
const THREE = { ...THREE_ };

globalThis.THREE = THREE;

export default THREE;
