import { chromium, expect } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { browserOptions } from "./browser-config.mjs";

const { values: args } = parseArgs({ options: {
  page:{ type:"string", default:"home" }, path:{ type:"string" },
  width:{ type:"string", default:"1440" }, height:{ type:"string", default:"1000" },
  theme:{ type:"string", default:"light" }, motion:{ type:"string", default:"normal" },
  hover:{ type:"string" }, control:{ type:"string" }, cartridge:{ type:"string" }, phase:{ type:"string", default:"settled" },
  output:{ type:"string" }, port:{ type:"string", default:"3000" }, help:{ type:"boolean" },
  listening:{ type:"string" }, history:{ type:"boolean" }, "share-image":{type:"boolean"},
  "open-photos":{type:"boolean"}, "photo-dither":{type:"boolean"}, develop:{type:"string"}, palette:{type:"string"}, photo:{type:"string"}, "scatter-at":{type:"string"},
} });
const paths = { home:"/", resume:"/resume/", zine:"/after-hours/", photos:"/photos/", archive:"/zine/", favicon:"/favicon-studies/index.html" };
if (args.help) {
  console.log("npm run review -- --page home|resume|zine|photos|archive|favicon [--hover PROJECT_ID] [--control SELECTOR] [--cartridge 'Stadia'] [--phase settled|dither|cartridge|fade|resolve|turn] [--theme light|dark] [--motion normal|reduce] [--width 1440 --height 1000] [--output test-results/review/image.png] [--path '/?project=ai-mode-nudges&view=case-study'] [--port 3000] [--open-photos] [--photo 1] [--photo-dither] [--develop 1] [--palette 1]");
  process.exit(0);
}
if (!paths[args.page] || !["light", "dark"].includes(args.theme) || !["normal", "reduce"].includes(args.motion) || !["settled", "dither", "cartridge", "fade", "resolve", "turn"].includes(args.phase)) throw new Error("Invalid option; use --help.");
if (args.phase !== "settled" && args.motion === "reduce") throw new Error("Mid-animation captures require --motion normal.");
if (args.phase === "dither" && !args.hover || args.phase === "turn" && args.page !== "zine") throw new Error("dither requires --hover; a turn capture requires --page zine.");
if(args.phase==='cartridge'&&args.page!=='home'&&!args.path?.includes('view=case-study'))throw new Error('A cartridge capture requires the home page or a case-study --path.');
if(args.phase==='cartridge'&&args.cartridge)throw new Error('Use --phase cartridge without --cartridge for the initial entrance; company swaps preserve the current motion.');
if(['fade','resolve'].includes(args.phase)&&(!args.cartridge||args.page!=='home'||args.path?.includes('view=case-study')))throw new Error('A fade or resolve capture requires --page home and --cartridge.');
if(args.develop&&(!Number.isInteger(Number(args.develop))||Number(args.develop)<1||args.page!=='photos'||args.photo))throw new Error('Use --develop with a valid 1-based photo on --page photos, without --photo.');
if(args.palette&&(!Number.isInteger(Number(args.palette))||Number(args.palette)<1||Number(args.palette)>6||args.page!=='photos'))throw new Error('Use --palette 1..6 with --page photos.');
const width = Number(args.width), height = Number(args.height), port = Number(args.port);
if (![width, height, port].every(n => Number.isInteger(n) && n > 0) || port > 65535) throw new Error("Use positive integer dimensions and a valid port.");
const baseURL = `http://127.0.0.1:${port}`;
const output = resolve(args.output || `test-results/review/${args.page}-${args.theme}-${args.phase}.png`);

async function ensureServer() {
  const documentIsOurs = async () => {
    const response = await fetch(baseURL, { signal:AbortSignal.timeout(1000) });
    const html = await response.text();
    if (!response.ok || !html.includes('/@vite/client') || !html.includes('/src/cartridge/main.jsx')) throw new Error(`Port ${port} serves a different app or a production build; use another --port.`);
  };
  try { await documentIsOurs(); return async () => {}; }
  catch (error) { if (!error.cause && error.name !== "TimeoutError") throw error; }
  const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd:process.cwd(), stdio:["ignore", "pipe", "pipe"] });
  let log = "", failure;
  server.on("error", error => { failure = error; });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", chunk => { log = (log + chunk).slice(-2000); });
  const stop = async () => {
    if (server.exitCode !== null) return;
    const exited = new Promise(done => server.once("exit", done));
    server.kill("SIGTERM"); await Promise.race([exited, delay(2000)]);
  };
  try {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (failure || server.exitCode !== null) throw failure || new Error(log);
      try { await documentIsOurs(); return stop; } catch (error) { if (!error.cause && error.name !== "TimeoutError") throw error; }
      await delay(150);
    }
    throw new Error(`Vite did not become ready. ${log}`);
  } catch (error) { await stop(); throw error; }
}

