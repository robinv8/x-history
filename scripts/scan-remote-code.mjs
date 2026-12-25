// Fail the build if packaged extension files can load or execute remote code.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TEXT_EXT = new Set([".js", ".mjs", ".html", ".css", ".json", ".txt"]);
const SKIP_EXT = new Set([".png", ".onnx", ".wasm", ".jpg", ".jpeg", ".webp", ".svg"]);

const CDN_HOST = /(?:cdn\.jsdelivr\.net|unpkg\.com|esm\.sh|cdnjs\.cloudflare\.com|jsdelivr\.net)/i;
const REMOTE_CODE_URL = /https?:\/\/(?!(?:github\.com|huggingface\.co)\/)[^\s"'`]+?\.(?:mjs|wasm|js)(?![A-Za-z0-9])/i;
const REMOTE_WASM_PATH = /wasmPaths\s*[:=]\s*[`'"]https?:\/\//i;
const REMOTE_IMPORT = /import\s*\(\s*[`'"]https?:\/\//i;
const BLOB_MODULE = /(?:fetch\s*\([\s\S]{0,160}?\)[\s\S]{0,80}?\.blob\s*\([\s\S]{0,80}?createObjectURL[\s\S]{0,240}?import\s*\()|(?:createObjectURL[\s\S]{0,240}?import\s*\(\s*[`'"]?blob:)/i;
const ORT_BLOB_LOADER = /\$e=async e=>\{let t=await\(await fetch\(e,\{credentials:"same-origin"\}\)\)\.blob\(\);return URL\.createObjectURL\(t\)\}/;

export function findingsFor(name, text) {
  const findings = [];
  if (CDN_HOST.test(text)) findings.push(name + ": CDN host for remote code");
  if (REMOTE_CODE_URL.test(text)) findings.push(name + ": remote JS/WASM URL " + text.match(REMOTE_CODE_URL)[0]);
  if (REMOTE_WASM_PATH.test(text)) findings.push(name + ": remote wasmPaths fallback");
  if (REMOTE_IMPORT.test(text)) findings.push(name + ": dynamic import of a remote URL");
  if (BLOB_MODULE.test(text) || ORT_BLOB_LOADER.test(text)) {
    findings.push(name + ": fetch/blob/createObjectURL remote module loader");
  }
  return findings;
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, files);
    else files.push(path);
  }
  return files;
}

export function scanTree(root = ROOT) {
  const findings = [];
  const targets = [
    join(root, "manifest.json"),
    ...walk(join(root, "src")),
  ];
  for (const path of targets) {
    const ext = extname(path).toLowerCase();
    if (SKIP_EXT.has(ext)) continue;
    if (path !== join(root, "manifest.json") && !TEXT_EXT.has(ext) && ext !== "") continue;
    if (!statSync(path).isFile()) continue;
    const name = relative(root, path);
    findings.push(...findingsFor(name, readFileSync(path, "utf8")));
  }
  return findings;
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invoked) {
  const findings = scanTree();
  if (findings.length) {
    console.error("Remote hosted code patterns found:\n- " + findings.join("\n- "));
    process.exit(1);
  }
  console.log("No remote hosted code patterns in src/ or manifest.json.");
}
