// Generate a local-only Wrangler target without modifying the default bindings.
import {mkdirSync,readFileSync,writeFileSync,symlinkSync,existsSync,realpathSync,statSync} from "node:fs";
import {parseEnv} from "node:util";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
process.chdir(fileURLToPath(new URL(".",import.meta.url)));
const vars=".dev.vars.creem";
const config=parseEnv(readFileSync(vars,"utf8"));
assert.ok(!(statSync(vars).mode & 0o077),"Restrict test credentials with chmod 600 .dev.vars.creem");
assert.ok(config.CREEM_MODE==="test" && config.CREEM_API_KEY?.startsWith("creem_test_") &&
  config.LOCAL_EMAIL_OUTBOX==="1" && config.AUTH_SECRET?.length>=32 &&
  config.CREEM_PRODUCT_MONTHLY && config.CREEM_PRODUCT_YEARLY &&
  config.CREEM_WEBHOOK_SECRET && config.XH_TEST_HOOK,"Incomplete Creem test environment");
const dir=".wrangler/creem-local/";
mkdirSync(dir,{recursive:true,mode:0o700});
if(!existsSync(dir+".dev.vars"))symlinkSync("../../"+vars,dir+".dev.vars");
assert.equal(realpathSync(dir+".dev.vars"),realpathSync(vars));
const local={
  name:"x-history-pro-local-test", main:"../../index.mjs", compatibility_date:"2026-06-01",
  d1_databases:[{binding:"DB",database_name:"x-history-pro-local-test",
    database_id:"00000000-0000-0000-0000-000000000001",migrations_dir:"../../migrations"}],
};
writeFileSync(dir+"wrangler.jsonc",JSON.stringify(local,null,2)+"\n");
