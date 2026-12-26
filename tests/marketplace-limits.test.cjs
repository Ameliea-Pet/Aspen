/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-source.cjs");
const base = "https://db.example.test";
const origin = "https://app.example.test";

function env(t, values) {
  for (const [k, v] of Object.entries(values)) {
    const old = process.env[k];
    process.env[k] = v;
    t.after(() => { if (old === undefined) delete process.env[k]; else process.env[k] = old; });
  }
}

test("only trusted proxy addresses count, secrets and raw identities stay out of buckets, outages fail closed", async t => {
  env(t, { VERCEL: "0", RATE_LIMIT_TRUST_PROXY: "false", RATE_LIMIT_HMAC_KEY: "a".repeat(32),
    NEXT_PUBLIC_SUPABASE_URL: base, SUPABASE_SERVICE_ROLE_KEY: "test-service" });
  const limiter = load("src/server/rate-limit.ts");
  const headers = new Headers({"x-vercel-forwarded-for":"192.0.2.1","x-real-ip":"192.0.2.2","x-forwarded-for":"192.0.2.3"});
  assert.equal(limiter.clientAddress(headers),"shared");
  process.env.VERCEL = "1";
  assert.equal(limiter.clientAddress(headers),"192.0.2.1");
  headers.set("x-vercel-forwarded-for","192.0.2.1, 192.0.2.200");
  assert.equal(limiter.clientAddress(headers),"shared");
  const calls = [];
  let reply = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({url, body:JSON.parse(init.body),headers:init.headers});
    return Response.json(reply);
  });
  const check = () => limiter.limitRequest("document", "private-identity");
  assert.equal(await check(), null);
  reply = 15;
  const denied = await check();
  assert.equal(denied.status,429);
  assert.equal(denied.headers.get("retry-after"), "15");
  assert.equal(denied.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(calls[0].body, calls[1].body);
  assert.match(calls[0].body.p_bucket, /^app:document:[a-f0-9]{64}$/);
  assert.equal(calls[0].url,base+"/rest/v1/rpc/consume_marketplace_limit");
  assert.equal(calls[0].headers.apikey,"test-service");
  reply = null;
  assert.equal((await check()).status,503);
  process.env.RATE_LIMIT_HMAC_KEY = "";
  assert.equal((await check()).status,503);
});

test("real Supabase SDK routes only email operations via the gateway and preserves PKCE, captcha and login sessions", async t => {
  env(t, { NEXT_PUBLIC_TURNSTILE_SITE_KEY:"test-key", NEXT_PUBLIC_SUPABASE_URL:base, NEXT_PUBLIC_SUPABASE_ANON_KEY:"public" });
  const calls = [], limits = [];
  let blocked = false;
  const {POST} = load("src/app/api/auth/email/route.ts", {
    "@/server/rate-limit": {clientAddress:()=>"192.0.2.1", limitRequest:async (...args)=>{
      limits.push(args);
      return blocked ? Response.json({error_code:"over_request_rate_limit"},{status:429}) : null;
    }}
  });
  const {emailAuthFetch} = load("src/lib/supabase/browser-client.ts");
  const {createClient} = require("@supabase/supabase-js");
  t.mock.method(globalThis,"fetch",async (input,init) => {
    if (String(input).startsWith("/api/auth/email?")) {
      return POST(new Request(origin + input,{...init,headers:{...init.headers,origin}}));
    }
    const url = new URL(input);
    calls.push({url,body:JSON.parse(init.body),headers:init.headers});
    return Response.json(url.pathname.endsWith("token") ?
      {access_token:"token",refresh_token:"refresh",expires_in:3600,token_type:"bearer",user:{id:"test"}} : {});
  });
  const sdk = createClient(base,"public",{global:{fetch:emailAuthFetch(base)},auth:{flowType:"pkce",autoRefreshToken:false,persistSession:false}});
  const email="Owner@example.test", password="example12345", captchaToken="single-use";
  const emailRedirectTo = origin+"/callback?flow=verification&next="+encodeURIComponent("/login?verified=1&next=%2Fbookings");
  const options = {emailRedirectTo,captchaToken};
  assert.equal((await sdk.auth.signUp({email,password,options})).error,null);
  assert.equal((await sdk.auth.resend({type:"signup",email,options})).error,null);
  assert.equal((await sdk.auth.resetPasswordForEmail(email,{redirectTo:origin+"/callback?next=/reset-password",captchaToken})).error,null);
  const signedIn = await sdk.auth.signInWithPassword({email,password,options});
  assert.equal(signedIn.error,null);
  assert.equal(signedIn.data.session.access_token,"token");
  assert.deepEqual(calls.map(x=>x.url.pathname),["/auth/v1/signup","/auth/v1/resend","/auth/v1/recover","/auth/v1/token"]);
  assert.equal(calls[0].url.searchParams.get("redirect_to"),emailRedirectTo);
  for(const call of calls){
    assert.equal(call.headers.apikey,"public");
    assert.equal(call.body.gotrue_meta_security.captcha_token,captchaToken);
  }
  for(const call of calls.slice(0,3)) assert.equal(call.body.code_challenge_method,"s256");
  assert.ok(limits.some(([k,v])=>k==="login" && v==="192.0.2.1:owner@example.test"));
  assert.equal((await sdk.auth.signInWithPassword({email,password})).error.code,"captcha_failed");
  blocked = true;
  assert.equal((await sdk.auth.signInWithPassword({email,password,options})).error.status,429);
  assert.equal(calls.length,4);
  await emailAuthFetch(base)(base+"/auth/v1/token?grant_type=refresh_token",{method:"POST",body:"{}"});
  assert.equal(calls.length,5);
  assert.equal(calls[4].url.searchParams.get("grant_type"),"refresh_token");
});

test("gateway rejects foreign origins, external redirects, oversized and unknown operations", async t=>{
  const {POST}=load("src/app/api/auth/email/route.ts",{
    "@/server/rate-limit":{clientAddress:()=>"ip",limitRequest:async()=>null},
    "@/lib/supabase/config":{getRequiredSupabaseConfig:()=>({url:base,anonKey:"public"})},
  });
  let calls=0;
  t.mock.method(globalThis,"fetch",async()=>{ calls++; return Response.json({}); });
  const submit = (query,body,from=origin)=>POST(new Request(origin+"/api/auth/email?"+query,{
    method:"POST",headers:{origin:from,"content-type":"application/json"},body,
  }));
  assert.equal((await submit("op=login","{}","https://other.test")).status,403);
  assert.equal((await submit("op=unknown","{}")).status,400);
  assert.equal((await submit("op=login","a".repeat(18000))).status,400);
  assert.equal((await submit("op=forgot&redirect_to=https://other.test/callback?next=/reset-password",
    JSON.stringify({email:"user@example.test",code_challenge:"a".repeat(43),code_challenge_method:"s256",gotrue_meta_security:{captcha_token:"example"}}))).status,400);
  assert.equal(calls,0);
});

test("location endpoints stop before external requests on denial",async t=>{
  let upstream=0;
  t.mock.method(globalThis,"fetch",async()=>{upstream++;return Response.json([]);});
  for(const path of ["locations","geocode/address","geocode/city"]){
    const {GET}=load("src/app/api/"+path+"/route.ts",{
      "@/server/rate-limit":{clientAddress:()=>"ip",limitRequest:async()=>new Response(null,{status:429})}
    });
    assert.equal((await GET(new Request(origin+"?level=provinces&q=Manila"))).status,429);
  }
  assert.equal(upstream,0);
});
