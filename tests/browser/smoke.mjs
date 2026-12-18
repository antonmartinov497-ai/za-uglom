// Optional end-to-end check. A fresh server and disposable save per run.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import path from 'node:path'
import {chromium,webkit} from 'playwright'
import {server} from '../server.mjs'

const channel = process.env.BROWSER || 'chromium'
const browser = await (channel === 'webkit' ? webkit : chromium).launch({
  ...(channel === 'chrome' || channel === 'msedge' ? {channel} : {}),
  ...(process.env.BROWSER_PATH ? {executablePath:process.env.BROWSER_PATH} : {})
})
const app = await server(process.argv[2]).catch(async e=>{await browser.close(); throw e})
const shots = process.env.SHOTS
const errors = []
const page = await browser.newPage({locale:'ru-RU',viewport:{width:1440,height:980},reducedMotion:'reduce'})
page.setDefaultTimeout(7500)
page.on('pageerror',e=>errors.push(e.message))
page.on('console',m=>{ if (m.type()==='error') errors.push(m.text()) })

const doIt = name => '[data-do="'+name+'"]'
const click = selector => page.locator(selector).first().click()
const modal = name => click('dialog '+doIt(name))
const visible = selector => page.locator(selector).first().waitFor({state:'visible'})
const tab = name => click('nav [href="#'+name+'"]')
const close = () => modal('close')
const btn = 'dialog button[type=submit]'
async function viewport(width=1440,height=980) {
  await page.setViewportSize({width,height})
  await page.waitForFunction(w=>window.innerWidth===w,width)
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
}
const navigate = async () => {
  await page.goto(app.url+'/',{waitUntil:'networkidle'})
  await visible('.ticket')
  await page.evaluate(()=>document.fonts.ready)
}
const current = async () => (await app.json()).shops[0]
const command = async (target=btn) => {
  const [response] = await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/command')),click(target)])
  const result = await response.json()
  assert(response.ok(),result.error)
  await page.waitForFunction(()=>!document.body.classList.contains('busy'))
  return result.run
}
async function sizeCheck(label) {
  const overflow = await page.evaluate(()=>{
    const failures = []
    const width = document.documentElement.clientWidth
    if (document.body.scrollWidth > width+1) failures.push('page width '+document.body.scrollWidth+' > '+width)
    for (const el of document.querySelectorAll('dialog[open],.metric, .order-row,.product,button,.wallet,nav,.report-tiles > div,.metric b,.price-margin,.comparison > div > *,td,.goal,.demand-table,.ticket,.world,.page-top,.days-range')) {
      if (!el.clientWidth || el.scrollWidth-el.clientWidth<=2) continue
      failures.push([el.className,el.innerText.slice(0,50),el.clientWidth,el.scrollWidth])
    }
    return failures
  })
  assert.deepEqual(overflow,[],label+' '+JSON.stringify(overflow))
}

