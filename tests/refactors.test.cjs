/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-source.cjs");

test("duration labels preserve units and reject ambiguous ranges", () => {
  const { durationMinutes, durationLabel } = load("src/features/tenancy/duration.ts");
  for (const [value, minutes] of [["1 hour", 60], ["1 hr 30 min", 90], ["2h15m", 135], ["40", 40], ["By appointment", null]]) {
    assert.equal(durationMinutes(value), minutes);
    assert.equal(durationMinutes(durationLabel(value)), minutes);
  }
  for (const value of ["30-60 minutes", "2.5 hrs", "1 h 60 m", "0"]) assert.equal(durationMinutes(value), undefined);
});

test("only future confirmed bookings are upcoming, using Manila time for legacy rows", () => {
  const { appointmentStart, isUpcoming } = load("src/features/appointments/schedule.ts");
  const booking = { appointmentDate: "2026-11-01", appointmentTime: "12:05 AM", status: "Confirmed" };
  const now = Date.parse("2026-10-31T16:05:00Z");
  assert.equal(appointmentStart(booking), now);
  assert.equal(isUpcoming(booking, now), false);
  assert.equal(isUpcoming(booking, now - 1), true);
  assert.equal(isUpcoming({ ...booking, status: "Pending" }, now - 1), false);
  assert.equal(appointmentStart({ ...booking, appointmentTime: "12:05 PM" }), now + 43200000);
  assert.equal(isUpcoming({ ...booking, startsAt: "2026-10-31T15:00:00Z" }, now - 1), false);
  assert.equal(isUpcoming({ ...booking, appointmentTime: "unknown" }, now), false);
});

test("inclusive page ranges handle server caps and discard partial data on errors", async () => {
  const { readPages } = load("src/lib/supabase/pages.ts");
  const rows = Array.from({length: 1001}, (_, i) => i);
  let requests = 0;
  const capped = async (start, end) => {
    requests++;
    return { data: rows.slice(start, Math.min(start + 150, end + 1)), count: rows.length };
  };
  assert.deepEqual((await readPages(capped)).data, rows);
  assert.equal(requests, 7);
  const broken = await readPages(async (a,b) => a ? { error: "Unavailable" } : capped(a,b));
  assert.deepEqual(broken, {data: [], error: "Unavailable"});
});

test("partial document failure resumes only missing selections and link retries reuse active assets", async () => {
  const { documentProgress } = load("src/features/tenancy/application-documents.ts");
  const calls = [];
  let failLink = true;
  const { submitDocuments, validateDocuments } = load("src/features/tenancy/submit-documents.ts", {
    "@/features/media/api/actions": { linkApplicationMedia: async (_id, ids) => {
      assert.deepEqual(ids, ["front", "back"]);
      return failLink ? { ok: false, error: "Retry" } : { ok: true };
    }},
    "@/features/media/client": { uploadMediaFile: async file => { calls.push(file.name); return { id: "back" }; } },
  });
  const file = new File(["fixture"], "scan.png", { type: "image/png" });
  const manifest = [{ label: "Front", path: file.name }, { label: "Back", path: file.name }];
  const assets = [{ id: "front", original_filename: file.name }];
  assert.equal(validateDocuments({Back:file.name}, {Back:file}), null);
  assert.ok(validateDocuments({Back:file.name}, {}));
  assert.ok(validateDocuments({Back:file.name}, {Back: { ...file, name:file.name, type:file.type, size:5242881 }}));
  await assert.rejects(submitDocuments("app", documentProgress(manifest, assets), {Back:file}), /Retry/);
  assets.push({ id: "back", original_filename:file.name });
  failLink = false;
  await submitDocuments("app", documentProgress(manifest, assets), {});
  assert.deepEqual(calls, [file.name]);
});

test("one upstream permit for concurrent and warm city lookups, per-caller checks remain", async t => {
  let users = 0, permits = 0, hits = 0;
  const limits = { clientAddress: () => "client", limitRequest: async scope => {
    if (scope === "geocode") users++;
    else if (++permits > 1) return new Response(null, { status: 429, headers: { "Retry-After": "1" } });
  }};
  t.mock.method(globalThis, "fetch", async () => { hits++; return Response.json([{ name:"Cebu" }]); });
  const { GET } = load("src/app/api/geocode/city/route.ts", {
    "@/server/rate-limit": limits, "./rate-limit": limits,
  });
  const lookup = city => GET(new Request("https://example.test/?q=" + city));
  const replies = await Promise.all([lookup("Cebu"), lookup("Cebu")]);
  replies.push(await lookup("Cebu"));
  for (const response of replies) assert.deepEqual(await response.json(), [{name:"Cebu"}]);
  assert.deepEqual([users, permits, hits], [3,1,1]);
  const other = await lookup("Manila");
  assert.equal(other.status,429);
  assert.equal(other.headers.get("Retry-After"), "1");
});

