// Dedicated extension worker. Neither queries nor embeddings go into sync storage.
const assets = new URL("./assets/", import.meta.url).href;
// Module workers have their own fetch context. Allow only packaged assets,
// even if the inference library changes its default mirror or fallback.
const localFetch = self.fetch.bind(self);
self.fetch = (resource, init) => {
  const url = new URL(resource instanceof Request ? resource.url : resource, self.location.href);
  if (!url.href.startsWith(assets)) throw new Error("Non-local model request blocked");
  return localFetch(resource, init);
};
let extractor;
let vectors = new Map();

async function load() {
  const { env, pipeline } = await import("./assets/transformers.min.js");
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.useBrowserCache = false;
  env.localModelPath = new URL("./", import.meta.url).href;
  const wasm = env.backends.onnx?.wasm;
  if (!wasm) throw new Error("ONNX WASM backend missing");
  Object.assign(wasm, {
    numThreads: 1,
    proxy: false,
    wasmPaths: assets,
  });
  if (typeof wasm.wasmPaths !== "string" || !wasm.wasmPaths.startsWith(assets)) {
    throw new Error("Non-local WASM path blocked");
  }
  return pipeline("feature-extraction", "assets", {
    device: "wasm", dtype: "q8", local_files_only: true,
  });
}

async function embed(texts) {
  const output = await extractor(texts, { pooling: "mean", normalize: true });
  const width = output.dims[1];
  return texts.map((_, i) => output.data.slice(i * width, (i + 1) * width));
}

function similarity(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

async function search(query, titles) {
  // Keep only the current selection in memory. Reuse identical texts, even
  // when the same post was read more than once in the selected accounts.
  const passages = titles.map(title => {
    const text = String(title || "").trim().slice(0, 512);
    return /^\[(图片|视频|photo|video)\]$/i.test(text) ? "" : text;
  });
  const current = new Map();
  const missing = [];
  for (const text of passages) {
    if (!text || current.has(text)) continue;
    const previous = vectors.get(text);
    current.set(text, previous);
    if (!previous) missing.push(text);
  }
  vectors = current;
  const total = current.size;
  const progress = done => postMessage({ type: "progress", done, total });
  progress(total - missing.length);
  if (!total) return [];
  extractor ??= await load();
  const [needle] = await embed([query]);
  const ranked = [];
  function rank(index, vector) {
    const score = similarity(needle, vector);
    if (score >= 0.30) ranked.push({ index, score });
  }
  function best() {
    ranked.sort((a, b) => b.score - a.score || a.index - b.index);
    if (ranked.length > 50) ranked.length = 50;
    return ranked.map(hit => hit.index);
  }
  const pending = new Map();
  passages.forEach((text, index) => {
    if (!text) return;
    if (current.get(text)) return rank(index, current.get(text));
    if (!pending.has(text)) pending.set(text, []);
    pending.get(text).push(index);
  });
  // Start with recent records. Group nearby lengths to reduce batch padding.
  let lastPreview = -Infinity;
  for (let offset = 0; offset < missing.length; offset += 64) {
    const group = missing.slice(offset, offset + 64).sort((a, b) => a.length - b.length);
    for (let i = 0; i < group.length; i += 8) {
      const batch = group.slice(i, i + 8);
      const encoded = await embed(batch);
      batch.forEach((text, j) => {
        current.set(text, encoded[j]);
        for (const index of pending.get(text)) rank(index, encoded[j]);
      });
      const done = total - missing.length + offset + i + batch.length;
      progress(done);
      if (done < total && ranked.length && performance.now() - lastPreview > 1200) {
        lastPreview = performance.now();
        postMessage({type:"preview", indices:best()});
      }
    }
  }
  return best();
}

self.onmessage = async ({ data }) => {
  try {
    const indices = await search(data.query.trim(), data.titles);
    postMessage({ type: "results", indices });
  } catch (error) {
    console.warn("Local search failed", error.name);
    postMessage({ type: "error", code: extractor ? "runtime" : "assets" });
  }
};
