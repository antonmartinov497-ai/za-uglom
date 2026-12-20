// Real browser against a new, disposable game. Never use an existing save here.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import path from 'node:path'
import {chromium,webkit} from 'playwright'
import {server} from '../server.mjs'

const channel = process.env.BROWSER || 'chromium'
const browser = await (channel==='webkit'?webkit:chromium).launch({
  ...(channel==='chrome'||channel==='msedge'?{channel}:{}),
  ...(process.env.BROWSER_PATH?{executablePath:process.env.BROWSER_PATH}:{})
})
const app = await server(process.argv[2]).catch(async e=>{await browser.close();throw e})
const shots=process.env.SHOTS
const errors=[]
const page=await browser.newPage({locale:'ru-RU',reducedMotion:'reduce'})
page.setDefaultTimeout(10000)
page.on('pageerror',e=>errors.push(e.message))
const visible=selector=>page.locator(selector).first().waitFor({state:'visible'})
const click=selector=>page.locator(selector).first().click()
const close=()=>click('dialog .close')
const load=async()=>{
  await page.goto(app.url+'/',{waitUntil:'networkidle'})
  await visible('.clock')
  await page.evaluate(()=>document.fonts.ready)
}
const choose=async(id,value)=>{
  await page.fill(id,String(value))
  await page.press(id,'Enter')
}
const picked=seq=>visible('#time-receipt:enabled[data-seq="'+seq+'"]')
const ready=()=>visible('dialog[open] #time-receipt:enabled')
const state=()=>app.json()
const play=({timeline,timelineCount,revision,moment,...s})=>s
async function action(action,store=1){
  const {revision}=await state()
  const response=await app.post('/api/command',{revision,store,action},'screen-setup-'+revision)
  assert(response.ok,JSON.stringify(await response.json()))
  return state()
}
async function run(days,store=1){
  const skus=(await state()).shops[store-1].stock.map(r=>r.sku)
  return action({type:'simulate',days,policy:{skus,rule:{enabled:true,floor:3,target:12}}},store)
}
async function view(width,height=870,shot){
  await page.setViewportSize({width,height})
  await page.waitForFunction(w=>window.innerWidth===w,width)
  const errors=await page.evaluate(async ()=>{
    await document.fonts.ready
    await Promise.all([...document.images].map(img=>img.decode()))
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    const issues=[]
    const nodes='html,button:not(.product),dialog[open],.time-nav,.time-place,.time-diff,.past,.time-top,.prior-stock,.time-fields,.time-steps,.party,.time-next,.past-metrics'
    for(const el of document.querySelectorAll(nodes)){
      if(el.clientWidth && el.scrollWidth-el.clientWidth>2) issues.push([el.className,el.innerText.slice(0,45),el.clientWidth,el.scrollWidth])
    }
    for (const pair of [['.clock','.speed'],['.location:not(.live-party)','.live-party']]){
      const [a,b]=pair.map(k=>document.querySelector(k)?.getBoundingClientRect())
      if(a&&b&&a.right>=b.left)issues.push(pair)
    }
    return issues
  })
  assert.deepEqual(errors,[],'width '+width+' '+JSON.stringify(errors))
  if(shots && shot){
    await mkdir(shots,{recursive:true})
    await page.screenshot({path:path.join(shots,shot+'.png'),animations:'disabled'})
  }
}
async function widths(){
  for(const w of [320,360,390,411,445,480,581,620,640,768,1024,1440])await view(w)
}
async function apply(id){
  await click('#apply-time')
  await visible('.live-party')
  await page.waitForFunction(()=>!document.body.classList.contains('busy')&&!document.querySelector('dialog').open)
  assert.equal((await state()).timeline,id)
  assert((await page.locator('.live-party').innerText()).includes('№'+id))
}

