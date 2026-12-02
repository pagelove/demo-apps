// Loopback-only consumer acceptance. Production records and services are never written.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';

const app=process.argv[2],shared=['portfolio','blog','business','links'].includes(app);
assert(['portfolio','blog','business','links','photos','ats','community'].includes(app),'Pass the documented consumer ID');
const repo=process.cwd(),root=path.resolve(repo,app==='community'?'.':'site');
const design=path.resolve(process.env.DESIGN_SYSTEM_ROOT||'../design-system');
const pin='63aa695a52e38243fe07cb26b48d0ee6e7f95b5a';
assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:design,encoding:'utf8'}).trim(),pin,'Use the pinned design-system acceptance revision');
const load=p=>import(pathToFileURL(path.join(design,p)));
const {chromium,firefox,webkit}=await load('node_modules/playwright/index.mjs');
const {expect}=await load('node_modules/@playwright/test/index.mjs');
const {scanAccessibility}=await load('tests/helpers/accessibility.mjs');
const {settledButtonPaint}=await load('tests/helpers/button-paint.mjs');
const out=path.resolve(process.env.CONSUMER_EVIDENCE||'test-results/consumer');fs.mkdirSync(out,{recursive:true});
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const result={app,startedUtc:new Date().toISOString(),designSystem:pin,head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),checks:[],scans:[],paint:[],captures:[],sources:{},failures:[],blockedExternal:[],writes:[]};
const save=()=>fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2)+'\n');
const read=file=>{const b=fs.readFileSync(file);result.sources[path.relative(repo,file).replaceAll('\\','/')]=hash(b);return b;};
const types={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.woff':'font/woff','.woff2':'font/woff2','.ico':'image/x-icon'};
let origin;
const server=http.createServer((req,res)=>{try{
  const route=decodeURIComponent(new URL(req.url,origin).pathname),file=path.resolve(root,'.'+(route.endsWith('/')?route+'index.html':route));
  if(req.headers.host!==new URL(origin).host||!(file===root||file.startsWith(root+path.sep))){res.writeHead(403).end();return;}
  if(!['GET','HEAD'].includes(req.method)){result.writes.push({method:req.method,route});res.writeHead(503).end('Deliberate local save rejection; no source write');return;}
  let bytes=read(file);
  if(app==='ats'&&route==='/roles.html'){
    const source=read(path.join(root,'admin/index.html')).toString(),table=source.match(/<tbody\b[^>]*\bid="roles-body"[^>]*>[\s\S]*?<\/tbody>/i)?.[0];
    assert(table,'Expected exact local role composition source');bytes=Buffer.from('<table>'+table+'</table>');
  }
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','ETag':'"'+hash(bytes)+'"','Cache-Control':'no-store'});res.end(req.method==='HEAD'?undefined:bytes);
}catch(e){res.writeHead(e.code==='ENOENT'?404:500).end('Local fixture cannot serve this path');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
const url=origin+(app==='community'?'/demo-05-professional/index.html':'/index.html');
async function open(browser){const context=await browser.newContext({viewport:{width:375,height:900},serviceWorkers:'block'}),page=await context.newPage();page.setDefaultTimeout(15000);await page.route('**/*',r=>{if(new URL(r.request().url()).origin===origin)return r.continue();result.blockedExternal.push(r.request().url());return r.abort();});return{context,page};}
async function ready(page){await page.goto(url,{waitUntil:'networkidle'});await page.evaluate(()=>document.fonts.ready);if(shared)await expect(page.locator('#manage')).toBeEnabled();if(app==='photos')await expect(page.locator('.photo-open').first()).toBeVisible();if(app==='ats')await expect(page.locator('#rolesList .role-card')).toHaveCount(2);if(app==='community')await page.waitForFunction(()=>!document.documentElement.classList.contains('motion')&&[...document.querySelectorAll('.member-card')].every(e=>getComputedStyle(e).opacity==='1'));}
async function exported(page){if(await page.locator('#manage').getAttribute('aria-pressed')!=='true')await page.locator('#manage').click();const details=page.locator('details').filter({has:page.locator('#export')});if(!await details.evaluate(e=>e.open))await details.locator('summary').click();const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]),stream=await download.createReadStream(),chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks).toString();}
async function identity(page){return page.evaluate(text=>{const r=new DOMParser().parseFromString(text,'text/html').querySelector('#records');return{ids:[...r.children].map(e=>e.id),settings:r.querySelector('#r-settings').outerHTML};},await exported(page));}
try{for(const [engine,type]of Object.entries({chromium,firefox,webkit})){
  if(process.env.CONSUMER_ENGINES&&!process.env.CONSUMER_ENGINES.split(',').includes(engine))continue;
  const browser=await type.launch(),{context,page}=await open(browser),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const check=async(name,fn)=>{try{await fn();result.checks.push({engine,name,status:'pass'});}catch(e){result.failures.push({engine,name,error:e.stack});}save();};
  const scan=async name=>{const receipt={engine,name};try{await scanAccessibility(page,{name,info:{attach:async(n,{body})=>{const file=engine+'-'+n+'.json';fs.writeFileSync(path.join(out,file),body);receipt[n]=file;}}});receipt.status='pass';}catch(e){receipt.status='fail';throw e;}finally{result.scans.push(receipt);}};
  const capture=async(name,selector)=>{if(engine!=='chromium')return;if(selector)await page.locator(selector).first().scrollIntoViewIfNeeded();const file=name+'.png';await page.screenshot({path:path.join(out,file)});result.captures.push({file,...await page.evaluate(()=>({width:innerWidth,height:innerHeight,scrollY})),inspected:false});};
  try{await ready(page);
    await check('populated accessibility',()=>scan('populated'));
    await check('six responsive widths',async()=>{for(const width of [320,375,768,1024,1280,1768]){await page.setViewportSize({width,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),String(width));result.checks.push({engine,name:'populated layout',width,height:900,status:'pass'});}await page.setViewportSize({width:375,height:900});await capture('populated');});
    await check('native link paint in four states',async()=>{const links=page.locator('a.pl-button[href]');if(shared||app==='photos')assert(await links.count()>0);for(const link of await links.all())for(const state of ['normal','hover','pressed','focus']){
      await page.mouse.move(0,0);await link.evaluate(e=>e.blur());if(state==='hover'||state==='pressed')await link.hover();if(state==='pressed')await page.mouse.down();if(state==='focus'){await page.keyboard.press('Tab');await link.focus();}
      try{const paint=await settledButtonPaint(link);result.paint.push({engine,state,...paint});assert.equal(paint.status,'pass');assert(paint.ratio>=4.5);if(state==='hover')assert(paint.hover);if(state==='pressed')assert(paint.pressed);if(state==='focus'){assert(paint.focusVisible);assert(paint.focusRatio>=3);assert(paint.outlineWidth>=2);}}finally{if(state==='pressed'){await page.mouse.move(0,0);await page.mouse.up();}}
    }});
    if(shared){
      await check('rejected save retains visible draft',async()=>{await page.locator('#manage').click();await page.getByRole('button',{name:'Edit',exact:true}).first().click();await page.locator('#edit-form input[type=text],#edit-form textarea').first().fill('Local acceptance draft');await page.locator('#edit-form button[type=submit]').click();await page.locator('#save').click();await expect(page.locator('#status')).toHaveAttribute('data-error','true');await expect(page.locator('#collection')).toContainText('Local acceptance draft');await scan('rejected-save');});
      for(const position of ['first','middle','last'])await check('settings '+position+': inverse reorder, exact undo and one-confirmation reload',async()=>{
        const fresh=await open(browser),p=fresh.page,dialogs=[];try{
          p.on('dialog',async d=>{dialogs.push(d.type());await d.accept();});await ready(p);
          const fixture=await p.evaluate(({html,position})=>{const d=new DOMParser().parseFromString(html,'text/html'),r=d.querySelector('#records'),settings=r.querySelector('#r-settings');if(!settings)throw Error('Seed needs settings');settings.remove();const rows=[...r.children];r.insertBefore(settings,position==='first'?rows[0]:position==='middle'?rows[1]:null);return '<!doctype html>'+d.documentElement.outerHTML;},{html:read(path.join(root,'records/content.html')).toString(),position});
          await p.route('**/records/content.html',r=>r.request().method()==='GET'?r.fulfill({status:200,contentType:'text/html',headers:{ETag:'"acceptance-fixture"'},body:fixture}):r.fulfill({status:503,body:'No source writes'}));
          await p.reload({waitUntil:'networkidle'});await expect(p.locator('#manage')).toBeEnabled();await p.locator('#manage').click();await p.getByRole('combobox',{name:'Sort by'}).selectOption('source');
          const before=await identity(p),first=before.ids.find(id=>id!=='r-settings'),card=p.locator('[data-record-id="'+first+'"]');
          await card.getByRole('button',{name:'Move down',exact:true}).click();const moved=await identity(p);assert.equal(moved.ids.indexOf('r-settings'),before.ids.indexOf('r-settings'));assert.equal(moved.settings,before.settings);
          await card.getByRole('button',{name:'Move up',exact:true}).click();assert.deepEqual(await identity(p),before);
          await p.locator('#collection [data-record-id]').last().getByRole('button',{name:'Remove',exact:true}).click();await p.getByRole('button',{name:'Undo removal',exact:true}).click();assert.deepEqual(await identity(p),before);
          await card.getByRole('button',{name:'Move down',exact:true}).click();dialogs.length=0;await Promise.all([p.waitForEvent('load'),p.locator('#reload').click()]);await p.waitForLoadState('networkidle');await expect(p.locator('#manage')).toBeEnabled();assert.deepEqual(dialogs,['confirm']);assert.deepEqual(await identity(p),before);await expect(p.locator('#recovery')).toBeHidden();
        }finally{await fresh.context.close();}
      });
    }
    if(app==='photos'){
      const names=async()=>{for(const button of await page.locator('.album-open,.photo-open,#dropzone').all()){const visible=(await button.innerText()).trim().replace(/\s+/g,' ');const escaped=visible.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');await expect(button).toHaveAccessibleName(new RegExp(escaped.replaceAll(' ','\\s+')));}};
      await check('visible names and upload keyboard activation',async()=>{await names();for(const key of ['Enter','Space']){const drop=page.locator('#dropzone');await drop.focus();await expect(drop).toBeFocused();const [chooser]=await Promise.all([page.waitForEvent('filechooser'),drop.press(key)]);await chooser.setFiles([]);}});
      await check('edited titles retain visible names',async()=>{await page.locator('#create-album').click();await page.locator('#album-title').fill('Winter journeys and neighborhood memories');await page.locator('#album-form button[type=submit]').click();await expect(page.locator('#album-editor')).toBeHidden();await names();await page.locator('#all-albums').click();await page.locator('.photo-open').first().click();await page.locator('#viewer-edit').click();await page.locator('#photo-title').fill('A quiet walk through the winter market');await page.locator('#photo-caption').fill('Warm lights and familiar streets after sunset.');await page.locator('#photo-form button[type=submit]').click();await expect(page.locator('#photo-editor')).toBeHidden();if(await page.locator('#photo-viewer').isVisible())await page.locator('#viewer-close').click();await names();await scan('renamed-cards');await capture('renamed-cards','#photo-grid');});
      await check('bulk actions remain accessible',async()=>{await page.locator('#select-photos').click();await page.locator('#select-visible').click();await expect(page.locator('#move-selected')).toBeEnabled();await scan('bulk-selection');await page.locator('#cancel-selection').click();});
    }
    if(app==='ats')await check('native lists and stable scrolled contrast',async()=>{assert.equal(await page.locator('.how-we-hire ol').evaluate(e=>getComputedStyle(e).listStyleType),'decimal');assert.equal(await page.locator('.how-we-hire ol li').first().evaluate(e=>getComputedStyle(e,'::before').content),'none');await page.locator('footer').scrollIntoViewIfNeeded();assert.equal(await page.locator('.tpl-banner').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(250, 248, 244)');await scan('scrolled');await capture('scrolled-footer');});
    if(app==='community')await check('named grouping and directory contrast',async()=>{await expect(page.getByRole('group',{name:'Guild status'})).toHaveCount(1);await expect(page.locator('.member-avatar[aria-hidden=true]')).toHaveCount(6);await page.locator('#pl-members').scrollIntoViewIfNeeded();await scan('directory');await capture('directory');});
    await check('reduced-motion accessibility',async()=>{await page.emulateMedia({reducedMotion:'reduce'});await scan('reduced-motion');});
    await check('no uncaught application errors',async()=>assert.deepEqual(errors,[]));
  }catch(e){result.failures.push({engine,name:'load/setup',error:e.stack});}finally{await context.close();await browser.close();save();console.log(engine+': '+result.failures.filter(f=>f.engine===engine).length+' failures');}
}}finally{await new Promise(resolve=>server.close(resolve));result.finishedUtc=new Date().toISOString();for(const [file,expected]of Object.entries(result.sources))assert.equal(hash(fs.readFileSync(path.join(repo,file))),expected,'Source changed during acceptance: '+file);save();}
console.log(JSON.stringify({app,checks:result.checks.length,scans:result.scans.length,paint:result.paint.length,failures:result.failures.length}));process.exitCode=result.failures.length?1:0;
