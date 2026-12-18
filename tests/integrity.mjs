// A black-box test with a second SQLite implementation and independent SHA-256.
// Only the disposable child process created in server.mjs is ever terminated.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {existsSync, readFileSync, statSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {setImmediate as yieldOnce} from 'node:timers/promises'
import {server} from './server.mjs'

const reconciliation = readFileSync(new URL('../db/reconcile.sql',import.meta.url),'utf8')
const begin = performance.now()
const elapsed = () => Math.round(performance.now()-begin)+' ms'
const s = await server(process.argv[2])
const post = (body,key) => s.post('/api/command',body,key)

function inspect(file,expectedStatus) {
  const result = spawnSync(process.argv[2],['--check','--db',file],{
    windowsHide:true,encoding:'utf8',timeout:120000
  })
  assert.equal(result.status,expectedStatus,result.error?.message || result.stderr || result.stdout)
  const data = JSON.parse(result.stdout)
  assert.equal(data.ok,expectedStatus===0)
  return data
}

async function issue(action,store=1) {
  const {revision} = await s.json()
  const response = await post({store,revision,action},'audit-case-'+revision)
  const result = await response.json()
  assert(response.ok,result.error)
  assert.equal(result.revision,revision+1)
  return result.run
}
const plan = (shop,days) => ({
  type:'simulate', days, policy:{
    skus:shop.stock.map(r=>r.sku), rule:{enabled:true,floor:3,target:12}
  }
})
async function run(days,store=1) {
  return issue(plan((await s.json()).shops[store-1],days),store)
}

function openCheck(callback,readOnly=true) {
  const db = new DatabaseSync(s.database,{readOnly})
  try { return callback(db) } finally { db.close() }
}

function reconcile(db) {
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  const differences = db.prepare(reconciliation).all()
  assert.deepEqual(differences.slice(0,5),[])
}

// nlohmann::json sorts object keys. Read the stored "details" JSON as-is and
// build the items in canonical key order. Never call the game's digest code.
function hashAll(db) {
  const rows = db.prepare(`SELECT o.*, i.sku, i.qty, i.price,
    i.before AS ib, i.delta AS id, i.after AS ia
    FROM operations o LEFT JOIN items i USING(store,seq)
    ORDER BY o.store,o.seq,i.position`)
  let current, items, previous, count = 0
  function verify() {
    if (!current) return
    const {parent,store,seq,day,time,kind,before,delta,after,owner,details,hash} = current
    assert.equal(parent,seq===1?'0'.repeat(64):previous)
    const message = JSON.stringify([parent,store,seq,day,time,kind,before,delta,after,owner,
                                   items,JSON.parse(details)])
    previous = createHash('sha256').update(message).digest('hex')
    assert.equal(previous,hash,'Receipt '+store+'/'+seq)
    count++
  }
  for (const row of rows.iterate()) {
    if (row.store!==current?.store || row.seq!==current?.seq) {
      verify()
      current = row
      items = []
    }
    if (row.sku) items.push({after:row.ia,before:row.ib,delta:row.id,price:row.price,qty:row.qty,sku:row.sku})
  }
  verify()
  return count
}

async function busyWriter() {
  const blocker = new DatabaseSync(s.database)
  const before = await s.json()
  const request = {revision:before.revision,store:1,action:{type:'sell',basket:'1-1-0'}}
  try {
    blocker.exec('BEGIN IMMEDIATE')
    const pending = post(request,'busy-retry')
    assert.deepEqual(await s.json(),before)
    const reply = await pending
    assert.equal(reply.status,503)
    assert.equal(reply.headers.get('Retry-After'),'1')
    assert.equal((await reply.json()).code,'DB_BUSY')
    blocker.exec('ROLLBACK')
  } finally { blocker.close() }
  assert.deepEqual(await s.json(),before)
  assert.equal((await (await post(request,'busy-retry')).json()).run.revenue,190)
}

async function crashRecovery() {
  const before = await s.json()
  const batch = {revision:before.revision,store:1,action:plan(before.shops[0],180)}
  const forecast = await (await s.post('/api/preview',batch)).json()
  openCheck(db=>assert.equal(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy,0),false)
  const key = 'interrupted-request'
  let done = false
  const inflight = post(batch,key).then(async r=>{ await r.text();return r.status },()=>null)
    .finally(()=>{ done = true })
  // Wait for real page spill, not a sleep based on machine speed.
  const deadline = performance.now()+30000
  let bytes = 0
  while (!done && performance.now()<deadline) {
    bytes = statSync(s.database+'-wal',{throwIfNoEntry:false})?.size || 0
    if (bytes>65536) break
    await yieldOnce()
  }
  assert(bytes>65536 && !done,'Could not observe an uncommitted WAL spill')
  await s.restart()
  assert.equal(await inflight,null)
  assert.deepEqual(await s.json(),before)
  openCheck(db=>{
    assert.equal(db.prepare('SELECT count(*) n FROM commands WHERE key=?').get(key).n,0)
    reconcile(db)
  })
  const retry = await (await post(batch,key)).json()
  assert.deepEqual(retry.run,forecast.proposed)
  assert.deepEqual(await (await post(batch,key)).json(),retry)
  assert.equal((await s.json()).revision,before.revision+1)
  console.log('Crash OK. Interrupted at',bytes,'WAL bytes. Rolled back, then replayed',retry.run.operations,'operations exactly once.')
}

