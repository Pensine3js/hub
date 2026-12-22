// Regroupe three + postprocessing dans un seul fichier local : plus de dépendance à un CDN.
import { build } from 'esbuild'; import { fileURLToPath } from 'url'; import path from 'path'; import fs from 'fs';
const here = path.dirname(fileURLToPath(import.meta.url)), V = path.join(here, '../../assets/vendor'), T = path.join(here, 'node_modules/three/examples/jsm/libs');
await build({ entryPoints: [path.join(here, 'vendor.js')], outfile: path.join(V, 'pensine-vendor.js'), bundle: true, format: 'esm', minify: true, target: 'es2022', legalComments: 'eof' });
for (const [d, fs_] of [['basis', ['basis_transcoder.js', 'basis_transcoder.wasm']], ['draco', ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js']]]){
  fs.mkdirSync(path.join(V, d), { recursive: true }); for (const f of fs_) fs.copyFileSync(path.join(T, d === 'draco' ? 'draco/gltf' : d, f), path.join(V, d, f)); }
