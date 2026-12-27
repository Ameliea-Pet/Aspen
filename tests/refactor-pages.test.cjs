/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const React = require("react");
const ts = require("typescript");
const { renderToStaticMarkup } = require("react-dom/server");
const load = require("./load-source.cjs");

// Render async server components with isolated request-scoped reads.
function renderModule(path, mocks) {
  const output = ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  const localRequire = name => Object.hasOwn(mocks,name) ? mocks[name] : require(name);
  new Function("require", "exports", output)(localRequire, exports);
  return exports;
}

test("analytics distinguishes owner totals, a new business and unavailable counts", async () => {
  let id = "busy";
  const data = { busy: ["Completed","Completed","Cancelled","Pending"], empty:[] };
  const db = { from(table){
    assert.equal(table,"appointments");
    return { select(_fields, options) {
      assert.deepEqual(options,{count:"exact", head:true});
      return {eq(column, owner) {
        assert.equal(column,"business_uuid");
        const rows = data[owner];
        if (!rows) return {error:true, count:0, eq:()=>({error:true,count:0})};
        return {count:rows.length,eq:(key,value)=>{
          assert.equal(key,"status");
          return {count:rows.filter(s=>s===value).length};
        }};
      }};
    }};
  }};
  const Page = renderModule("src/app/tenant-dashboard/analytics/page.tsx",{
    "@/features/tenant-dashboard/overview-data":{ getDashboardBusiness:async()=>({data:{id,name:id}}) },
    "@/lib/supabase/server-client":{ createSupabaseServerClient:async()=>db },
    "@/components/ui/card":{Card:"section"}, "@/components/ui/icon-tile":{IconTile:()=>null},
  }).default;
  const metrics = async () => [...renderToStaticMarkup(await Page()).matchAll(/<strong[^>]*>([^<]+)<\/strong>/g)].map(m=>m[1]);
  assert.deepEqual(await metrics(),["4","2","1"]);
  id = "empty";
  assert.deepEqual(await metrics(),["0","0","0"]);
  id = "outage";
  assert.deepEqual(await metrics(),Array(3).fill("Unavailable"));
});

test("notification reload honors the recipient, audience and current event version", async () => {
  let id = "first";
  const db = {from(table){
    assert.equal(table, "notification_acknowledgements");
    const markers = { first:["customer:visit-pending"], second:[] };
    let rows;
    return {select(){return this;},eq(column,user){
      assert.equal(column,"recipient"); rows=markers[user]; return this;
    },like(column,value){
      assert.equal(column,"event_key");rows=rows.filter(k=>k.startsWith(value.slice(0,-1)));return this;
    },order(){return this;},range:async()=>({data:rows.map(event_key=>({event_key}))})};
  }};
  const { NotificationInbox } = renderModule("src/features/notifications/notification-inbox.tsx",{
    "@/server/auth/guard":{requireUser:async()=>({user:{id}})},
    "@/lib/supabase/server-client":{createSupabaseServerClient:async()=>db},
    "@/lib/supabase/pages":load("src/lib/supabase/pages.ts"),
    "./components/notification-center": {NotificationCenter:({notifications})=>React.createElement("span",null,notifications.map(n=>n.read?"seen":"new").join(","))},
  });
  const render = async audience => renderToStaticMarkup(await NotificationInbox({
    audience, notifications:[{id:"visit-pending"},{id:"visit-confirmed"}],
  }));
  assert.equal(await render("customer"),"<span>seen,new</span>");
  assert.equal(await render("provider"),"<span>new,new</span>");
  id = "second";
  assert.equal(await render("customer"),"<span>new,new</span>");
});

test("supported legacy aliases take customers to their canonical destinations",async()=>{
  const routes = {
    "(public)/search":"/#browse", "(public)/pricing":"/subscriptions",
    "(public)/featured":"/#featured", "(public)/how-it-works":"/#how-it-works",
    "onboardings":"/list-your-business","onboardings/submitted":"/list-your-business",
    "(public)/b/[slug]/book/success":"/bookings",
    "(public)/b/[slug]/book":"/business-profile/a%20clinic/request-appointment",
  };
  for(const section of ["","/services","/photos","/reviews"]) routes["(public)/b/[slug]"+section]="/business-profile/a%20clinic";
  for(const [path,target] of Object.entries(routes)){
    const page = renderModule("src/app/"+path+"/page.tsx",{"next/navigation":{redirect:destination=>{throw new Error(destination);}}}).default;
    await assert.rejects(async()=>page({params:Promise.resolve({slug:"a clinic"})}),error=>error.message===target);
  }
});