async function shot(name,width=1440,height=980) {
  await viewport(width,height)
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})))
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
  })
  await sizeCheck(name)
  if (shots) {
    await mkdir(shots,{recursive:true})
    await page.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'})
  }
}
try {
  await navigate()
  await shot('01-counter')
  await shot('02-mobile',390,844)
  for (const width of [320,360,412,580,600,768,861,900,1024,1180,1280,1536,1920]) {
    await viewport(width,820)
    await sizeCheck('counter '+width)
  }
  await viewport(390,844)
  await click(doIt('cat'))
  await visible('.cat-says')
  await close()
  await click('.shelf '+doIt('supply'))
  await page.fill('dialog input[name=cheese]','100')
  assert(await page.locator(btn).isDisabled())
  await page.fill('dialog input[name=cheese]','0')
  await page.fill('dialog input[name=milk]','1')
  await sizeCheck('mobile supply')
  const delivery = await command()
  assert.equal(delivery.cash,-54)
  assert.equal((await current()).stock[1].qty,13)
  await click('.product[data-sku=bread]')
  await page.fill('dialog input[name=price]','60')
  await command()
  assert.equal((await current()).basket.items[0].price,45)
  const sale = await command(doIt('sell'))
  assert.equal(sale.revenue,190)
  assert.equal((await current()).stock[1].qty,12)
  await click('#bar '+doIt('wallet'))
  await page.fill('dialog input[name=amount]','100')
  await command()
  assert.equal((await current()).withdrawn,100)
  await click('.product[data-sku=milk]')
  await modal('rule')
  await page.fill('dialog input[name=floor]','12')
  await page.fill('dialog input[name=target]','15')
  const auto = await command()
  assert.equal(auto.automated,1)
  assert.equal(auto.purchases,162)
  const saved = await app.json()
  await page.reload({waitUntil:'networkidle'})
  assert.deepEqual(await app.json(),saved)
  await click(doIt('simulate'))
  await click('[data-days="7"]')
  await click(btn)
  await visible('#proposed')
  await sizeCheck('mobile forecast')
  assert.deepEqual(await app.json(),saved)
  await shot('03-forecast',1366,860)
  await click('#edit-plan')
  await click(btn)
  await visible('#proposed')
  const forecast = await command('#proposed')
  assert.equal(forecast.checks+forecast.missed,167)
  await visible('.result-main')
  assert.match(await page.locator('#modal').innerText(),/совпал/)
  await modal('audit')
  await visible('.audit-result')
  assert.match(await page.locator('#modal').innerText(),/сходятся/)
  await close()
  await tab('stock')
  await visible('.inventory')
  await page.fill('[name=term]','МОЛОКО')
  assert.equal(await page.locator('.inventory tbody tr').count(),1)
  await page.fill('[name=term]','')
  await page.selectOption('[name=category]','Фрукты')
  assert.equal(await page.locator('.inventory tbody tr').count(),1)
  await page.selectOption('[name=category]','')
  await click('.page-top '+doIt('demand'))
  await visible('.demand-table')
  await sizeCheck('demand')
  assert((await current()).stock.some(r=>r.trend!==100))
  await close()
  await tab('journal')
  await visible('.journal')
  const label = await page.locator('.journal tbody .seq button').first().textContent()
  await click('.pager '+doIt('log-next'))
  await page.waitForFunction(old=>document.querySelector('.journal .seq button')?.textContent!==old,label)
  await page.selectOption('select[name=kind]','auto')
  await page.fill('.search input','Молоко')
  await page.waitForFunction(()=>document.querySelector('#receipt-rows:not([aria-busy]) .journal .kind-auto') &&
     Array.from(document.querySelectorAll('.journal .description')).every(el=>el.innerText.includes('Молоко')))
  await click('.journal .seq button')
  await visible('.receipt-print')
  await visible('.hint-box .link')
  await close()
  await click(doIt('clear-log'))
  await visible('.journal')
  await shot('04-journal',1440,930)
  await viewport(390,844)
  await sizeCheck('mobile journal')
  await page.fill('input[name=q]','#4')
  await page.waitForFunction(()=>document.querySelectorAll('.journal tbody tr').length===1)
  await click('.journal .seq button')
  await visible('.receipt-print')
  assert.match(await page.locator('.receipt-print').innerText(),/Продажа/)
  await modal('rewind')
  await visible('#timeline')
  await shot('05-replay',1366,960)
  await page.locator('#timeline').fill('1')
  await page.waitForFunction(()=>document.querySelector('.time-steps .link')?.textContent.includes('0001'))
  await close()
  await tab('report')
  await visible('.report-chart')
  await click('[data-span="7"]')
  await visible('.report-chart')
  await shot('06-report')
  await viewport(390,844)
  await sizeCheck('mobile report')
  await tab('growth')
  await visible('.stages')
  await shot('07-growth',1440,990)
  await click(doIt('expand'))
  await command()
  await visible('.street.shop')
  await click(doIt('simulate'))
  await click('[data-days="30"]')
  await click(btn)
  await visible('#proposed')
  await command('#proposed')
  await modal('growth')
  await click(doIt('expand'))
  await command()
  await visible('.river')
  await page.reload({waitUntil:'networkidle'})
  assert.equal((await app.json()).stage,3)
  await shot('08-river',1440,1150)
  await click('.location')
  await modal('move')
  await page.fill('dialog input[name=apple]','1')
  await command()
  await click('.location')
  await modal('switch')
  await visible('.street.shop')
  await tab('stock')
  await click('.page-top '+doIt('demand'))
  await modal('confirm-reset')
  await command()
  assert((await current()).stock.every(r=>r.trend===100))
  await tab('counter')
  await click(doIt('simulate'))
  await click('[data-days="180"]')
  await click(btn)
  await visible('#proposed')
  await command('#proposed')
  await close()
  for (const w of [320,360,390,768,861,1000,1024,1201,1440]) {
    await viewport(w,900)
    await sizeCheck('large amounts '+w)
  }
  for (const id of [1,2]) assert((await app.json('/api/audit?store='+id)).ok)
  assert.deepEqual(errors,[])
  console.log('Browser OK. Mobile & desktop, checkout, rules, scenario fork, receipt, learning, expansion and 180 days.')
} catch (e) {
  console.error('Errors:',errors)
  console.error('At failure:',(await page.locator('body').innerText()).slice(-800))
  if (process.env.FAILURE_SCREEN) await page.screenshot({path:process.env.FAILURE_SCREEN})
  throw e
} finally {
  await browser.close()
  await app.close()
}
