import { test, expect, funFacts, names, dates, body, load, choose, point } from "./support/portfolio.js";
import { writeFile } from "node:fs/promises";

test.use({ webgl: false });
// Tests with explicit light-theme expectations should not depend on the site default.
test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem("cartridge-color-mode","light"))});

test("green hero cartridge favicon keeps visible dither and a transparent background", async ({ page }, testInfo) => {
  await page.emulateMedia({reducedMotion:"reduce"});
  const icon=page.locator('link[rel="icon"]');
  const pixels=size=>icon.evaluate(async(el,size)=>{
    const image=new Image();image.src=el.href;await image.decode();
    const canvas=document.createElement("canvas");canvas.width=canvas.height=size;
    const context=canvas.getContext("2d");context.drawImage(image,0,0,size,size);
    const data=context.getImageData(0,0,size,size).data;let solid=0,clear=0;
    for(let i=0;i<data.length;i+=4){if(data[i+3]===0)clear++;if(data[i+3]>180&&data[i+1]>data[i]*1.2&&data[i+1]>data[i+2]*1.1)solid++}
    const pixel=(x,y)=>Array.from(context.getImageData(x,y,1,1).data);
    const center=context.getImageData(size/4,size*3/8,size/2,size/4).data;let gaps=0,ink=0;for(let i=3;i<center.length;i+=4){if(center[i]===0)gaps++;if(center[i]>180)ink++}
    return {corner:pixel(0,0),outside:pixel(2,Math.floor(size/2)),solid,clear,gaps,ink,png:canvas.toDataURL("image/png")};
  },size);
  for(const colorScheme of ['light','dark']){
    await page.emulateMedia({colorScheme});
    for(const path of ["/","/resume/","/after-hours/","/photos/"]) {
      await page.goto(path);await expect(icon).toHaveAttribute("href","/favicon.svg?v=4");await expect(icon).toHaveAttribute("type","image/svg+xml");
      const image=await pixels(64);expect(image.corner[3]).toBe(0);expect(image.outside[3]).toBe(0);expect(image.solid).toBeGreaterThan(500);expect(image.clear).toBeGreaterThan(2000);
      const tab=await pixels(16);expect(tab.solid).toBeGreaterThan(30);expect(tab.corner[3]).toBe(0);expect(tab.gaps).toBeGreaterThan(8);expect(tab.ink).toBeGreaterThan(8);
      if(path==="/"){
        await writeFile(testInfo.outputPath(`green-cartridge-${colorScheme}-64.png`),Buffer.from(image.png.split(",")[1],"base64"));
        await writeFile(testInfo.outputPath(`green-cartridge-${colorScheme}-16.png`),Buffer.from(tab.png.split(",")[1],"base64"));
      }
    }
  }
});

test("hero text uses one regular weight with a stable passive reduced-motion role", async ({ page }) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>localStorage.setItem('cartridge-color-mode','light'));

  await page.goto('/');const role=page.locator('.role-rotator');
  await expect(page.locator('.intro-name')).toHaveText('Josh Lucas');expect(await role.evaluate(el=>el.tagName)).toBe('SPAN');
  await expect(role).not.toHaveAttribute('tabindex',/.+/);await expect(role).not.toHaveAttribute('aria-pressed',/.+/);
  await expect(role).toHaveAttribute('data-role','product designer');await expect(role).toHaveCSS('font-weight','400');
  await role.hover();await expect(role).toHaveCSS('opacity','1');await role.click();await expect(role).toHaveAttribute('data-role','product designer');
  expect(await role.evaluate(el=>getComputedStyle(el).cursor)).not.toBe('pointer');
  expect(await page.locator('.portfolio-name').evaluate(el=>getComputedStyle(el).fontWeight)).toBe('400');
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:1000});
    expect(await page.locator('.intro-title,.intro-name,.role-rotator,.bio-continuation,.random-fact').evaluateAll(els=>els.map(el=>getComputedStyle(el).fontSize))).toEqual(Array(5).fill('15px'));
    const weights=await page.locator('.intro-title,.intro-title *,.random-fact,.random-fact *').evaluateAll(els=>[...new Set(els.map(el=>getComputedStyle(el).fontWeight))]);expect(weights).toEqual(['400']);
  }
  for(const dark of [false,true]) {
    if(dark)await page.getByRole('button',{name:'Switch to dark mode'}).click();
    const gray=await page.locator('.recent-project-team').first().evaluate(el=>getComputedStyle(el).color);
    await expect(page.locator('[data-company="search"]')).toHaveCSS('color',gray);await expect(page.locator('[data-company="search"]')).toHaveCSS('text-decoration-line','none');
    await expect.poll(()=>page.locator('.intro-title,.bio-continuation,.intro-muted,.random-fact').evaluateAll(els=>[...new Set(els.map(el=>getComputedStyle(el).color))])).toEqual([gray]);
    const ink=await page.locator('.recent-project-name').first().evaluate(el=>getComputedStyle(el).color);
    await expect(page.locator('.intro-name')).toHaveCSS('color',ink);await expect(role).toHaveCSS('color',ink);
  }
});

