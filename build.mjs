import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const root = process.cwd();
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });

// Inline Ammo.js WASM so the output is a single self-contained HTML file.
const wasmB64 = fs.readFileSync(
  'node_modules/three/examples/jsm/libs/ammo.wasm.wasm').toString('base64');
fs.copyFileSync('node_modules/three/examples/jsm/libs/ammo.wasm.js', 'dist/ammo.cjs');
fs.writeFileSync('dist/entry.js', `
import AmmoFactory from './ammo.cjs';
window.__AmmoFactory = AmmoFactory;
window.__AMMO_WASM_B64__ = ${JSON.stringify(wasmB64)};
import('../src/main.js');
`);

await esbuild.build({
  entryPoints: ['dist/entry.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  alias: {
    'three/addons': path.resolve(root, 'node_modules/three/examples/jsm'),
    fs: path.resolve(root, 'empty.cjs'),
    path: path.resolve(root, 'empty.cjs')
  },
  outfile: 'dist/bundle.js',
  logLevel: 'info'
});

let bundle = fs.readFileSync('dist/bundle.js', 'utf8').replaceAll('</script', '<\\/script');
const css = fs.readFileSync(path.join(srcDir, 'style.css'), 'utf8');
let html = fs.readFileSync(path.join(srcDir, 'index.html'), 'utf8');
html = html
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>\n' + css + '\n</style>')
  .replace('<script type="module" src="main.js"></script>', () => '<script>\n' + bundle + '\n</script>');
const dest = path.join(distDir, 'mmd-mascot-viewer.html');
fs.writeFileSync(dest, html);
console.log('built', dest, (html.length / 1024 / 1024).toFixed(2), 'MB');
