import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {build,preview} from 'vite';
import {chromium} from 'playwright';
const root=process.cwd();
const output=await mkdtemp(join(tmpdir(),'dow-cycle-render-build-'));
const evidence=resolve(process.env.CYCLE_RENDER_EVIDENCE ?? '/tmp/dow-cycle-render');
await mkdir(evidence,{recursive:true});
let server,browser;
const results=[];
try {
 await build({root,logLevel:'warn',build:{outDir:output,emptyOutDir:true,rollupOptions:{input:resolve(root,'scripts/fixtures/cycle-briefing.html')}}});
 server=await preview({root,logLevel:'warn',build:{outDir:output},preview:{host:'127.0.0.1',port:0}});
 const port=server.httpServer.address().port;
 browser=await chromium.launch({headless:true});
 for(const viewport of [{width:390,height:844},{width:844,height:390},{width:1440,height:900}]) {
  for(const actor of ['gm','player']) {
   const context=await browser.newContext({viewport,reducedMotion:'reduce'});
   // This fixture imports only the actual presentation consumer. Never contact Firebase.
   await context.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1' ? route.continue() : route.abort());
   const page=await context.newPage();
   await page.clock.install();
   await page.goto(`http://127.0.0.1:${port}/scripts/fixtures/cycle-briefing.html?actor=${actor}`);
   await page.getByText('FLEET LINK AUTHORIZED',{exact:true}).waitFor();
   // Reproduce the owner's transmission 06/07, including red inline traitor copy.
   await page.clock.runFor(16_800);
   await page.getByText('TRAITORS',{exact:true}).waitFor();
   await page.evaluate(()=>document.fonts.ready);
   const metrics=await page.evaluate(()=>{
    const selectors=['.turn-start-announcement__message','.turn-start-announcement__readout-label','.turn-start-announcement__readout-value','.turn-interstitial-clear button'];
    const envelope=document.querySelector('.intrusion--fleet').getBoundingClientRect();
    return {viewport:{width:innerWidth,height:innerHeight},envelope:{x:envelope.x,width:envelope.width,height:envelope.height},scrollWidth:document.documentElement.scrollWidth,
     samples:selectors.flatMap(selector=>{const el=document.querySelector(selector);if(!el)return [];const s=getComputedStyle(el),r=el.getBoundingClientRect();return [{selector,family:s.fontFamily,size:s.fontSize,weight:s.fontWeight,lineHeight:s.lineHeight,color:s.color,ancestorOpacity:[...function*(node){while(node instanceof HTMLElement){yield getComputedStyle(node).opacity;node=node.parentElement;}}(el)],text:el.textContent,width:r.width,height:r.height}];})};
   });
   const cdp=await context.newCDPSession(page);await cdp.send('DOM.enable');await cdp.send('CSS.enable');
   const dom=await cdp.send('DOM.getDocument');
   for(const sample of metrics.samples){const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:dom.root.nodeId,selector:sample.selector});sample.paintedFonts=(await cdp.send('CSS.getPlatformFontsForNode',{nodeId})).fonts;}
   const screenshot=join(evidence,`${actor}-${viewport.width}x${viewport.height}.png`);await page.screenshot({path:screenshot});
   results.push({actor,...metrics,screenshot});
   await context.close();
  }
 }
 await writeFile(join(evidence,'metrics.json'),JSON.stringify(results,null,2));
 // Negative control: released layout has 16px phone gutters and must fail this assertion.
 for(const result of results){
  assert.ok(Math.abs(result.envelope.x)<0.5 && Math.abs(result.envelope.width-result.viewport.width)<0.5,`blue envelope must reach screen edges for ${result.actor}/${result.viewport.width}: ${JSON.stringify(result.envelope)}`);
  assert.ok(result.scrollWidth<=result.viewport.width,`horizontal overflow ${result.actor}/${result.viewport.width}`);
  assert.equal(result.samples.some(x=>x.selector==='.turn-interstitial-clear button'),result.actor==='gm','clearance visibility must follow real actor role');
  for(const sample of result.samples){assert.ok(sample.width>0&&sample.height>0);assert.ok(sample.paintedFonts.length>0,'actual painted font required');assert.match(sample.family,/monospace/);assert.ok(sample.ancestorOpacity.every(value=>value==='1'),'steady-state text must be fully opaque');}
 }
 // #666: with 200% text on a narrow phone the held transmission outgrows its row beside the hold panel.
 // It must scroll under the reader's finger, and a tap on the held screen must land on the held screen,
 // never on the console the opaque hold hides.
 for(const actor of ['gm','player']) {
  const context=await browser.newContext({viewport:{width:320,height:740},reducedMotion:'reduce'});
  await context.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1' ? route.continue() : route.abort());
  const page=await context.newPage();
  await page.clock.install();
  await page.goto(`http://127.0.0.1:${port}/scripts/fixtures/cycle-briefing.html?actor=${actor}`);
  await page.getByText('FLEET LINK AUTHORIZED',{exact:true}).waitFor();
  await page.clock.runFor(25_000);
  await page.evaluate(()=>{document.documentElement.style.fontSize='200%';return document.fonts.ready;});
  const held=page.locator('.turn-interstitial-layout > .intrusion--fleet');
  const box=await held.boundingBox();
  const before=await held.evaluate(el=>({overflows:el.scrollHeight>el.clientHeight,top:el.scrollTop}));
  assert.ok(before.overflows,`${actor}: the 200% held transmission must outgrow its row for this check`);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.wheel(0,400);
  await page.waitForFunction(()=>document.querySelector('.turn-interstitial-layout > .intrusion--fleet').scrollTop>0,null,{timeout:2000}).catch(()=>{});
  const after=await held.evaluate(el=>el.scrollTop);
  const hit=await page.evaluate(([x,y])=>Boolean(document.elementFromPoint(x,y)?.closest('.turn-interstitial-layout')),[box.x+box.width/2,box.y+box.height/2]);
  // The margin beside the hold panel belongs to the hold itself, not to the transmission or the panel.
  const panel=await page.locator('.turn-interstitial-layout > :is(.turn-interstitial-clear, .turn-interstitial-notice)').boundingBox();
  const edgeHit=await page.evaluate(([x,y])=>Boolean(document.elementFromPoint(x,y)?.closest('.turn-interstitial-layout')),[2,panel.y+panel.height/2]);
  await page.screenshot({path:join(evidence,`${actor}-320x740-200-held-scroll.png`)});
  await context.close();
  assert.ok(after>before.top,`${actor}: the held transmission scrolls under the reader's finger at 200% text`);
  assert.ok(hit,`${actor}: a tap on the held transmission lands on the held screen, not the hidden console`);
  assert.ok(edgeHit,`${actor}: a tap in the margin beside the hold panel lands on the held screen, not the hidden console`);
 }
 // #666: a held device without facilitator authority must reach GM access sign-in from the hold itself,
 // because the hold covers Settings and GM join. Every control of the opened sign-in must be reachable.
 let signInChecks=0;
 for(const viewport of [{width:320,height:740},{width:390,height:844},{width:844,height:390}]) {
  for(const text of ['100%','200%']) {
   const context=await browser.newContext({viewport,reducedMotion:'reduce'});
   await context.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1' ? route.continue() : route.abort());
   const page=await context.newPage();
   await page.clock.install();
   await page.goto(`http://127.0.0.1:${port}/scripts/fixtures/cycle-briefing.html?actor=player`);
   await page.getByText('FLEET LINK AUTHORIZED',{exact:true}).waitFor();
   await page.clock.runFor(25_000);
   await page.evaluate(size=>{document.documentElement.style.fontSize=size;return document.fonts.ready;},text);
   const hold=page.getByRole('region',{name:'Cycle briefing hold',exact:true});
   const disclosure=hold.getByRole('button',{name:'Facilitator GM access',exact:true});
   await disclosure.focus();
   await page.keyboard.press('Enter');
   const label=`player-${viewport.width}x${viewport.height}-${text.replace('%','pct')}`;
   assert.equal(await disclosure.getAttribute('aria-expanded'),'true',`${label}: the keyboard opens facilitator GM access`);
   // A refused sign-in adds its reason under the form; it must stay reachable too. The fixture
   // blocks every outside host, so this placeholder never reaches a service.
   const password=hold.getByLabel('GM access password',{exact:true});
   await password.fill('fixture-refused-sign-in');
   await password.press('Enter');
   const refusal=hold.getByRole('alert');
   // The page clock is installed, so advance it while the refused sign-in settles.
   for(let tick=0;tick<120&&await refusal.count()===0;tick+=1) await page.clock.runFor(1_000);
   await refusal.waitFor({timeout:5_000});
   for(const control of [disclosure,password,hold.getByRole('button',{name:'Authorize GM access',exact:true}),refusal]) {
    await control.scrollIntoViewIfNeeded();
    const reach=await control.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
     return {name:el.getAttribute('aria-label')??el.textContent,topmost:hit===el||el.contains(hit),inViewport:r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth};});
    assert.ok(reach.topmost&&reach.inViewport,`${label}: held GM access sign-in control must be reachable: ${JSON.stringify(reach)}`);
   }
   await page.screenshot({path:join(evidence,`${label}-held-gm-access.png`)});
   await context.close();
   signInChecks+=1;
  }
 }
 console.log(`PASS 6 production-built consumer renders, 2 held 200% scroll checks and ${signInChecks} held GM access sign-in reach checks; actual painted font evidence: ${evidence}`);
}finally{await browser?.close();await server?.httpServer.close();await rm(output,{recursive:true,force:true});}
