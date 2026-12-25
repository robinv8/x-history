// Development only. --check is offline and runs before packaging.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ORIGINAL_TRANSFORMERS_SHA256, isPatchedTransformers, patchTransformers } from "./patch-transformers.mjs";
import { scanTree } from "./scan-remote-code.mjs";

const assets = fileURLToPath(new URL("../src/semantic/assets/", import.meta.url));
const model = "https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900/";
const bundle = "https://registry.npmjs.org/@huggingface/transformers/-/transformers-3.8.1.tgz";
const bundleHash = "207714c36765b87accfd9b7b0672c3505805af97140990e0d9f8ac6e3cd5471e";
const weights = {
  "config.json": "05b570bff786faa5c4604152aa16f19f77ed6dfc31e47dd0f3dd987078693ac7",
  "tokenizer_config.json": "3f5961b9ac86288cccdb97f32fb848d6187c78e1603958c53f3ea1f296b7d8a2",
  "tokenizer.json": "b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441",
  "onnx/model_quantized.onnx": "66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc",
};
const runtime = {
  "LICENSE": "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  "transformers.min.js": "8e67f09e61c58b55aef58fe08da9b77a209b7aa1e635947862bfa5e2436e9e00",
  "ort-wasm-simd-threaded.jsep.mjs": "08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9",
  "ort-wasm-simd-threaded.jsep.wasm": "c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39",
};

async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function verify(path, expected) {
  if (await digest(path) !== expected) throw new Error("SHA-256 mismatch: " + path);
}

function download(url, path) {
  execFileSync("curl", ["-fsSL", "--retry", "3", "--proto", "=https", "-o", path, url]);
}

async function patchRuntimeFile(path) {
  const source = await readFile(path, "utf8");
  const patched = patchTransformers(source);
  if (patched !== source) await writeFile(path, patched);
  if (!isPatchedTransformers(await readFile(path, "utf8"))) {
    throw new Error("Patched transformers.min.js still contains a remote-code fallback");
  }
  await verify(path, runtime["transformers.min.js"]);
}

async function prepare() {
  const check = process.argv.includes("--check");
  const missing = [];
  for (const [name, hash] of Object.entries({ ...weights, ...runtime })) {
    const path = join(assets, name);
    if (!existsSync(path)) {
      missing.push(name);
      continue;
    }
    if (name === "transformers.min.js") {
      const current = await digest(path);
      if (current === hash) {
        if (!isPatchedTransformers(await readFile(path, "utf8"))) {
          throw new Error("transformers.min.js hash matches but remote-code fallbacks remain");
        }
        continue;
      }
      if (current === ORIGINAL_TRANSFORMERS_SHA256) {
        if (check) throw new Error("Unpatched transformers.min.js. Run node scripts/prepare-semantic.mjs");
        await patchRuntimeFile(path);
        continue;
      }
      throw new Error("SHA-256 mismatch: " + path);
    }
    await verify(path, hash);
  }
  if (missing.length) {
    if (check) {
      throw new Error("Missing " + missing.join(", ") + ". Run node scripts/prepare-semantic.mjs");
    }
    const temp = await mkdtemp(join(tmpdir(), "xh-semantic-"));
    try {
      const archive = join(temp, "transformers.tgz");
      const member = name => name === "LICENSE" ? "package/LICENSE" : "package/dist/" + name;
      const needed = missing.filter(name => name in runtime);
      if (needed.length) {
        download(bundle, archive);
        await verify(archive, bundleHash);
        execFileSync("tar", ["-xzf", archive, "-C", temp, ...needed.map(member)]);
      }
      for (const name of missing) {
        const dest = join(assets, name);
        const source = join(temp, name in runtime ? member(name) : name);
        if (name in weights) {
          await mkdir(dirname(source), { recursive: true });
          download(model + name, source);
        }
        if (name === "transformers.min.js") {
          await verify(source, ORIGINAL_TRANSFORMERS_SHA256);
          await mkdir(dirname(dest), { recursive: true });
          await writeFile(dest, patchTransformers(await readFile(source, "utf8")));
          await patchRuntimeFile(dest);
        } else {
          await verify(source, runtime[name] ?? weights[name]);
          await mkdir(dirname(dest), { recursive: true });
          await copyFile(source, dest);
        }
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  const findings = scanTree();
  if (findings.length) throw new Error("Remote hosted code patterns found:\n- " + findings.join("\n- "));
}

prepare().then(() => console.log("Local semantic search assets verified."), error => {
  console.error(error.message);
  process.exitCode = 1;
});
