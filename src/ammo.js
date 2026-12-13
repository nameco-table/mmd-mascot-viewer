import { $ } from './context.js';

/* ---------- ammo (physics) ---------- */
export const ammoReady = (async () => {
  try{
    const factory = window.__AmmoFactory || window.Ammo;
    const opts = window.__AMMO_WASM_B64__
      ? { wasmBinary: Uint8Array.from(atob(window.__AMMO_WASM_B64__), c => c.charCodeAt(0)) }
      : { locateFile: f => 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/' + f };
    const lib = await factory(opts);
    window.Ammo = lib;
    return true;
  }catch(err){
    console.warn('Ammo init failed', err);
    $('optPhysics').checked = false;
    $('optPhysics').disabled = true;
    return false;
  }
})();

