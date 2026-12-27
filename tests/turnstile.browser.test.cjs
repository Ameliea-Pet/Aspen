/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const tools = process.env.TURNSTILE_BROWSER_TOOLS;

test("Turnstile gates email actions, supports retries and refreshes tokens on mobile and desktop", {skip: !tools}, async t => {
  const { chromium } = require(path.join(tools, "playwright"));
  const esbuild = require(path.join(tools, "esbuild"));
  const build = await esbuild.build({
    stdin: {loader:"tsx",resolveDir:process.cwd(),contents:`
      import {createRoot} from "react-dom/client";
      import {AuthDialog} from "./src/features/auth/components/auth-dialog";
      createRoot(document.querySelector("main")).render(<AuthDialog open initialMode="signup" onOpenChange={()=>{}}/>);`},
    platform:"browser", bundle:true, write:false, jsx:"automatic",
    define:{ "process.env": "{}", "process.env.NODE_ENV":'"production"', "process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY":'"fixture"',
      "process.env.NEXT_PUBLIC_SUPABASE_URL":'"https://example.test"', "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY":'"public"'},
  });
  const root = ".next/static/css";
  const css = fs.readdirSync(root,{recursive:true}).filter(file=>file.endsWith(".css"))
    .map(file=>fs.readFileSync(path.join(root,file),"utf8")).join("\n");
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHAT_BROWSER_EXECUTABLE || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"});
  t.after(()=>browser.close());
  for (const width of [320,1280]) {
    const page = await browser.newPage({viewport:{width,height:640}});
    const errors=[], tokens=[];
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/*",async route=>{
      const url = new URL(route.request().url());
      if(url.pathname === "/") return route.fulfill({contentType:"text/html",body:'<!doctype html><style>'+css+'</style><main></main><script src="/bundle.js"></script>'});
      if(url.pathname === "/bundle.js") return route.fulfill({contentType:"application/javascript",body:build.outputFiles[0].text});
      if(url.hostname === "challenges.cloudflare.com") return route.fulfill({contentType:"application/javascript",body:`
        window.widgets=[];
        window.turnstile={render:(node,options)=>{widgets.push(options);return String(widgets.length)},remove:()=>{}};
      `});
      if(url.pathname === "/api/auth/email") {
        tokens.push(route.request().postDataJSON().gotrue_meta_security.captcha_token);
        return route.fulfill({json:{}});
      }
      return route.abort();
    });
    await page.goto("https://app.example.test/");
    await page.waitForFunction(()=>window.widgets?.length===1);
    const submit=page.locator('button[type="submit"]');
    assert.ok(await submit.isDisabled());
    await page.evaluate(()=>window.widgets.at(-1)["error-callback"]());
    await page.getByRole("button",{name:"Retry"}).click();
    await page.waitForFunction(()=>window.widgets.length===2);
    await page.evaluate(()=>window.widgets.at(-1).callback("expired"));
    await page.waitForFunction(()=>!document.querySelector("button[type=submit]").disabled);
    await page.evaluate(()=>window.widgets.at(-1)["expired-callback"]());
    assert.ok(await submit.isDisabled());
    await page.locator("#auth-email").fill("person@example.test");
    await page.locator("#auth-password").fill("example123");
    await page.locator("#auth-confirm-password").fill("example123");
    await page.evaluate(()=>window.widgets.at(-1).callback("first"));
    await submit.click();
    await page.getByText("Check your email",{exact:true}).waitFor();
    await page.waitForFunction(()=>window.widgets.length>=3);
    await page.evaluate(()=>window.widgets.at(-1).callback("second"));
    await page.getByRole("button",{name:"Resend verification email"}).click();
    await page.getByText(/Resend available/).waitFor();
    assert.deepEqual(tokens,["first","second"]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.deepEqual(errors,[]);
    await page.close();
  }
});
