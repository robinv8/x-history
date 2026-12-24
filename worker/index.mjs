import {inbox, purgeReview, review, reviewAddress} from "./review.mjs";
import { auth, session, purgeAuth } from "./auth.mjs";
import { billing, entitlement } from "./billing.mjs";
import { sync, purgeExpired } from "./sync.mjs";

async function route(request, env) {
  const path = new URL(request.url).pathname;
  if (path === "/review-inbox") return inbox(request,env);
  const post = request.method === "POST";
  if (post && path === "/webhooks/creem") return billing(request,env,null);
  if (post && ["/auth/request","/auth/verify"].includes(path)) return auth(request,env);
  if (path === "/logout" && !post) return Response.json({error:"POST required"},{status:405});
  const user = await session(request,env);
  if (!user) return Response.json({error:"Please sign in."},{status:401});
  if (path === "/logout") return user;
  const grant = review(env,user.email);
  if (reviewAddress(user.email)) {
    if (!grant) return Response.json({error:"Please sign in."},{status:401});
    if (path==="/checkout" || path==="/portal") return Response.json({error:"review_only"},{status:403});
  }
  const plan = () => grant ? {pro:true,status:"active",periodEnd:grant.until,canManage:false}
    : entitlement(env,user.id);
  if (request.method === "GET" && path === "/me") {
    return Response.json({user, ...await plan()});
  }
  if (post && ["/checkout","/portal"].includes(path)) return billing(request,env,user);
  if (["/sync","/cloud","/export","/v2/sync","/v2/cloud","/v2/export"].includes(path)) {
    return sync(request,env,user,await plan());
  }
  return Response.json({error:"Route not found."},{status:404});
}

export default {
  scheduled(_, env, ctx) {
    ctx.waitUntil(purgeExpired(env));
    ctx.waitUntil(purgeAuth(env));
    ctx.waitUntil(purgeReview(env));
  },
  async fetch(request, env) {
    try {
      const response = await route(request,env);
      const result = new Response(response.body,response);
      result.headers.set("Cache-Control","no-store");
      result.headers.set("X-Content-Type-Options","nosniff");
      return result;
    } catch {
      return Response.json({error:"Service temporarily unavailable."},{status:503});
    }
  },
};
