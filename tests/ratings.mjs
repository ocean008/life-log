import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

export async function testRatings(browser,base,engine,date){
 const page=await browser.newPage({viewport:engine==='webkit'?{width:390,height:844}:{width:1280,height:850},serviceWorkers:'block'});
 page.setDefaultTimeout(10000);
 const btn=name=>page.getByRole('button',{name,exact:true});
 const set=async(day,rating,baseRevision)=>{
  const response=await fetch(base+'/api/ratings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({day,rating,baseRevision,opId:crypto.randomUUID()})});
  assert.ok(response.ok);
 };
 const get=async day=>(await (await fetch(base+'/api/ratings')).json()).ratings.find(r=>r.day===day);
 const wait=async(day,value)=>{
  for(let i=0;i<50;i++){
   const row=await get(day);
   if(row?.rating===value)return row.revision;
   await delay(100);
  }
  throw Error('rating did not sync');
 };
 const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Australia/Sydney'});
 await set(date,'good',(await get(date))?.revision??0);
 await page.goto(base);
 await btn('Mid').click();
 let rev=await wait(today,'mid');
 await btn('Mid').click();
 rev=await wait(today,null);
 await page.context().setOffline(true);
 await btn('Memorable').click();
 assert.equal(await btn('Memorable').getAttribute('aria-pressed'),'true');
 await set(today,'below_average',rev);
 await page.context().setOffline(false);
 await btn('Keep mine · Memorable').click();
 rev=await wait(today,'memorable');
 await page.context().setOffline(true);
 await btn('Good').click();
 await set(today,'mid',rev);
 await page.context().setOffline(false);
 await btn('Use synced · Mid').click();
 await page.locator('button[data-rating=mid][aria-pressed=true]').waitFor();
 await btn('Calendar').click();
 await page.locator('.lc-day[data-rating=mid]').waitFor();
 for(const mode of ['light','dark']){
  await page.evaluate(mode=>document.documentElement.dataset.mode=mode,mode);
  const colors=await page.locator('.lc-day[data-rating=mid]').evaluate(e=>{
   const s=getComputedStyle(e,'::before');
   return [getComputedStyle(e).color,s.backgroundColor,s.boxShadow,document.documentElement.scrollWidth<=innerWidth];
  });
  assert.notEqual(colors[0],colors[1]);assert.notEqual(colors[2],'none');assert.ok(colors[3]);
 }
 await btn('Memorable').click();
 await wait(today,'memorable');
 await page.locator('.rating-counts [data-rating=memorable] b').getByText('1').waitFor();
 await btn('Search records').click();
 await page.locator('.archive summary').click();
 const select=page.getByRole('combobox',{name:'Day rating',exact:true});
 await select.selectOption('memorable');
 await page.locator('.matches .match').filter({hasText:'Memorable'}).first().waitFor();
 await btn('Days').click();
 await page.locator('.matches .match').first().click();
 if(await page.locator('dialog.library[open]').count())await btn('Done').click();
 await btn('Back to search').click();
 await select.selectOption('good');
 await page.getByRole('searchbox').fill('lantern soup');
 await page.getByText('Exact matches · 1',{exact:true}).waitFor();
 await select.selectOption('unrated');
 await page.getByText('Exact matches · 0',{exact:true}).waitFor();
 await page.close();
}