async function checkReport(store,from,to) {
  const r = await s.json(`/api/report?store=${store}&from=${from}&to=${to}`)
  const {opening,closing,totals:t,bySku} = r
  assert.equal(closing-opening,t.net)
  assert.equal(t.net,t.revenue-t.purchases-t.investments+t.capital+t.transfers-t.withdrawn)
  assert.equal(bySku.reduce((n,r)=>n+r.spent,0),t.purchases)
  assert.equal(bySku.reduce((n,r)=>n+r.revenue,0),t.revenue)
  openCheck(db=>{
    const balance = db.prepare('SELECT coalesce(sum(delta),0) AS cash FROM operations WHERE store=? AND day<=?')
    assert.equal(balance.get(store,from-1).cash,opening)
    assert.equal(balance.get(store,to).cash,closing)
    const sums = db.prepare(`SELECT o.kind,sum(i.qty*i.price) AS amount FROM operations o JOIN items i USING(store,seq)
      WHERE o.store=? AND o.day BETWEEN ? AND ? GROUP BY o.kind`).all(store,from,to)
    const amount = k=>sums.find(r=>r.kind===k)?.amount||0
    assert.equal(amount('sale'),t.revenue)
    assert.equal(amount('purchase')+amount('auto'),t.purchases)
  })
}

async function checkCursor() {
  const first = await s.json('/api/journal?store=1')
  assert.equal(first.entries.length,30)
  const seq = first.entries.at(-1).seq
  await issue({type:'purchase',items:[{sku:'apple',qty:1}]})
  const second = await s.json(`/api/journal?store=1&head=${first.head}&before=${seq}`)
  assert.equal(second.entries[0].seq,seq-1)
  assert.deepEqual(second.totals,first.totals)
  assert.equal(second.head,first.head)
}

try {
  await busyWriter()
  await run(7)
  await issue({type:'expand'})
  await run(10)
  await issue({type:'expand'})
  await issue({type:'transfer',to:2,amount:3000})
  await issue({type:'move',to:1,items:[{sku:'milk',qty:2},{sku:'cake',qty:1}]},2)
  await issue({type:'withdraw',amount:333})
  await issue({type:'price',sku:'cheese',price:525})
  await run(2,2)
  await issue({type:'reset'},2)
  const baseline = await s.json()
  const absent = s.database+'.missing'
  inspect(absent,2)
  assert(!existsSync(absent))
  assert.equal(inspect(s.database,0).revision,baseline.revision)
  openCheck(db=>{
    reconcile(db)
    // Negative control. Deliberately break two projections inside a rollback.
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec("UPDATE stock SET price=price+1 WHERE store=1 AND sku='apple'; UPDATE shops SET cash=cash+1 WHERE id=2")
      const problems = db.prepare(reconciliation).all().map(row=>row.issue)
      assert.deepEqual(problems.sort(),['shop totals','stock snapshot'])
    } finally { db.exec('ROLLBACK') }
  },false)
  assert.deepEqual(await s.json(),baseline)
  // The actual CLI must flag a committed mismatch without repairing or
  // otherwise changing the file. Only this test fixture restores the value.
  openCheck(db=>db.exec("UPDATE stock SET price=price+1 WHERE store=1 AND sku='apple'"),false)
  const bad = inspect(s.database,1)
  assert.equal(bad.sqlDifferences,1)
  assert.equal(bad.examples[0].sku,'apple')
  const denied = await post({store:1,revision:baseline.revision,action:{type:'reset'}},'damaged-price')
  assert.equal(denied.status,409)
  assert.equal((await denied.json()).code,'DAMAGED_SAVE')
  openCheck(db=>db.exec("UPDATE stock SET price=price-1 WHERE store=1 AND sku='apple'"),false)
  assert.deepEqual(await s.json(),baseline)
  await crashRecovery()

  // Simulate 900 more days at each store, through the real HTTP and file I/O paths.
  for (let i=0; i<5; i++) {
    await run(180,1)
    await run(180,2)
  }
  await checkCursor()
  const final = await s.json()
  const total = final.shops.reduce((n,r)=>n+r.seq,0)
  assert(total>=100000)
  console.log('On disk:',total,'entries by',elapsed(),'(includes setup, crash and retry)')
  for (const shop of final.shops) {
    await checkReport(shop.id,1,shop.day)
    await checkReport(shop.id,5,11)
    await checkReport(shop.id,shop.day-1,shop.day)
    await checkReport(shop.id,shop.day,shop.day)
    const result = await s.json('/api/audit?store='+shop.id)
    assert(result.ok,result.error)
    assert.equal(result.verified,shop.seq)
  }
  openCheck(db=>{
    reconcile(db)
    assert.equal(hashAll(db),total)
  })
  const proof = inspect(s.database,0)
  assert.equal(proof.shops.reduce((n,r)=>n+r.verified,0),total)
  assert.deepEqual(proof.shops.map(r=>r.head),final.shops.map(r=>r.head))
  await s.restart()
  assert.deepEqual(await s.json(),final)
  console.log('Integrity OK. Independent SQL, SHA-256, foreign keys, periods, cursor and restart verified in',elapsed(),'total.')
} finally { await s.close() }
