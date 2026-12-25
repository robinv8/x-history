import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isPatchedTransformers, patchTransformers } from "../scripts/patch-transformers.mjs";
import { findingsFor, scanTree } from "../scripts/scan-remote-code.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("manifest version is 1.5.2 for the Blue Argon resubmission", () => {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "1.5.2");
});

test("semantic worker pins packaged WASM and blocks remote model hosts", () => {
  const engine = readFileSync(join(root, "src/semantic/engine.js"), "utf8");
  assert.match(engine, /env\.allowRemoteModels = false/);
  assert.match(engine, /wasmPaths: assets/);
  assert.match(engine, /Non-local WASM path blocked/);
  assert.match(engine, /Non-local model request blocked/);
  assert.doesNotMatch(engine, /cdn\.jsdelivr\.net|unpkg\.com|esm\.sh/);
});

test("scanner flags Chrome Web Store Blue Argon remote-code patterns", () => {
  const flagged = findingsFor("vendor.js", [
    'M.wasm.wasmPaths=`https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/`',
    '$e=async e=>{let t=await(await fetch(e,{credentials:"same-origin"})).blob();return URL.createObjectURL(t)}',
    "Se=async e=>(await import(e)).default",
    'await import("https://cdn.jsdelivr.net/npm/pkg/dist/mod.mjs")',
  ].join(";"));
  assert.ok(flagged.some(item => item.includes("CDN host")));
  assert.ok(flagged.some(item => item.includes("remote wasmPaths")));
  assert.ok(flagged.some(item => item.includes("remote JS/WASM URL") || item.includes("dynamic import")));
  assert.ok(flagged.some(item => item.includes("createObjectURL")));
});

test("JSON download blob URLs are not treated as remote code", () => {
  const source = readFileSync(join(root, "src/pro.js"), "utf8");
  assert.match(source, /URL\.createObjectURL/);
  assert.deepEqual(findingsFor("src/pro.js", source), []);
});

test("patch removes Transformers.js CDN wasmPaths and blob import loader", () => {
  const original = [
    'M?.wasm&&("undefined"!=typeof ServiceWorkerGlobalScope&&self instanceof ServiceWorkerGlobalScope||M.wasm.wasmPaths||(M.wasm.wasmPaths=`https://cdn.jsdelivr.net/npm/@huggingface/transformers@${s.env.version}/dist/`),M.wasm.proxy=!1)',
    '$e=async e=>{let t=await(await fetch(e,{credentials:"same-origin"})).blob();return URL.createObjectURL(t)},Se=async e=>(await import(e)).default,Fe=(he(),V(ue)).default,Ee=async()=>{if(!ve)throw new Error("Failed to load proxy worker: cannot determine the script source URL.");if(ke(ve))return[void 0,Fe()];let e=await $e(ve);return[e,Fe(e)]},Ie=(rd(),V(fe)).default,Ae=async(e,t,n)=>{if(!e&&!t&&Ie&&ve&&ke(ve))return[void 0,Ie];{let r="ort-wasm-simd-threaded.jsep.mjs",s=e??Pe(r,t),a=n&&s&&!ke(s,t),o=a?await $e(s):s??Ce(r,t);return[a?o:void 0,await Se(o)]}}',
    'allowRemoteModels:!0,remoteHost:"https://huggingface.co/"',
  ].join("\n");
  const patched = patchTransformers(original);
  assert.equal(isPatchedTransformers(patched), true);
  assert.equal(patched.includes("cdn.jsdelivr.net"), false);
  assert.equal(patched.includes("URL.createObjectURL(t)"), false);
  assert.equal(patchTransformers(patched), patched);
  assert.deepEqual(findingsFor("patched.js", patched), []);
});

test("src and packaged semantic runtime contain no remote hosted code", () => {
  const runtime = join(root, "src/semantic/assets/transformers.min.js");
  assert.equal(existsSync(runtime), true, "Run node scripts/prepare-semantic.mjs before tests");
  const bundle = readFileSync(runtime, "utf8");
  assert.equal(isPatchedTransformers(bundle), true);
  assert.equal(bundle.includes("cdn.jsdelivr.net"), false);
  assert.equal(bundle.includes("ort-wasm-simd-threaded.jsep.mjs"), true);
  assert.deepEqual(scanTree(root), []);
});
