import {filmPhotos} from '../src/content/film-photos.js';
import {test,expect} from './support/portfolio.js';
test.use({webgl:false});

test('camera click flashes once and opens the floating mobile gallery',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'no-preference'});
 await page.addInitScript(()=>{new MutationObserver(()=>{if(document.querySelector('.camera-page-flash'))sessionStorage.setItem('camera-flash-tested','yes')}).observe(document,{childList:true,subtree:true})});
 await page.goto('/');await expect(page.locator('.collection')).toHaveAttribute('data-presented','true',{timeout:15000});
 await page.getByRole('button',{name:/Explore film photographs/}).click();
 await page.getByRole('region',{name:'Say cheese! preview'}).getByRole('link',{name:'Open project'}).click();
 await expect(page).toHaveURL(/\/photos\/$/);expect(await page.evaluate(()=>sessionStorage.getItem('camera-flash-tested'))).toBe('yes');
 await expect(page.getByRole('region',{name:'Film photograph collection'})).toHaveAttribute('data-status','fallback');
 await expect(page.locator('.floating-photo-hit')).toHaveCount(filmPhotos.length);
 await expect(page.locator('html')).toHaveAttribute('data-page-ready','true');
 await expect.poll(()=>page.evaluate(()=>Number(getComputedStyle(document.documentElement,'::after').opacity))).toBe(0);
 await expect(page.locator('.film-envelope-stage,.photo-entry-camera,.parcel-sticker-tray')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});


test('the incoming flash clears even while the gallery module is delayed',async({page})=>{
 await page.emulateMedia({reducedMotion:'no-preference'});await page.addInitScript(()=>sessionStorage.setItem('camera-entry',JSON.stringify({at:Date.now()})));
 let release;const held=new Promise(resolve=>release=resolve);await page.route('**/src/photos/FloatingPhotos.ts',async route=>{await held;await route.continue()});
 await page.goto('/photos/');await expect(page.locator('html')).toHaveAttribute('data-camera-entry','true');
 expect(await page.evaluate(()=>getComputedStyle(document.documentElement,'::after').animationDuration)).toBe('3s');
 await expect.poll(()=>page.evaluate(()=>Number(getComputedStyle(document.documentElement,'::after').opacity)),{timeout:2500}).toBeLessThan(.35);
 await expect.poll(()=>page.evaluate(()=>Number(getComputedStyle(document.documentElement,'::after').opacity))).toBe(0);
 await expect(page.locator('#root')).toHaveCSS('visibility','hidden');await expect(page.locator('.after-hours-back')).not.toBeVisible();
 release();await expect(page.locator('.floating-photo-gallery')).toHaveAttribute('data-status','fallback');await expect(page.locator('#root')).toHaveCSS('visibility','visible');
});

test('desktop camera preview stays hidden behind the opaque flash until navigation completes',async({page})=>{
 await page.setViewportSize({width:1440,height:1000});await page.emulateMedia({reducedMotion:'no-preference'});
 await page.goto('/');await expect(page.locator('.collection')).toHaveAttribute('data-presented','true',{timeout:15000});
 const camera=page.locator('#film-camera-link');await camera.hover();
 const preview=page.locator('.recent-project-preview[data-visible="true"]');await expect(preview).toBeVisible();
 let release;const held=new Promise(resolve=>release=resolve);await page.route('**/photos/',async route=>{await held;await route.continue()});
 const cdp=await page.context().newCDPSession(page);
 const read=async expression=>(await cdp.send('Runtime.evaluate',{expression,returnByValue:true})).result.value;
 await camera.evaluate(el=>el.click());
 await expect(camera).toHaveAttribute('data-arming','true');await expect(page.locator('.camera-page-flash')).toHaveCount(0);
 try{
  // CDP can sample the old document while a provisional navigation is held.
  await expect.poll(()=>read("Boolean(document.querySelector('.camera-page-flash'))")).toBe(true);
  expect(await read("getComputedStyle(document.querySelector('.camera-page-flash')).backgroundColor")).toBe('rgb(11, 12, 11)');
  // Chromium freezes the old animation timeline during a pending navigation.
  // Finish its decay explicitly to inspect the fully faded source document.
  await read("document.getAnimations().filter(a=>a.animationName==='camera-flash-decay').forEach(a=>a.finish())");
  await expect.poll(()=>read("Number(getComputedStyle(document.querySelector('.camera-page-flash'),'::before').opacity)")).toBe(0);
  expect(await read("[...document.querySelectorAll('#root *')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible').length")).toBe(0);
  expect(await read("getComputedStyle(document.querySelector('.camera-page-flash')).opacity")).toBe('1');
 }finally{release()}
 await expect(page).toHaveURL(/\/photos\/$/);
});
