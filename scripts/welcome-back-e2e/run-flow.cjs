const path=require('path'),fs=require('fs');
const {chromium}=require(path.resolve('node_modules/playwright-core'));
const SP=process.argv[2];const acc=JSON.parse(fs.readFileSync(SP+'/accounts.json','utf8'));
const BASE='http://localhost:3100';
const who=process.argv[3];
const cfg={tutor:{vp:{width:1280,height:800}},student:{vp:{width:390,height:844}},parent:{vp:{width:390,height:844}},control:{vp:{width:390,height:844}}}[who];
if(process.env.WB_VP){const [w,h]=process.env.WB_VP.split('x').map(Number);cfg.vp={width:w,height:h};}
const log=(...a)=>console.log(`[${who}]`,...a);
(async()=>{
 const b=await chromium.launch({executablePath:'C:/Users/jvpg5/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe'});
 const ctx=await b.newContext({viewport:cfg.vp});const p=await ctx.newPage();
 p.setDefaultTimeout(60000);
 const errors=[];p.on('pageerror',e=>errors.push('pageerror: '+e.message));p.on('console',m=>{if(m.type()==='error')errors.push('console: '+m.text().slice(0,160));});
 p.on('response',r=>{if(r.status()>=500)errors.push('HTTP '+r.status()+' '+r.url().replace(BASE,''));});
 let n=0;const shot=async(l)=>{n++;await p.screenshot({path:`${SP}/shots/${who}-${String(n).padStart(2,'0')}-${l}.png`});};
 await p.goto(BASE+'/login'+(process.env.WB_REDIRECT?'?redirect='+encodeURIComponent(process.env.WB_REDIRECT):''),{waitUntil:'domcontentloaded'});
 await p.waitForSelector('#login-email',{timeout:90000});
 await p.fill('#login-email',acc[who].email);await p.fill('#login-password',acc[who].password);
 await p.click('button[type=submit]');
 if(who==='control'){
   await p.waitForURL(u=>!u.pathname.startsWith('/login'),{timeout:120000});
   await p.waitForTimeout(3000);log('landed on',new URL(p.url()).pathname);await shot('after-login');
   log(p.url().includes('welcome-back')?'FAIL: control was sent to the flow':'PASS: control skips the flow');
 } else {
 await p.waitForURL(/welcome-back/,{timeout:120000});log('PASS: login redirected to',new URL(p.url()).pathname+new URL(p.url()).search);
 await shot('intro-start');
 // Phase 1: tap to skip to the last beat, check button
 await p.waitForTimeout(600);await p.mouse.click(cfg.vp.width/2,cfg.vp.height/2);
 await p.getByRole('button',{name:'Show me'}).waitFor({timeout:8000});log('PASS: tap-to-skip reached "Show me"');await shot('intro-invite');
 await p.getByRole('button',{name:'Show me'}).click();
 const seen=[];
 for(let i=0;i<14;i++){
   if(!/welcome-back/.test(p.url())) break;
   await p.waitForTimeout(700);
   const t=(await p.locator('h1,h2').first().innerText().catch(()=>'')).trim();
   if(!t) {await p.waitForTimeout(1500);continue;}
   if(seen[seen.length-1]===t){ if(seen.filter(x=>x===t).length>3){log('STUCK on',t);await shot('stuck');break;} }
   seen.push(t);log('screen:',t);await shot('step-'+i);
   const next=p.getByRole('button',{name:/^(Next|Continue|Start|Verify now|Done)$/});
   {const m=await p.evaluate(()=>{const nb=Array.from(document.querySelectorAll('button')).find(b=>/^(Next|Continue|Start|Verify now|Done)$/.test(b.innerText.trim()));const inp=document.querySelector('main input, main select');return {docH:document.documentElement.scrollHeight,vh:innerHeight,nextTop:nb?Math.round(nb.getBoundingClientRect().top):null,fieldTop:inp?Math.round(inp.getBoundingClientRect().top):null};});log('  layout:',JSON.stringify(m));}
   if(/full name/i.test(t)){
     const bad=p.locator('#wb-first');await bad.fill('');await p.locator('#wb-last').fill('');
     log(await next.isDisabled()?'PASS: Next disabled with an empty name':'FAIL: Next enabled with empty name');
     await p.fill('#wb-first','Asha');await p.fill('#wb-last','Test'+who);await next.click();
   } else if(/phone/i.test(t)){
     await p.fill('#wb-phone','abc');await p.locator('#wb-phone').blur();await p.waitForTimeout(300);
     log(await next.isDisabled()?'PASS: Next disabled for a bad phone':'FAIL: bad phone accepted');await shot('phone-invalid');
     await p.fill('#wb-phone','+1 868 555 0142');await next.click();
   } else if(/class a name|name your class|give your class/i.test(t)){
     const suggested=await p.locator('#wb-class').inputValue();log('class box prefilled with:',suggested);
     await p.fill('#wb-class','CCC');await p.locator('#wb-class').blur();await p.waitForTimeout(300);
     log(await next.isDisabled()?'PASS: CCC is refused':'FAIL: CCC accepted');
     await p.fill('#wb-class',suggested||'Maths Foundations with Asha');await shot('class-step');await next.click();
   } else if(/where do you teach|which school/i.test(t)){
     await p.getByText('Skip for now').click();
   } else if(/payout/i.test(t)){
     log('payout title:',t);await shot('payout-step');await p.fill('#wb-a1','12 Test Street');await p.fill('#wb-city','Port of Spain');log('region options:',JSON.stringify((await p.locator('#wb-region option').allInnerTexts()).slice(0,3)));await p.selectOption('#wb-region',{index:1});await next.click();
   } else if(/what year/i.test(t)){
     await p.getByRole('button',{name:'Form 4'}).click();await next.click();
   } else if(/where do you live/i.test(t)){
     await p.selectOption('select',{value:'TT'});await next.click();
   } else if(/verif/i.test(t)){
     await p.getByText('Skip for now').click();
   } else { log('UNKNOWN screen',t);await shot('unknown');break; }
   await p.waitForFunction(prev=>{const h=document.querySelector('h1,h2');return !h||h.innerText.trim()!==prev;},t,{timeout:15000}).catch(()=>log('NOTE: heading did not change after',t));
 }
 log('steps seen:',JSON.stringify(seen));
 await p.waitForURL(u=>!u.pathname.startsWith('/welcome-back'),{timeout:60000}).catch(()=>log('FAIL: still on welcome-back'));
 log('left flow, now at',new URL(p.url()).pathname);
 if(/\/find/.test(p.url())){log('NOTE: sent to the one-time Finder (by design); going on to Home');await p.goto(BASE+(who==='parent'?'/parent/dashboard':'/student/dashboard'),{waitUntil:'domcontentloaded'});}
 // Phase 3 tour
 const dlg=p.getByRole('dialog',{name:/Tour/});
 try{await dlg.waitFor({timeout:20000});}catch{log('FAIL: no tour dialog after the flow');await shot('no-tour');}
 let k=0;let prevTitle='';
 while(k<10){
   if(!(await dlg.isVisible().catch(()=>false))) break;
   const title=await dlg.locator('h2').innerText();const prog=await dlg.locator('p').first().innerText();
   if(title===prevTitle){await p.waitForTimeout(500);continue;}
   prevTitle=title;
   log('tour',prog,'-',title,'@',new URL(p.url()).pathname);await p.waitForTimeout(600);await shot('tour-'+k);
   if(cfg.vp.width<768){const nv=await p.evaluate(()=>{const n=Array.from(document.querySelectorAll('nav[aria-label="Main"]')).find(x=>x.getBoundingClientRect().width>0);if(!n)return null;const r=n.getBoundingClientRect();return {top:Math.round(r.top),bottom:Math.round(r.bottom),vh:innerHeight,scrollY:Math.round(scrollY),locked:document.body.style.overflow};});log('  nav bar:',JSON.stringify(nv),nv&&nv.bottom<=nv.vh+1&&nv.top<nv.vh-20?'VISIBLE':'NOT VISIBLE');}
   const btn=dlg.getByRole('button',{name:/^(Next|Done)$/});const label=await btn.innerText();const t0=Date.now();await btn.click();k++;global.__t0=t0;
   if(label==='Done') break;
   // the overlay hides while it moves to the next page and finds its target
   await p.waitForFunction(t=>{const d=document.querySelector('[role=dialog] h2');return d&&d.innerText.trim()!==t;},title,{timeout:25000}).catch(()=>log('NOTE: tour ended or skipped the rest after stop',k));
   log('  gap before next card:',Date.now()-global.__t0,'ms');
 }
 log('tour stops shown:',k);
 if(who==='tutor'){await p.waitForTimeout(2500);const prompt=await p.getByText('Add end dates to your classes').first().waitFor({timeout:30000}).then(()=>true).catch(()=>false);const onHome=/\/tutor\/dashboard/.test(p.url());log(onHome?'PASS: tour ended on the dashboard':'FAIL: tour ended at '+new URL(p.url()).pathname);log(prompt?'PASS: end-date prompt shows on the dashboard':'NOTE: no end-date prompt on the dashboard (no class missing an end date?)');await shot('dashboard-prompt');}
 await p.waitForTimeout(800);log('tour dialog gone:',!(await dlg.isVisible().catch(()=>false))?'PASS':'FAIL');await shot('after-tour');
 // Reload: the flow must not come back
 await p.goto(BASE+new URL(p.url()).pathname,{waitUntil:'domcontentloaded'});await p.waitForTimeout(5000);
 log(/welcome-back/.test(p.url())?'FAIL: flow returned after completion':'PASS: flow does not return after completion');
 }
 log('page errors:',errors.length?JSON.stringify(errors.slice(0,6)):'none');
 await b.close();
})().catch(e=>{console.log(`[${who}] ERR`,e.message.split('\n')[0]);process.exit(1);});
