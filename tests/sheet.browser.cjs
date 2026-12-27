/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const tools = process.env.BROWSER_TOOLS;

test("Shared sheet respects keyboard navigation, focus return and maximized width", async (t) => {
  const { chromium } = require(path.join(tools, "playwright"));
  const esbuild = require(path.join(tools, "esbuild"));
  const build = await esbuild.build({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import { createRoot } from "react-dom/client";
      import { useState } from "react";
      import { Sheet, SheetContent } from "./src/components/ui/sheet";
      import { AlertDialog, AlertDialogTitle } from "./src/components/ui/alert-dialog";
      function Example() {
        const [confirm, setConfirm] = useState(false);
        const [open, setOpen] = useState(false);
        const [wide, setWide] = useState(false);
        return <>
          <button onClick={() => setOpen(true)}>Launch</button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent title="Details" onClose={() => setOpen(false)} className={wide ? "max-w-none" : ""}>
              <button onClick={() => setWide(true)}>Maximize</button>
              <input aria-label="Name" />
              <button onClick={() => setConfirm(true)}>Remove</button>
              <AlertDialog open={confirm} onOpenChange={setConfirm}>
                <AlertDialogTitle>Confirm removal</AlertDialogTitle>
              </AlertDialog>
            </SheetContent>
          </Sheet>
        </>;
      }
      createRoot(document.querySelector("main")).render(<Example />);` },
    platform: "browser", bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const css = ".next/static/css";
  const content = fs.readdirSync(css, { recursive: true }).filter((f) => f.endsWith(".css"))
    .map((f) => fs.readFileSync(path.join(css, f), "utf8")).join("\n");
  const browser = await chromium.launch({ executablePath: process.env.CHAT_BROWSER_EXECUTABLE });
  t.after(() => browser.close());
  for (const width of [390, 768, 1366]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.setContent("<main></main>");
    await page.addStyleTag({ content });
    await page.addScriptTag({ content: build.outputFiles[0].text });
    await page.getByText("Launch").click();
    const panel = page.getByRole("dialog", { name: "Details" });
    await panel.waitFor();
    assert.equal((await panel.boundingBox()).width, Math.min(width, 512));
    await page.waitForFunction(() => document.activeElement.closest('[role="dialog"]'));
    for (const key of ["Shift+Tab", "Tab", "Tab", "Tab", "Tab"]) {
      await page.keyboard.press(key);
      await page.waitForFunction(() => document.activeElement.closest('[role="dialog"]')).catch(async error => {
        console.error(width, key, await page.evaluate(() => document.activeElement.outerHTML.slice(0,150)));
        throw error;
      });
    }
    await page.getByText("Maximize").click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"]').offsetWidth === innerWidth);
    await page.getByText("Remove", {exact:true}).click();
    const confirm = page.getByRole("alertdialog", {name:"Confirm removal"});
    await confirm.waitFor();
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state:"hidden" });
    await page.waitForFunction(() => document.activeElement.textContent === "Remove");
    assert.ok(await panel.isVisible());
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement.textContent === "Launch" && document.activeElement.tagName === "BUTTON");
    await page.close();
  }
});
