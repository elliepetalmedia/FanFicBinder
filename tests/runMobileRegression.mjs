// Optional real-browser regression gate. Run after npm run build.
// Use the existing approved browser toolkit or an already installed Playwright package.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, stat, mkdtemp, rm } from "node:fs/promises";
import { join, resolve, extname, sep } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import JSZip from "jszip";

const toolkit = process.env.FANFICBINDER_BROWSER_TOOLKIT;
const requireBrowser = toolkit ? createRequire(join(toolkit, "diagram-toolkit", "package.json")) : createRequire(import.meta.url);
let playwright;
try { playwright = requireBrowser(toolkit ? "playwright-core" : "playwright"); }
catch (error) { if (toolkit || error.code !== "MODULE_NOT_FOUND") throw error; playwright = requireBrowser("playwright-core"); }
const engine = process.env.FANFICBINDER_MOBILE_ENGINE || "chromium";
assert.ok(["chromium", "webkit"].includes(engine), "Select chromium or webkit");
const dist = resolve("dist/public");
await stat(join(dist, "index.html"));
await stat(join(dist, "404.html"));
const sitemap = await readFile(join(dist, "sitemap.xml"), "utf8");
const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname);
assert.ok(paths.length > 0, "Production sitemap must include routes");
assert.equal(new Set(paths).size, paths.length, "Sitemap paths must be unique");
const scratch = await mkdtemp(join(tmpdir(), "fanfic-mobile-regression-"));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json", ".xml": "application/xml" };
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    let file = resolve(dist, "." + pathname);
    if (file !== dist && !file.startsWith(dist + sep)) throw new Error("Unknown path");
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    const body = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(await readFile(join(dist, "404.html")));
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
let browser;
const profiles = [{width:320,height:568}, {width:344,height:800}, {width:390,height:844}, {width:412,height:915}, {width:673,height:900}, {width:780,height:360}, {width:820,height:1180}, {width:1180,height:820}];
const routes = paths;
async function contextFor(viewport, options = {}) {
  const context = await browser.newContext({ viewport, hasTouch:true, isMobile:true, reducedMotion: "reduce", ...options });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/proxy") return route.fulfill({status: 429, contentType:"application/json", headers:{"retry-after":"60"}, body:JSON.stringify({error:"Synthetic source rate limit",kind:"upstream_rate_limit"})});
    return route.continue();
  });
  return context;
}
try {
  const executablePath = process.env.FANFICBINDER_MOBILE_BROWSER;
  browser = await playwright[engine].launch({
    headless:true,
    ...(engine === "chromium" ? { chromiumSandbox:true, ...(process.env.FANFICBINDER_MOBILE_CHANNEL ? {channel:process.env.FANFICBINDER_MOBILE_CHANNEL} : {}) } : {}),
    ...(executablePath ? {executablePath} : {}),
  });
  for (const viewport of profiles) {
    const context = await contextFor(viewport);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      for (const path of routes) {
        const response = await page.goto(origin+path);
        assert.equal(response.status(), 200, path);
        await page.locator("h1").waitFor();
        await page.getByRole("complementary", {name:"Privacy disclosure"}).waitFor();
        const geometry = await page.evaluate(() => ({
          width:document.documentElement.scrollWidth, viewport:innerWidth,
          header:getComputedStyle(document.querySelector("header")).position,
          banner:getComputedStyle(document.querySelector("aside[aria-label='Privacy disclosure']")).position,
          targets:[...document.querySelectorAll("nav[aria-label='Main navigation'] a, nav[aria-label='Footer navigation'] a, a[aria-label='Support me on Ko-fi']")].map(node=>({text:node.textContent.trim(),height:node.getBoundingClientRect().height})),
          fields:[...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]),textarea,select,[role=combobox]")].filter(node=>node.getBoundingClientRect().width>1 && node.getBoundingClientRect().height>1 && getComputedStyle(node).visibility!=="hidden").map(node=>({id:node.id,size:parseFloat(getComputedStyle(node).fontSize)})),
        }));
        assert.ok(geometry.width <= viewport.width + 1, path + " horizontal overflow " + JSON.stringify(geometry));
        assert.notEqual(geometry.header, "sticky", path + " oversized header must scroll");
        assert.notEqual(geometry.banner,"fixed", path + " disclosure must not cover controls");
        assert.notEqual(geometry.banner,"sticky", path + " disclosure must be in flow");
        assert.ok(geometry.targets.length > 0);
        for (const target of geometry.targets) assert.ok(target.height >= 43.5, path + " small touch target: " + JSON.stringify(target));
        for (const field of geometry.fields) assert.ok(field.size >= 16, path + " small input: " + JSON.stringify(field));
      }
      assert.deepEqual(errors, [], "No runtime/hydration errors at " + viewport.width);
      console.log("PASS",engine, viewport.width, "layout and inputs");
    } finally { await context.close(); }
  }

  const context = await contextFor(profiles[2]);
  try {
    const page = await context.newPage();
    // Confirm the disclosure is present in prerendered HTML, and a saved preference hides it before hydration.
    let blockApp = true;
    await page.route("**/assets/*.js", route=>blockApp ? route.abort() : route.continue());
    await page.goto(origin + "/guides/ao3-to-epub/");
    const disclosure = page.getByRole("complementary", {name:"Privacy disclosure"});
    await disclosure.waitFor();
    await page.evaluate(()=>localStorage.setItem("fanficbinder-disclosure-dismissed","true"));
    await page.reload();
    await disclosure.waitFor({state:"hidden"});
    blockApp=false;
    await page.evaluate(()=>localStorage.removeItem("fanficbinder-disclosure-dismissed"));
    await page.reload();
    await disclosure.getByRole("button",{name:"Got it"}).click();
    await disclosure.waitFor({state:"hidden"});
    await page.reload();
    await disclosure.waitFor({state:"hidden"});
    await page.locator("#guide-url-entry").fill("https://archiveofourown.org/works/42");
    await page.getByRole("button",{name:"Continue in the Binder"}).click();
    await page.locator("#url-input").waitFor();
    assert.equal(await page.locator("#url-input").inputValue(),"https://archiveofourown.org/works/42");
    await page.getByRole("button",{name:"Detect AO3 Chapters"}).click();
    const error = page.getByRole("alert").filter({hasText:"Could not detect AO3 chapters."});
    await error.waitFor();
    await page.getByRole("button",{name:"Use Manual Entry"}).click();
    await page.getByRole("button",{name:"Add Custom Chapter"}).waitFor();
    await page.getByRole("tab",{name:"URL Fetcher"}).click();
    await error.waitFor();
    await page.locator("#url-input").fill("https://archiveofourown.org/works/43");
    await error.waitFor({state:"hidden"});
    await page.getByRole("tab",{name:"Manual",exact:true}).click();
    await page.getByRole("button",{name:"Add Custom Chapter"}).click();
    await page.locator("#chapter-title").fill("Synthetic mobile chapter");
    await page.getByRole("dialog").locator("textarea").fill("Local synthetic content only.");
    await page.getByRole("button",{name:"Save Chapter"}).click();
    await page.locator("#book-title").fill("Mobile regression");
    let downloads=0;
    page.on("download",()=>downloads++);
    await page.getByRole("button",{name:"Prepare EPUB"}).click();
    await page.getByRole("button",{name:"Download EPUB"}).waitFor();
    assert.equal(downloads,0,"Preparing must not trigger a download");
    const [download] = await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Download EPUB"}).click()]);
    assert.equal(await download.failure(),null);
    assert.equal(download.suggestedFilename(),"Mobile regression.epub");
    const file=join(scratch,"mobile.epub");
    await download.saveAs(file);
    const zip=await JSZip.loadAsync(await readFile(file));
    assert.equal(await zip.file("mimetype").async("string"),"application/epub+zip");
    assert.match(await zip.file("OEBPS/chapter_1.xhtml").async("string"),/Local synthetic content only/);
    console.log("PASS disclosure first paint, persistent errors, guide handoff and download");
    const notFound = await page.goto(origin+"/not-a-real-mobile-regression-route/");
    assert.equal(notFound.status(),404);
    for(const name of ["Browse the tools","AO3 to EPUB guide"]) {
      const link=page.getByRole("link",{name});
      assert.ok((await link.boundingBox()).height>=43.5);
      const href=await link.getAttribute("href");
      assert.equal((await context.request.get(origin+href)).status(),200);
    }
    console.log("PASS useful 404 recovery");
  } finally{await context.close();}
} finally {
  try { await browser?.close(); } finally {
    try { await new Promise(resolve=>server.close(resolve)); } finally {
      await rm(scratch,{recursive:true,force:true});
    }
  }
}
