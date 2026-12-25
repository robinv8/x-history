// Strip Transformers.js / ONNX Runtime Web remote-code fallbacks from the
// pinned browser bundle. Chrome Web Store MV3 rejects those paths even when
// the extension later overrides wasmPaths to packaged files.
export const ORIGINAL_TRANSFORMERS_SHA256 =
  "aa5002b70e789798da263f5f99c62bd3e8fcd0c119258a493c40c180648365fa";

const REPLACEMENTS = [
  [
    'M?.wasm&&("undefined"!=typeof ServiceWorkerGlobalScope&&self instanceof ServiceWorkerGlobalScope||M.wasm.wasmPaths||(M.wasm.wasmPaths=`https://cdn.jsdelivr.net/npm/@huggingface/transformers@${s.env.version}/dist/`),M.wasm.proxy=!1)',
    "M?.wasm&&(M.wasm.proxy=!1)",
  ],
  [
    '$e=async e=>{let t=await(await fetch(e,{credentials:"same-origin"})).blob();return URL.createObjectURL(t)},Se=async e=>(await import(e)).default,Fe=(he(),V(ue)).default,Ee=async()=>{if(!ve)throw new Error("Failed to load proxy worker: cannot determine the script source URL.");if(ke(ve))return[void 0,Fe()];let e=await $e(ve);return[e,Fe(e)]},Ie=(rd(),V(fe)).default,Ae=async(e,t,n)=>{if(!e&&!t&&Ie&&ve&&ke(ve))return[void 0,Ie];{let r="ort-wasm-simd-threaded.jsep.mjs",s=e??Pe(r,t),a=n&&s&&!ke(s,t),o=a?await $e(s):s??Ce(r,t);return[a?o:void 0,await Se(o)]}}',
    'Se=async e=>{let t=new URL(e,ve);if(t.protocol==="http:"||t.protocol==="https:"||t.protocol==="blob:"||t.protocol==="data:")throw new Error("Remote ONNX runtime module blocked");return(await import(t.href)).default},Fe=(he(),V(ue)).default,Ee=async()=>{if(!ve)throw new Error("Failed to load proxy worker: cannot determine the script source URL.");if(ke(ve))return[void 0,Fe()];throw new Error("Remote ONNX proxy worker blocked")},Ie=(rd(),V(fe)).default,Ae=async(e,t,n)=>{if(!e&&!t&&Ie&&ve&&ke(ve))return[void 0,Ie];{let r="ort-wasm-simd-threaded.jsep.mjs",s=e??Pe(r,t)??Ce(r,t);return[void 0,await Se(s)]}}',
  ],
  [
    "allowRemoteModels:!0,remoteHost:\"https://huggingface.co/\"",
    "allowRemoteModels:!1,remoteHost:\"https://huggingface.co/\"",
  ],
];

export function isPatchedTransformers(source) {
  return REPLACEMENTS.every(([, next]) => source.includes(next))
    && !source.includes("cdn.jsdelivr.net")
    && !source.includes('$e=async e=>{let t=await(await fetch(e,{credentials:"same-origin"})).blob();return URL.createObjectURL(t)}');
}

export function patchTransformers(source) {
  if (isPatchedTransformers(source)) return source;
  let next = source;
  for (const [from, to] of REPLACEMENTS) {
    const count = next.split(from).length - 1;
    if (count !== 1) {
      throw new Error("Unexpected transformers.min.js patch site (" + count + "): " + from.slice(0, 80));
    }
    next = next.replace(from, to);
  }
  if (!isPatchedTransformers(next)) {
    throw new Error("transformers.min.js still contains a remote-code fallback after patching");
  }
  return next;
}