test("each load chooses a supplied fact without immediate repeats; interactions keep the current one", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });

  await page.goto("/"); let previous = "";
  for (let i = 0; i < 4; i++) {
    await expect(page.locator(".collection")).toHaveAttribute("data-status", "fallback");
    const fact = await page.locator(".random-fact").textContent();
    expect(funFacts).toContain(fact); expect(fact).not.toBe(previous); previous = fact;
    if (i < 3) await page.reload();
  }
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.locator(".role-rotator").click();
  expect(await page.locator(".random-fact").textContent()).toBe(previous);
});

test("intro words still sweep in reading order", async ({ page }) => {
  // Isolate DOM motion from GPU timing; these interactions also work in fallback.

  await page.goto("/");
  await expect(page.locator(".collection")).toHaveAttribute("data-presented", "true", { timeout: 60000 });
  await page.locator(".intro-word").first().waitFor();
  const sweep = await page.locator(".intro-word").evaluateAll((elements) => {
    const values = elements.map((el) => {
      const animation = el.getAnimations()[0]; animation.pause(); animation.currentTime = 600;
      const style = getComputedStyle(el);
      return { delay: parseFloat(style.animationDelay), opacity: Number(style.opacity), blur: style.filter, duration: style.animationDuration };
    });
    return values;
  });
  expect(sweep[0].opacity).toBeGreaterThan(sweep.at(-1).opacity);
  expect(sweep[0].duration).toBe("0.7s"); expect(sweep[0].blur).toMatch(/blur/);
  expect(sweep.every((value, i) => i === 0 || value.delay > sweep[i - 1].delay)).toBe(true);
});

test("all eight lowercase roles cycle with a shared entrance and no hover or click behavior", async ({ page }) => {
  const initial = new Date("2026-10-29T12:00:00Z"); await page.clock.install({time:initial}); await page.clock.pauseAt(initial);

  await page.goto("/"); const role=page.locator(".role-rotator");
  await expect(role).toHaveAttribute("data-ready","false");
  expect(await page.locator(".role-entrance").evaluate(el=>getComputedStyle(el).animationName)).toBe("intro-reveal");
  await page.clock.runFor(1001); await expect(role).toHaveAttribute("data-ready","true");
  const labels=["product designer","merch maker","brand developer","prototyper","systems thinker","storyteller","community builder", "riso artist"];
  for(const label of labels){
    await expect(role).toHaveAttribute("data-role",label);
    if(label.includes(" ")) expect(await role.locator(".role-suffix").evaluate(el=>getComputedStyle(el).animationName)).toBe("none");
    await page.clock.fastForward(2001); await expect(role.locator(".role-label")).toHaveClass(/is-leaving/); await page.clock.fastForward(280);
  }
  await expect(role).toHaveAttribute("data-role",labels[0]); await role.click();await expect(role).toHaveAttribute("data-paused","false");
  await page.clock.fastForward(2281);await expect(role).toHaveAttribute("data-role",labels[1]);
  await role.hover();await expect(role).toHaveCSS("opacity","1");await page.clock.fastForward(2281);await expect(role).toHaveAttribute("data-role",labels[2]);
});

