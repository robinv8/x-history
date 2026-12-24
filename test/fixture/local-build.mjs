// Make a separate unpacked build with a different ID so QA cannot touch
// existing store history. No development URLs go into the release package.
import {rmSync, cpSync, mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
const root = fileURLToPath(new URL("../../",import.meta.url));
const staging = process.argv.includes("--staging");
const api = staging ? "https://x-history-pro-staging.robin-869.workers.dev" : "http://127.0.0.1:8793";
const dir = root+(staging ? "dist/pro-staging/" : "dist/pro-local/");
mkdirSync(dir,{recursive:true});
// Retire the standalone UI left by previous unpacked builds.
for (const file of ["index.html","search.css","search.js"]) {
  rmSync(dir+"src/semantic/"+file,{force:true});
}
for (const folder of ["icons","src"]) cpSync(root+folder,dir+folder,{recursive:true});
const manifest = JSON.parse(readFileSync(root+"manifest.json","utf8"));
delete manifest.key;
manifest.name += staging ? " (staging)" : " (local development)";
manifest.host_permissions[0] = staging ? api+"/*" : "http://127.0.0.1/*";
writeFileSync(dir+"manifest.json", JSON.stringify(manifest,null,2));
const file = dir+"src/cloud.js";
writeFileSync(file,readFileSync(file,"utf8").replace("https://api.x-history.robinren.me",api));
console.log(dir);