try {
  const opening=await state()
  await load()
  await click('.clock')
  await picked(1)
  for(const name of ['#time-prev','#time-next','#time-continue'])assert(await page.isDisabled(name))
  await close()
  await action({type:'rule',policy:{skus:['milk'],rule:{enabled:true,floor:11,target:16}}})
  const kept=await action({type:'sell',basket:'1-1-0'})
  assert.equal(kept.shops[0].seq,4)
  await run(7)
  await action({type:'withdraw',amount:550})
  await action({type:'expand'})
  await run(101)
  await action({type:'expand'})
  const original=await run(102,2)
  await load()
  await widths()
  await click('.clock')
  await ready()
  assert.match(await page.innerText('#time-comment'),/другой точке/)
  await page.selectOption('#time-store','2')
  await picked(original.shops[1].seq)
  assert(await page.isDisabled('#time-continue'))
  await widths()
  const day=await app.json('/api/time?store=2&day=91')
  await choose('#time-day',91)
  await picked(day.seq)
  assert.match(await page.innerText('.past-scene'),/День 91/)
  await click('#time-next')
  await picked(day.last+1)
  await click('#time-prev')
  await picked(day.seq)
  await view(390,844,'10-time-mobile')
  await click('#time-detail summary')
  await visible('.time-next')
  assert.equal(await page.locator('.prior-stock>div').count(),day.shops[1].stock.length+1)
  assert.equal(await page.locator('.time-place').count(),2)
  await widths()
  await click('#time-detail summary')
  await click('#time-continue')
  await widths()
  await click('#cancel-time')
  await picked(day.seq)
  await click('#time-opening')
  await picked(1)
  assert.equal(await page.inputValue('#time-store'),'1')
  assert.match(await page.innerText('.past-scene'),/Ларёк/)
  assert.deepEqual(await state(),original)
  await page.selectOption('#time-store','2')
  await picked(original.shops[1].seq)
  await page.fill('#time-seq','0')
  assert(await page.isDisabled('#time-continue'))
  assert.match(await page.innerText('#time-comment'),/целое/)
  await page.selectOption('#time-store','1')
  await ready()

  // Force an earlier preview to arrive *after* a newer one. Only the most
  // recently selected receipt can enable the confirmation button.
  let release,started,finished
  const pause=new Promise(resolve=>{release=resolve})
  const waiting=new Promise(resolve=>{started=resolve})
  const completed=new Promise(resolve=>{finished=resolve})
  const slow='**/api/time?*seq=1'
  await page.route(slow,async route=>{
    const response=await route.fetch()
    started()
    await pause
    await route.fulfill({response})
    finished()
  })
  await choose('#time-seq',1)
  await waiting
  assert(await page.isDisabled('#time-continue'))
  await choose('#time-seq',3)
  await picked(3)
  release()
  await completed
  await page.unroute(slow)
  await page.waitForLoadState('networkidle')
  await picked(3)
  assert.match(await page.innerText('#time-comment'),/№3–4/)
  await click('#time-prev')
  await picked(2)
  await click('#time-next')
  await picked(3)
  await click('#time-receipt')
  await visible('.receipt-print')
  await click('dialog [data-do=rewind]')
  await picked(3)
  assert.deepEqual(await state(),original)
  await click('#time-continue')
  await widths()
  await view(1366,920,'11-return')
  await click('#cancel-time')
  await picked(3)
  await click('#time-continue')
  // Simulate a reply interrupted after the transaction was committed.
  const keys=[]
  await page.route('**/api/time',async route=>{
    keys.push(route.request().headers()['idempotency-key'])
    if(keys.length===1){
      const response=await route.fetch()
      assert.equal(response.status(),200)
      await route.fulfill({status:200,contentType:'application/json',body:'{"revision":'})
    } else await route.continue()
  })
  await apply(2)
  await page.unroute('**/api/time')
  assert.equal(keys.length,2)
  assert(keys[0]&&keys[0]===keys[1])
  assert.equal((await state()).timelineCount,2)
  assert.deepEqual(play(await state()),play(kept))
  await widths()
  assert.equal(await page.locator('.product').count(),opening.shops[0].stock.length)
  await load()
  const submitted=page.waitForResponse(r=>r.url().endsWith('/api/command'))
  await click('[data-do=sell]')
  assert((await submitted).ok())
  const other=await state()
  assert.equal(other.shops[0].checks,kept.shops[0].checks+1)
  await click('.live-party')
  await visible('[data-open-party="1"]')
  await widths()
  await view(1366,930,'12-timelines')
  await click('[data-open-party="1"]')
  await apply(1)
  assert.deepEqual(play(await state()),play(original))
  await widths()
  await click('.clock')
  await ready()
  await click('#time-parties')
  await click('[data-open-party="2"]')
  await view(320,680)
  await apply(2)
  assert.deepEqual(play(await state()),play(other))

  // A second tab advances the game while this one has a confirmation open.
  await click('.clock')
  await ready()
  await click('#time-start')
  await picked(1)
  await click('#time-continue')
  const later=await action({type:'price',sku:'milk',price:99})
  const result=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/time'))
  await click('#apply-time')
  assert.equal((await result).status(),409)
  await visible('.toast.error')
  assert.deepEqual(await state(),later)
  assert.equal((await state()).timelineCount,2)
  await click('.clock')
  await ready()
  await action({type:'price',sku:'milk',price:100})
  await click('#time-start')
  await visible('#refresh-time')
  await click('#refresh-time')
  await visible('.clock')
  await click('.clock')
  await ready()
  assert.equal(await page.inputValue('#time-seq'),String((await state()).shops[0].seq))
  await close()
  await view(1280)
  // The sale was valid but a second client changed timelines before the
  // refresh. Do not link the notification to a receipt on the wrong branch.
  await page.route('**/api/command',async route=>{
    const response=await route.fetch()
    assert(response.ok())
    const {revision}=await state()
    const switchBack=await app.post('/api/time',{revision,timeline:1},'second-tab-switch')
    assert.equal(switchBack.status,200)
    await route.fulfill({response})
  },{times:1})
  await click('[data-do=sell]')
  await visible('#notifications [data-do=parties]')
  assert.match(await page.innerText('#notifications'),/Ход сохранён в партии №2/)
  assert.deepEqual(play(await state()),play(original))
  assert.equal(await page.locator('#notifications [data-do=receipt]').count(),0)
  // Reproduce a fast first visit and a second click on the newly rendered
  // customer. Control only the page's click clock, never the game or server.
  const fill=original.shops[0].stock.filter(r=>r.qty<8).map(r=>({sku:r.sku,qty:8-r.qty}))
  if(fill.length)await action({type:'purchase',items:fill})
  await load()
  const paid=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/command'))
  await page.evaluate(()=>{
    Object.defineProperty(performance,'now',{configurable:true,value:()=>100})
    document.querySelector('[data-do=sell]').click()
  })
  assert((await paid).ok())
  await page.waitForFunction(()=>!document.body.classList.contains('busy'))
  const ignored=await page.evaluate(()=>{
    Object.defineProperty(performance,'now',{configurable:true,value:()=>180})
    document.querySelector('[data-do=sell]').click()
    delete performance.now
    return !document.body.classList.contains('busy')
  })
  assert(ignored)
  assert.equal((await state()).shops[0].checks,original.shops[0].checks+1)
  assert.deepEqual(errors,[])
  console.log('Time UI OK. Two shops, 12 widths, grouping, receipt, out-of-order replies, cancel, retry, restore, continue and cross-tab conflicts.')
} catch(e) {
  console.error('Page errors:',errors)
  console.error('At failure:',(await page.locator('body').innerText()).slice(-800))
  if(process.env.FAILURE_SCREEN)await page.screenshot({path:process.env.FAILURE_SCREEN})
  throw e
} finally {
  await browser.close()
  await app.close()
}
