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
async function contextFor(viewport, fixture, options = {}) {
  const context = await browser.newContext({ viewport, hasTouch:true, isMobile:true, serviceWorkers:"block", reducedMotion: "reduce", ...options });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/proxy") {
      assert.ok(fixture, "Proxy requests must have an explicit local fixture");
      return route.fulfill(fixture(url.searchParams.get("url")));
    }
    return route.continue();
  });
  return context;
}
async function hydrated(page) {
  const expected = new URL(page.url()).pathname.replace(/\/+$/, "") || "/";
  await page.waitForFunction(path => document.documentElement.dataset.fanficbinderRouteReady === path, expected);
}
const rateLimitedWork = "https://archiveofourown.org/works/42";
const rateLimitRequests = [];
const rateLimitFixture = source => {
  rateLimitRequests.push(source);
  assert.equal(source, rateLimitedWork, "Rate-limit fixture must receive the requested work URL");
  return {status:429, contentType:"application/json", headers:{"retry-after":"300"}, body:JSON.stringify({error:"Synthetic source rate limit", kind:"upstream_rate_limit"})};
};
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
        await hydrated(page);
        await page.locator("h1").waitFor();
        await page.getByRole("complementary", {name:"Privacy disclosure"}).waitFor();
        const geometry = await page.evaluate(() => ({
          width:document.documentElement.scrollWidth, viewport:innerWidth,
          header:getComputedStyle(document.querySelector("header")).position,
          banner:getComputedStyle(document.querySelector("aside[aria-label='Privacy disclosure']")).position,
          targets:[...document.querySelectorAll("nav[aria-label='Main navigation'] a, nav[aria-label='Footer navigation'] a, a[aria-label='Support me on Ko-fi'], .public-back-link, aside[aria-label='Privacy disclosure'] button")].map(node=>({text:node.textContent.trim(),height:node.getBoundingClientRect().height,width:node.getBoundingClientRect().width})),
          crumbs:[...document.querySelectorAll("nav[aria-label='Breadcrumb'] a")].map(node=>({text:node.textContent.trim(),height:node.getBoundingClientRect().height,width:node.getBoundingClientRect().width})),
          fields:[...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]),textarea,select,[role=combobox]")].filter(node=>node.getBoundingClientRect().width>1 && node.getBoundingClientRect().height>1 && getComputedStyle(node).visibility!=="hidden").map(node=>({id:node.id,size:parseFloat(getComputedStyle(node).fontSize)})),
        }));
        assert.ok(geometry.width <= viewport.width + 1, path + " horizontal overflow " + JSON.stringify(geometry));
        assert.ok(["static","relative"].includes(geometry.header), path + " oversized header must scroll");
        assert.notEqual(geometry.banner,"fixed", path + " disclosure must not cover controls");
        assert.notEqual(geometry.banner,"sticky", path + " disclosure must be in flow");
        assert.ok(geometry.targets.length > 0);
        for (const target of geometry.targets) assert.ok(target.height >= 43.5 && target.width >= 43.5, path + " small touch target: " + JSON.stringify(target));
        for (const crumb of geometry.crumbs) assert.ok(crumb.height >= 31.5 && crumb.width >= 31.5, path + " small breadcrumb: " + JSON.stringify(crumb));
        for (const field of geometry.fields) assert.ok(field.size >= 16, path + " small input: " + JSON.stringify(field));
      }
      assert.deepEqual(errors, [], "No runtime/hydration errors at " + viewport.width);
      console.log("PASS",engine, viewport.width, "layout and inputs");
    } finally { await context.close(); }
  }

  const context = await contextFor(profiles[2], rateLimitFixture);
  try {
    const page = await context.newPage();
    // Confirm the disclosure is present in prerendered HTML, and a saved preference hides it before hydration.
    const appScripts = origin + "/assets/*.js";
    const blockApp = route => route.abort();
    await page.route(appScripts, blockApp);
    await page.goto(origin + "/guides/ao3-to-epub/");
    const disclosure = page.getByRole("complementary", {name:"Privacy disclosure"});
    const headerDocumentTop = async () =>
      (await page.locator("header").boundingBox()).y +
      await page.evaluate(() => window.scrollY);
    await disclosure.waitFor();
    const dismissButton = disclosure.getByRole("button",{name:"Got it"});
    assert.equal(await dismissButton.isDisabled(),true,"First-paint dismissal is disabled until hydration");
    const earlyButton = await dismissButton.boundingBox();
    assert.ok(earlyButton,"Prerendered dismissal occupies its usual space");
    await page.touchscreen.tap(earlyButton.x+earlyButton.width/2,earlyButton.y+earlyButton.height/2);
    assert.equal(await page.evaluate(()=>localStorage.getItem("fanficbinder-disclosure-dismissed")),null,"Disabled early tap must not silently store a dismissal");
    assert.equal(await disclosure.isVisible(),true);
    const firstHeaderTop = await headerDocumentTop();
    await page.evaluate(()=>localStorage.setItem("fanficbinder-disclosure-dismissed","true"));
    await page.reload();
    await disclosure.waitFor({state:"hidden"});
    const returningHeaderTop = await headerDocumentTop();
    await page.unroute(appScripts, blockApp);
    await page.evaluate(()=>localStorage.removeItem("fanficbinder-disclosure-dismissed"));
    await page.reload();
    await hydrated(page);
    assert.ok(Math.abs((await headerDocumentTop())-firstHeaderTop) <= 2, "First-visit disclosure must not shift header during hydration");
    await dismissButton.tap(); // waits for hydration to enable the same control
    await disclosure.waitFor({state:"hidden"});
    await page.reload();
    await hydrated(page);
    await disclosure.waitFor({state:"hidden"});
    assert.ok(Math.abs((await headerDocumentTop())-returningHeaderTop) <= 2, "Remembered disclosure must not shift header during hydration");
    await page.locator("#guide-url-entry").fill(rateLimitedWork);
    await page.getByRole("button",{name:"Continue in the Binder"}).tap();
    await page.waitForURL(origin + "/");
    await hydrated(page);
    await page.waitForFunction(url => document.querySelector("#url-input")?.value === url, rateLimitedWork);
    await page.getByRole("button",{name:"Detect AO3 Chapters"}).tap();
    const error = page.getByRole("alert").filter({hasText:"Could not detect AO3 chapters."});
    await error.waitFor();
    assert.match(await error.innerText(), /Synthetic source rate limit/);
    assert.deepEqual(rateLimitRequests,[rateLimitedWork],"The intended HTTP 429 fixture must be hit exactly once");
    const retryNotice = page.getByTestId("ao3-detection-retry-notice");
    await retryNotice.waitFor();
    assert.match(await retryNotice.innerText(), /Retry detection at or after .+\(local time\)/);
    await page.getByRole("button",{name:"Detect AO3 Chapters"}).tap();
    await error.filter({hasText:"The source asked the importer to wait."}).waitFor();
    assert.deepEqual(rateLimitRequests,[rateLimitedWork],"Early retry must respect the existing proxy deadline");
    await retryNotice.waitFor();
    await page.getByRole("button",{name:"Use Manual Entry"}).tap();
    await page.getByRole("button",{name:"Add Custom Chapter"}).waitFor();
    await page.getByRole("tab",{name:"URL Fetcher"}).tap();
    await error.waitFor();
    await page.locator("#url-input").fill("https://archiveofourown.org/works/43");
    await error.waitFor({state:"hidden"});
    await retryNotice.waitFor({state:"hidden"});
    await page.getByRole("tab",{name:"Manual",exact:true}).tap();
    await page.getByRole("button",{name:"Add Custom Chapter"}).tap();
    await page.locator("#chapter-title").fill("Synthetic mobile chapter");
    await page.getByRole("dialog").locator("textarea").fill("Local synthetic content only.");
    await page.getByRole("button",{name:"Save Chapter"}).tap();
    await page.locator("#book-title").fill("Mobile regression");
    let downloads=0;
    page.on("download",()=>downloads++);
    await page.getByRole("button",{name:"Prepare EPUB"}).tap();
    await page.getByRole("button",{name:"Download EPUB"}).waitFor();
    assert.equal(downloads,0,"Preparing must not trigger a download");
    const [download] = await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Download EPUB"}).tap()]);
    assert.equal(await download.failure(),null);
    assert.equal(download.suggestedFilename(),"Mobile regression.epub");
    const file=join(scratch,"mobile.epub");
    await download.saveAs(file);
    const zip=await JSZip.loadAsync(await readFile(file));
    assert.equal(await zip.file("mimetype").async("string"),"application/epub+zip");
    assert.match(await zip.file("OEBPS/chapter_1.xhtml").async("string"),/Local synthetic content only/);
    console.log("PASS disclosure first paint, persistent errors, guide handoff and download");
    await page.getByText("Binder saved on this device",{exact:true}).waitFor();
    const notFound = await page.goto(origin+"/not-a-real-mobile-regression-route/");
    assert.equal(notFound.status(),404);
    for(const name of ["Browse the tools","AO3 to EPUB guide"]) {
      const link=page.getByRole("link",{name});
      const box = await link.boundingBox();
      assert.ok(box && box.height>=43.5 && box.width>=43.5);
      const href=await link.getAttribute("href");
      assert.equal((await context.request.get(origin+href)).status(),200);
    }
    console.log("PASS useful 404 recovery");
  } finally{await context.close();}

  // Successful fixtures are separate from the 429 context, so its real host pacer
  // cannot delay or contaminate this test. No request goes to AO3.
  const prefix = "https://archiveofourown.org/works/";
  const workA = prefix+"51", workB = prefix+"52", workPaused = prefix+"53";
  const requests=[];
  const shell=(title, chapters, navigation="")=>`<main><div class="work">${navigation}<div id="work-skin"><div id="workskin"><div class="preface"><h2 class="title">${title}</h2><h3 class="byline"><a rel="author">Test author</a></h3></div><div id="chapters">${chapters}</div></div></div></div></main>`;
  const fakeWorks = new Map([[workA,["Preview A",511,512]],[workB,["Preview B",521,522]],[workPaused,["Paused work",531,532]]]);
  function successFixture(source) {
    requests.push(source);
    for (const [url,[title,first,second]] of fakeWorks) {
      let body;
      if (source===url) {
        body=shell(title,'<div class="userstuff" role="article"><p>Preview prose.</p></div>',
          `<ul class="work navigation actions"><li class="chapter"><ul id="chapter_index"><li><form><select id="selected_id"><option value="${first}" selected>1. ${title} one</option><option value="${second}">2. ${title} two</option></select></form></li></ul></li></ul>`);
      } else if (source===url+"/chapters/"+first || source===url+"/chapters/"+second) {
        const one=source.endsWith("/"+first);
        if(url===workPaused && !one) return {status:404,contentType:"application/json",body:JSON.stringify({error:"Synthetic unavailable chapter",kind:"permanent"})};
        const label=title+(one?" one":" two");
        body=shell(title,`<div class="chapter" id="chapter-${one?1:2}"><div class="chapter preface"><h3 class="title"><a href="${source.replace("https://archiveofourown.org","")}">${label}</a></h3></div><div class="userstuff" role="article"><p>${label} synthetic body.</p></div></div>`);
      } else continue;
      return {status:200, contentType:"text/plain; charset=utf-8", headers:{"x-source-url":source,"x-source-kind":"html"}, body};
    }
    throw new Error("Unexpected local proxy fixture URL: "+source);
  }
  const success = await contextFor(profiles[2], successFixture);
  try {
    const page=await success.newPage();
    await page.goto(origin);
    await hydrated(page);
    await page.getByText("Binder saved on this device").waitFor();
    await page.locator("#url-input").fill(workPaused);
    await page.getByRole("button",{name:"Detect AO3 Chapters"}).tap();
    await page.getByRole("button",{name:"Import All 2 Chapters"}).tap();
    const paused=page.getByRole("region",{name:"Interrupted AO3 import"});
    await paused.getByRole("button",{name:"Resume AO3 Import"}).waitFor();
    await page.locator("#url-input").fill(workA);
    await page.getByRole("button",{name:"Detect AO3 Chapters"}).tap();
    await page.getByText("Preview A",{exact:true}).waitFor();
    // Real client-side route handoff; a hard navigation would hide the stale-preview regression.
    await page.evaluate(()=>{window.__mobileTestSameDocument="same";});
    await page.getByRole("navigation",{name:"Main navigation"}).getByRole("link",{name:"Guides",exact:true}).tap();
    await page.waitForURL(origin+"/guides/");
    await hydrated(page);
    await page.locator('main a[href="/guides/ao3-to-epub/"]').first().tap();
    await page.waitForURL(origin+"/guides/ao3-to-epub/");
    await hydrated(page);
    await page.locator("#guide-url-entry").fill(workB);
    await page.getByRole("button",{name:"Continue in the Binder"}).tap();
    await page.waitForURL(origin+"/");
    await hydrated(page);
    await page.waitForFunction(url=>document.querySelector("#url-input")?.value===url,workB);
    assert.equal(await page.evaluate(()=>window.__mobileTestSameDocument),"same");
    assert.equal(await page.getByText("Preview A",{exact:true}).count(),0);
    await page.getByRole("button",{name:"Detect AO3 Chapters"}).waitFor();
    await paused.getByRole("button",{name:"Resume AO3 Import"}).waitFor();
    await page.getByRole("heading",{name:"Paused work one",exact:true}).waitFor();
    await paused.getByRole("button",{name:"Discard Import Progress"}).tap();
    await page.getByRole("button",{name:"Detect AO3 Chapters"}).tap();
    await page.getByText("Preview B",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Import All 2 Chapters"}).tap();
    await page.getByRole("heading",{name:"Preview B two",exact:true}).waitFor();
    await page.getByText("Binder saved on this device").waitFor();
    assert.deepEqual(requests.filter(url=>url.startsWith(workB)),[workB,workB+"/chapters/521",workB+"/chapters/522"]);
    assert.deepEqual(requests.filter(url=>url.startsWith(workA)),[workA]);
    await page.locator("#book-title").fill("Ordered mobile regression");
    let downloads=0;
    page.on("download",()=>downloads++);
    await page.getByRole("button",{name:"Prepare EPUB"}).tap();
    await page.getByRole("button",{name:"Download EPUB"}).waitFor();
    assert.equal(downloads,0);
    const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Download EPUB"}).tap()]);
    assert.equal(await download.failure(),null);
    assert.equal(download.suggestedFilename(),"Ordered mobile regression.epub");
    const file=join(scratch,"ordered-mobile.epub");
    await download.saveAs(file);
    const zip=await JSZip.loadAsync(await readFile(file));
    const ordered=["Paused work one","Preview B one","Preview B two"];
    for(const [i,label] of ordered.entries()) {
      const chapter=zip.file("OEBPS/chapter_"+(i+1)+".xhtml");
      assert.ok(chapter);
      assert.ok((await chapter.async("string")).includes(label+" synthetic body."), "Wrong chapter content/order: "+label);
    }
    const opf=await zip.file("OEBPS/content.opf").async("string");
    const parsedSpine=await page.evaluate(xml=>{
      const doc=new DOMParser().parseFromString(xml,"application/xml");
      const items=[...doc.getElementsByTagName("item")];
      return [...doc.getElementsByTagName("itemref")].map(ref=>items.find(item=>item.getAttribute("id")===ref.getAttribute("idref"))?.getAttribute("href"));
    },opf);
    assert.deepEqual(parsedSpine,["chapter_1.xhtml","chapter_2.xhtml","chapter_3.xhtml"]);
    console.log("PASS real touch handoff clears stale preview, preserves paused/queued content and ordered EPUB");
  } finally { await success.close(); }
} finally {
  try { await browser?.close(); } finally {
    try { await new Promise(resolve=>server.close(resolve)); } finally {
      await rm(scratch,{recursive:true,force:true});
    }
  }
}