test("marketplace roles stay exact and outages are distinct from missing sessions", async t => {
  const { NextRequest } = require("next/server");
  const old = { ...process.env };
  t.after(() => {
    for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "public";
  let role, outage, signedIn = true;
  const db = {
    auth:{ getUser: async () => ({data:{user:signedIn ? {id:"user",email_confirmed_at:"verified"} : null},error:outage==="auth" ? {status:503}:null}) },
    from(){return this;},select(){return this;},eq(){return this;},
    maybeSingle: async () => ({data:role ? {role} : null,error:outage==="profile"}),
  };
  const { proxy } = load("src/proxy.ts", { "@supabase/ssr":{createServerClient:()=>db} });
  const route = path => proxy(new NextRequest("https://example.test/" + path));
  for (role of ["provider","admin","customer","super_admin",null]) {
    assert.equal((await route("tenant-dashboard")).status,role==="provider"?200:307);
    assert.equal((await route("admin")).status,role==="admin"?200:307);
  }
  for (outage of ["profile","auth"]) assert.equal((await route("admin")).status,503);
  outage = null;
  signedIn = false;
  assert.match((await route("admin")).headers.get("Location"), /login\?next=/);
});
test("a private document is signed only after matching the admin, application, owner and asset", async () => {
  const application = "00000000-0000-4000-8000-000000000011";
  const asset = "00000000-0000-4000-8000-000000000012";
  let authorized = false, signatures = 0;
  const doc = { id:asset, provider_application_id:application, owner_id:"owner",
    category:"identity_document", visibility:"private", status:"active",
    object_key:"applications/"+application+"/identity_document/"+asset+"-id.pdf" };
  const db = { from(table) {
    const row = table === "media_assets" ? doc : {id:application, applicant_id:"owner"};
    let match = true;
    return { select(){return this;}, eq(column,value){match &&= row[column]===value;return this;},
      async maybeSingle(){ return {data:match ? row:null}; } };
  }};
  const { GET } = load("src/app/admin/provider-applications/[application]/documents/[asset]/route.ts", {
    "@/server/auth/guard":{requireRole:async role=>{assert.equal(role,"admin");if(!authorized)throw Error("Denied");return {user:{id:"admin"}};}},
    "@/server/rate-limit":{limitRequest:async()=>null},
    "@/lib/supabase/server-client":{createSupabaseServerClient:async()=>db},
    "@/lib/r2/client":{createR2DownloadUrl:async(key,ttl)=>{signatures++;assert.equal(key,doc.object_key);assert.equal(ttl,60);return "https://example.test/file";}},
  });
  const open = () => GET(null,{ params:Promise.resolve({application,asset}) });
  await assert.rejects(open(), /Denied/);
  authorized = true;
  doc.owner_id = "another";
  assert.equal((await open()).status,404);
  doc.owner_id = "owner";
  doc.status = "pending";
  assert.equal((await open()).status,404);
  doc.status = "active";
  assert.equal(signatures,0);
  const response = await open();
  assert.equal(response.status,302);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(signatures,1);
});

test("service cleanup keeps failed objects for retry and skips referenced keys", async t => {
  const old = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture";
  t.after(()=>{ if(old===undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY=old; });
  const queue = new Set(["referenced","unavailable","deleted"]);
  const attempts = [];
  const db = { from(table) {
    let deleting = false;
    const filters = {};
    return {
      select(){return this;}, order(){return this;}, delete(){deleting=true;return this;},
      eq(k,v){filters[k]=v;if(deleting && filters.owner_id==="owner" && filters.object_key) queue.delete(filters.object_key);return this;},
      async limit(){
        if(table==="media_assets")return {data:filters.object_key==="referenced"?[{}]:[]};
        assert.equal(filters.owner_id,"owner");
        return {data:[...queue].map(object_key=>({object_key}))};
      },
    };
  }};
  const { retryServiceCleanup } = load("src/features/tenancy/api/photo-cleanup.ts",{
    "@supabase/supabase-js":{createClient:()=>db},
    "@/lib/supabase/config":{getRequiredSupabaseConfig:()=>({url:"fixture"})},
    "@/lib/r2/client":{deleteR2Object:async key=>{attempts.push(key);if(attempts.length===1)throw Error("retry");}},
  });
  await retryServiceCleanup("owner");
  assert.deepEqual([...queue],["referenced","unavailable"]);
  await retryServiceCleanup("owner");
  assert.deepEqual([...queue],["referenced"]);
  assert.deepEqual(attempts,["unavailable","deleted","unavailable"]);
});