const stopServer = await ensureServer();
let browser;
try {
  browser = await chromium.launch(browserOptions);
  const page = await browser.newPage({ viewport:{ width, height }, reducedMotion:args.motion === "reduce" ? "reduce" : "no-preference" });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const listening=args.listening?JSON.parse(await readFile(resolve(args.listening),'utf8')):null;
  await page.route("**/api/listening", route => route.fulfill(listening?{json:listening}:{status:204}));
  await page.route("**/api/weather", route => route.fulfill({ status:204 }));
  await page.addInitScript(({ theme, phase, company, scatter }) => {
    localStorage.setItem("cartridge-color-mode", theme); localStorage.setItem("zine-color-mode", theme);
    const companyId=({Google:'search',Search:'search','Google Search':'search',Stadia:'stadia',Gmail:'gmail',Blizzard:'blizzard','Blizzard Entertainment':'blizzard'})[company];
    window.__review = { armed:Boolean(scatter)||phase==='cartridge'&&!company, frozen:false, held:[], phase, scatter, company:companyId };
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => raf(now => {
      const state = window.__review;
      if (state.armed) {
        if(state.scatter&&document.querySelector('.floating-photo-gallery')?.dataset.entrance===state.scatter)state.frozen=true;
        const dither = document.querySelector('.recent-preview-dither[data-state="revealing"]');
        const book = document.querySelector(".after-hours-book"), progress = Number(book?.dataset.turnProgress);
        const cartridge=document.querySelector('.case-cartridge-stage[data-dissolve="revealing"],.hero-cartridge-stage[data-dissolve="revealing"]'),reveal=Number(cartridge?.dataset.revealProgress);
        if (state.phase === "dither" && dither && Number(dither.style.opacity) > .2 || state.phase === "turn" && book?.dataset.phase === "turning" && progress > .35 && progress < .75) state.frozen = true;
        if(state.phase==='cartridge'&&cartridge&&(!state.company||cartridge.dataset.cartridge===state.company)&&reveal>.35&&reveal<.75)state.frozen=true;
        const hero=document.querySelector('.hero-cartridge-stage'),fade=Number(hero?.dataset.fadeProgress);
        if(state.phase==='fade'&&hero?.dataset.cartridge===state.company&&hero.dataset.appearanceState==='fading'&&fade>.25&&fade<.75)state.frozen=true;
        const surface=Number(hero?.dataset.surfaceReveal);
        if(state.phase==='resolve'&&hero?.dataset.cartridge===state.company&&surface>.1&&surface<.6)state.frozen=true;
      }
      // Freeze only the target animation, leaving Playwright/other RAFs alive.
      const target = state.scatter||["cartridge","fade","resolve"].includes(state.phase) ? "tick" : state.phase === "dither" ? "paint" : "frame";
      if (state.frozen && callback.name === target) { state.held.push(callback); return; }
      callback(now);
    });
  }, { theme:args.theme, phase:args.phase, company:args.cartridge, scatter:args["scatter-at"] });
  await page.goto(new URL(args.path || paths[args.page], baseURL).href, { waitUntil:"domcontentloaded" });
  await page.evaluate(() => document.fonts.ready);
  if(args.page==='favicon'){await expect(page.locator('body')).toHaveClass('favicon-study');await page.locator('img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));}
  const wait = { timeout:60000 };
  if (args.page === "home" && !args.path?.includes("view=case-study")) {
    await expect(page.locator(".collection")).toHaveAttribute("data-status", /ready|fallback/, wait);
    if(args.phase!=="cartridge"&&await page.locator('.hero-cartridge[data-status="ready"]').count())await expect(page.locator('.hero-cartridge-stage')).toHaveAttribute('data-intro','settled',wait);
    if (await page.locator(".cartridge-stage").count() && await page.locator(".collection").getAttribute("data-status") === "ready") await expect(page.locator(".cartridge-stage")).toHaveAttribute("data-interactive", "true", wait);
  } else if (args.page === "zine") {
    await expect(page.locator(".after-hours")).toHaveAttribute("data-ready", "true", wait);
    if (await page.locator(".after-hours-book").isVisible()) await expect(page.locator(".after-hours-book")).toHaveAttribute("data-phase", "ready", wait);
  } else if (args.page === "resume") {
    if (await page.locator(".resume-floating-frame").getAttribute("aria-hidden") === "false") {
      await expect(page.locator(".resume-sheet")).toHaveAttribute("data-art-ready", "true", wait);
      await expect(page.locator(".resume-sheet")).toHaveAttribute("data-surface", /webgl|fallback/, wait);
      await expect(page.locator(".resume-sheet")).toHaveAttribute("data-paper-intro", "complete", wait);
    } else await expect(page.locator(".resume-read-sheet")).toBeVisible(wait);
  } else if (args.page === "photos") await expect(page.locator(".photos-page")).toHaveAttribute("data-ready", "true", wait);
  else if (args.page === "archive") {
    await expect(page.locator(".spellbook")).toHaveAttribute("data-presentation", "ready", wait);
    await expect(page.locator(".book-stage")).toHaveAttribute("data-phase", "ready", wait);
  }
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("[data-reveal],[data-reveal-gate]")].every(el => {
    const rect = el.getBoundingClientRect();
    const blocker = el.closest('[inert]');
    return !rect.width || !rect.height || rect.bottom <= 0 || rect.top >= innerHeight || !!el.closest('[aria-hidden="true"]') || blocker && blocker.dataset.revealInert !== "true" || el.dataset.revealReady === "true";
  })), wait).toBe(true);
  if (args.cartridge) {
    const name=({Search:"Google","Google Search":"Google","Blizzard Entertainment":"Blizzard"})[args.cartridge]||args.cartridge;
    if(args.phase!=="settled")await page.evaluate(()=>{window.__review.armed=true});
    const control=page.getByRole("button", { name:`Show ${name} cartridge`, exact:true });
    await control.hover();
    await expect(page.locator('.hero-cartridge-stage')).toHaveAttribute('data-cartridge',await control.getAttribute('data-company'),wait);
    if(args.phase==="settled"){
      await expect(page.locator(".hero-cartridge-stage")).toHaveAttribute("data-intro", "settled", wait);
      await expect(page.locator(".hero-cartridge-stage")).toHaveAttribute("data-turn-state", "settled", wait);
      await expect(page.locator(".hero-cartridge-stage")).toHaveAttribute("data-appearance-state", "settled", wait);
      await expect(page.locator(".hero-cartridge-stage")).toHaveAttribute("data-surface-reveal", "1.0000", wait);
    }
  }
  if (args.phase !== "settled") await page.evaluate(() => { window.__review.armed = true; });
  if (args.hover) {
    const row = page.locator(`[data-project="${args.hover}"] .recent-project-link`);
    await row.hover();
    const kind = await page.locator(".recent-preview-content").getAttribute("data-kind");
    const dither = kind === "zine" || kind === "film";
    if (args.phase === "settled") {
      await expect(page.locator(".recent-preview-dither")).toHaveAttribute("data-state", "complete", wait);
      if (kind === "zine") await expect(page.locator(".zine-preview-scene")).toHaveAttribute("data-preview-intro", "settled", wait);
      if (kind === "film") {
        await expect(page.locator(".film-camera-dock")).toHaveAttribute("data-status", "ready", wait);
        if(args.motion!=="reduce")await expect(page.locator(".film-camera-dock")).toHaveAttribute("data-intro", "settled", wait);
      }
      if (!dither) await page.locator('.recent-solid-visual').evaluate(async element => { await Promise.allSettled(element.getAnimations().map(animation => animation.finished)); });
    }
  }
  if (args.phase === "turn") {
    // Open the cover first; its phase is "opening", not an interior "turning".
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(".after-hours-book")).toHaveAttribute("data-phase", "ready", wait);
    await expect(page.locator(".after-hours-book")).toHaveAttribute("data-view", "spread", wait);
    await page.keyboard.press("ArrowRight");
  }
  if (args.phase !== "settled") await expect.poll(() => page.evaluate(() => window.__review.frozen), wait).toBe(true);
  else await page.evaluate(async () => { const root = document.querySelector(".collection"); if (root) await Promise.allSettled(root.getAnimations().map(animation => animation.finished)); });
  if(args.page==='photos'){
    await expect(page.locator('.floating-photo-gallery')).toHaveAttribute('data-status',/ready|fallback/,wait);
    if(!args['scatter-at'])await expect(page.locator('.floating-photo-gallery')).toHaveAttribute('data-entrance','complete',wait);
    await expect(page.locator('.zine-header')).toHaveAttribute('data-reveal-ready','true',wait);
    if(args['scatter-at']){if(!['stacked','spreading'].includes(args['scatter-at']))throw new Error('Use --scatter-at stacked|spreading.');await expect(page.locator('.floating-photo-gallery')).toHaveAttribute('data-entrance',args['scatter-at'],wait);}
    if(args.develop){
      const photo=page.locator('.floating-photo-hit').nth(Number(args.develop)-1);await photo.focus();await page.keyboard.down(' ');await expect(photo).toHaveAttribute('data-develop','1.000',wait);
    }
    if(args.palette){
      for(let i=0;i<Number(args.palette);i++)await page.mouse.click(2,140);
      await expect(page.locator('.floating-photo-gallery')).toHaveAttribute('data-palette-state','settled',wait);
    }
    if(args.photo){
      const index=Number(args.photo)-1,photos=page.locator('.floating-photo-hit');
      if(!Number.isInteger(index)||index<0||index>=await photos.count())throw new Error('Use a valid 1-based --photo number.');
      await photos.nth(index).focus();await page.keyboard.press('Enter');await expect(page.getByRole('dialog')).toBeVisible(wait);
      if(args['photo-dither']){
        await expect.poll(()=>page.getByRole('dialog').locator('img').evaluate(el=>el.getAnimations().length),wait).toBeGreaterThan(0);
        await page.getByRole('dialog').locator('img').evaluate(el=>{const a=el.getAnimations()[0];a.pause();a.currentTime=a.effect.getTiming().duration*.55});
      }else await expect(page.getByRole('dialog')).toHaveAttribute('data-phase','visible',wait);
    }
  }
  if(args.control){
    const control=page.locator(args.control);
    if(args.page==='photos'&&await control.evaluate(el=>el.matches('.floating-photo-hit'))){const box=await control.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:12});await expect(page.locator('.floating-photo-gallery')).toHaveAttribute('data-wake','active',wait)}else await control.hover();
    if(await control.evaluate(el=>el.classList.contains('control-hover-target'))){
      await expect(control).toHaveAttribute('data-hover-active','true',wait);
      if(await control.getAttribute('data-hover-kind')==='impression'){await expect(control.locator('.ink-impression')).toHaveAttribute('data-state','printed',wait);await control.locator('.ink-impression').evaluate(async el=>{await Promise.allSettled(el.getAnimations().map(a=>a.finished))});}
      else if(await control.getAttribute('data-hover-kind')==='underline'){const copy=control.locator('.link-copy');await expect(await copy.count()?copy:control).toHaveCSS('text-decoration-style','dotted');}
      else if(await control.getAttribute('data-hover-kind')==='highlight'){await expect(control).toHaveAttribute('data-hover-active','true');}
      else if(await control.getAttribute('data-hover-kind')==='stamp')await expect(control.locator('.ink-stamp')).toHaveAttribute('data-state','printed',wait);
      else if(await control.getAttribute('data-hover-kind')==='dot')await expect.poll(()=>page.locator('.traveling-dot[data-active="true"]').evaluate(el=>el.getAnimations().length),wait).toBe(0);
      else await expect.poll(()=>control.locator('.registration-marks').evaluate(el=>el.getAnimations({subtree:true}).length),wait).toBe(0);
    }
  }
  if(args.history){await page.getByRole('button',{name:'Show last five songs',exact:true}).click();await expect(page.getByRole('region',{name:'Recently listened'})).toBeVisible(wait)}
  if(args['share-image']) {
    if(args.page!=='home'||args.theme!=='dark'||args.cartridge||args.hover||width!==1200||height!==630)throw new Error('Share images require the default dark home cartridge at 1200×630.');
    await page.addStyleTag({content:`
      body { background:#000 !important; }
      body * { visibility:hidden !important; }
      #hero-cartridge, #hero-cartridge * { visibility:visible !important; }
      #hero-cartridge { position:fixed !important; left:200px !important; top:15px !important; width:800px !important; height:600px !important; margin:0 !important; opacity:1 !important; transform:none !important; filter:grayscale(1) !important; }
      .hero-cartridge-stage { width:400px !important; height:300px !important; transform:scale(2) !important; transform-origin:top left !important; image-rendering:pixelated; }
    `});
    await page.waitForFunction(()=>{const c=document.querySelector('.hero-cartridge-stage canvas');return c&&c.width===400});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
  await mkdir(dirname(output), { recursive:true }); await page.screenshot({ path:output });
  console.log(`Saved ${output}`);
  if (errors.length) throw new Error(errors.join("\n"));
} finally { await browser?.close(); await stopServer(); }