test("unlinked metadata has a blinking clock, Pacific time and a weather fallback", async ({ page }) => {
  await page.clock.install({time:new Date("2026-10-29T19:10:00Z")});
  await page.emulateMedia({reducedMotion:"reduce"});

  await page.setViewportSize({width:390,height:844}); await page.goto("/");
  const meta=page.getByLabel("Local time and weather");
  await expect(meta.locator("time")).toHaveText("12:10 PM PDT"); await expect(meta).toContainText("58°F · Fog");
  expect(await meta.evaluate(el=>getComputedStyle(el).color)).toBe("rgb(98, 98, 106)");
  await expect(meta).not.toContainText("San Francisco"); await expect(meta.getByRole("link")).toHaveCount(0);
  await expect(meta.locator('.clock-colon')).toHaveCSS('animation-name','none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  const blink=await meta.locator('.clock-colon').evaluate(el=>{const a=el.getAnimations()[0];a.pause();a.currentTime=250;const on=getComputedStyle(el).opacity;a.currentTime=750;return {on,off:getComputedStyle(el).opacity};});
  expect(blink).toEqual({on:'1',off:'0'});
  await page.clock.fastForward(60050); await expect(meta.locator("time")).toHaveText("12:11 PM PDT");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.route("**/api/weather",route=>route.fulfill({status:502,contentType:"application/json",body:'{"error":"Unavailable"}'}));
  await page.reload(); await expect(meta.locator("time")).toBeVisible(); await expect(meta.getByRole("link")).toHaveCount(0);
});

test("footer and reader content reveal on entry and stay immediate for reduced motion", async ({ page }) => {
  await page.emulateMedia({reducedMotion:"no-preference"});

  await page.goto("/"); await expect(page.locator(".collection")).toHaveAttribute("data-status","fallback");
  await expect(page.locator(".footer-links")).toHaveAttribute("data-reveal-state","waiting");
  await page.locator(".footer-links").scrollIntoViewIfNeeded();
  for(const selector of [".footer-links",".listening-current"]) {
    const item=page.locator(selector); await expect(item).toHaveAttribute("data-reveal-state","visible");
    expect(await item.evaluate(el=>getComputedStyle(el).animationName)).toBe("content-reveal");
  }
  await page.getByRole("link",{name:/Store Redesign/}).click();
  const reader=page.getByRole("region",{name:"Stadia Store Redesign case study"});
  await expect(reader.locator("h1")).toHaveAttribute("data-reveal-state","visible");
  await reader.locator("footer").scrollIntoViewIfNeeded(); await expect(reader.locator(".footer-links")).toHaveAttribute("data-reveal-state","visible");
  await page.emulateMedia({reducedMotion:"reduce"});
  expect(await reader.locator(".footer-links").evaluate(el=>getComputedStyle(el).animationName)).toBe("none");
});

test("the page entrance continues from the hero into the footer on one timeline", async ({ page }) => {
  await page.setViewportSize({width:1280,height:1400});
  await page.emulateMedia({reducedMotion:"no-preference"});

  await page.goto("/"); await expect(page).toHaveTitle("shualucas — joshua lucas");
  await expect(page.locator(".footer-links")).toHaveAttribute("data-reveal-state","visible");
  const timing=await page.evaluate(()=>{
    const origin=Number(document.querySelector('.collection').dataset.revealStart);
    const heroEnd=Math.max(...[...document.querySelectorAll('.intro-word')].map(el=>{
      const style=getComputedStyle(el);return origin+parseFloat(style.animationDelay)*1000+parseFloat(style.animationDuration)*1000;
    }));
    const starts=['.footer-links','.listening-current'].map(selector=>{
      const animation=document.querySelector(selector).getAnimations()[0];return animation.startTime+Number(animation.effect.getTiming().delay);
    });
    const projectsEnd=Math.max(...[...document.querySelectorAll('.recent-projects [data-reveal]')].map(el=>{
      const animation=el.getAnimations()[0],timing=animation.effect.getTiming();return animation.startTime+Number(timing.delay)+Number(timing.duration);
    }));
    return {heroEnd,starts,projectsEnd};
  });
  expect(timing.starts[0]).toBeGreaterThanOrEqual(timing.heroEnd);
  expect(timing.starts[0]).toBeGreaterThanOrEqual(timing.projectsEnd);
  expect(timing.starts[1]).toBeGreaterThan(timing.starts[0]);
});

test('community letters gather while the word compresses, then settle without shifting its width',async({page})=>{
 const initial=new Date('2026-11-02T12:00:00Z');await page.clock.install({time:initial});await page.clock.pauseAt(initial);await page.emulateMedia({reducedMotion:'no-preference'});await page.goto('/');await page.clock.runFor(1001);
 const role=page.locator('.role-rotator');for(let i=0;i<6;i++)await page.clock.fastForward(2281);await expect(role).toHaveAttribute('data-role','community builder');
 const motion=await role.evaluate(el=>{
  const animations=el.getAnimations({subtree:true});animations.forEach(animation=>{animation.pause();animation.currentTime=360});
  const letter=el.querySelector('.role-char-gather'),ink=letter.querySelector('.role-char-ink');
  const moving={gather:new DOMMatrixReadOnly(getComputedStyle(ink).transform).m41,squeeze:new DOMMatrixReadOnly(getComputedStyle(letter).transform).m41,width:el.getBoundingClientRect().width};
  animations.forEach(animation=>animation.currentTime=1500);
  return{...moving,restGather:new DOMMatrixReadOnly(getComputedStyle(ink).transform).m41,restSqueeze:new DOMMatrixReadOnly(getComputedStyle(letter).transform).m41,restWidth:el.getBoundingClientRect().width};
 });expect(motion.gather).toBeLessThan(-1);expect(motion.squeeze).toBeGreaterThan(.1);expect(motion.restGather).toBe(0);expect(motion.restSqueeze).toBe(0);expect(motion.restWidth).toBeCloseTo(motion.width,1);
});


test('About replaces time and weather with a résumé-style Back control and restores metadata on return',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.goto('/');
 await expect(page.locator('.location-meta')).toContainText('58°F');
 await page.getByRole('button',{name:'about me',exact:true}).click();
 const back=page.getByRole('button',{name:'Back to my work',exact:true});await expect(back).toBeVisible();await expect(back).toHaveText('');const hit=await back.boundingBox();expect(hit.width).toBeGreaterThanOrEqual(44);expect(hit.height).toBeGreaterThanOrEqual(44);await expect(page.locator('.location-meta')).toHaveCount(0);await expect(page.locator('.collection-header time')).toHaveCount(0);await expect(back.locator('svg path')).toHaveAttribute('d','M20 12H4m6-6-6 6 6 6');await back.click();await expect(page.locator('.location-meta')).toContainText('58°F');await expect(back).toHaveCount(0);await expect(page.locator('.recent-projects')).toBeVisible();
});


test('About Back control uses the shared entrance and becomes interactive after it finishes',async({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});await page.goto('/');
 await expect(page.locator('.about-return-anchor').locator('..')).toHaveAttribute('data-reveal-ready','true');
 await page.getByRole('button',{name:'about me',exact:true}).click();const nav=page.locator('.home-back-nav');
 await expect(nav).toHaveAttribute('data-reveal-state','visible');
 const entering=await nav.evaluate(el=>{const a=el.getAnimations().find(a=>a.animationName==='content-reveal');if(!a)throw Error('Missing Back entrance');a.pause();a.currentTime=250;const opacity=Number(getComputedStyle(el).opacity),inert=el.inert;a.finish();return{opacity,inert}});
 expect(entering.opacity).toBeGreaterThan(0);expect(entering.opacity).toBeLessThan(1);expect(entering.inert).toBe(true);await expect(nav).toHaveAttribute('data-reveal-ready','true');
 await page.getByRole('button',{name:'Back to my work',exact:true}).click();await expect(nav).toHaveCount(0);
});
