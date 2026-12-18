import assert from 'node:assert/strict'
import {server} from './server.mjs'

const s = await server(process.argv[2])
const command = (revision,action) => ({revision,store:1,action})
const initialSale = command(0,{type:'sell',basket:'1-1-0'})
const post = (body,key) => s.post('/api/command',body,key)

try {
  assert.equal((await s.get('/')).status,200)
  assert.equal((await s.get('/db/schema.sql')).status,404)
  const state = await s.json()
  assert.equal(state.revision,0)
  assert.equal((await post(initialSale)).status,400)
  assert.equal((await post('{','json-bad')).status,400)
  const duplicate = '{"store":1,"revision":0,"action":{"type":"skip","type":"sell","basket":"1-1-0"}}'
  assert.equal((await post(duplicate,'json-duplicate')).status,400)
  const twoLines = command(0,{type:'purchase',items:[{sku:'milk',qty:1},{sku:'apple',qty:10}]})
  const mimeProbe = (type)=>s.post('/api/command',twoLines,null,{'Content-Type':type})
  assert.equal((await mimeProbe('application/jsonx')).status,415)
  assert.equal((await (await mimeProbe('Application/JSON; charset=UTF-8')).json()).code,'INVALID_INPUT')
  assert.equal((await post('['.repeat(18)+']'.repeat(18),'json-deep')).status,400)
  assert.equal((await s.post('/api/command',initialSale,'origin-test',{Origin:'https://example.invalid'})).status,403)
  assert.equal((await s.post('/api/command',initialSale,'type-test',{'Content-Type':'text/plain'})).status,415)
  assert.equal((await post(command(0,{type:'purchase',items:[{sku:'cheese',qty:800}]}),'no-money')).status,409)
  assert.deepEqual(await s.json(),state)

  const same = await Promise.all(Array.from({length:8},()=>post(initialSale,'same-request')))
  const responses = await Promise.all(same.map(r=>r.json()))
  assert(same.every(r=>r.ok))
  assert(responses.every(r=>r.revision===1 && r.run.revenue===190))
  assert.equal((await s.json()).shops[0].cash,5190)
  assert.equal((await post(command(0,{type:'skip',basket:'1-1-0'}),'same-request')).status,409)
  assert.equal((await post(initialSale,'stale-request')).status,409)

  const distinct = await Promise.all(Array.from({length:8},(_,n)=>
    post(command(1,{type:'sell',basket:'1-1-1'}),'unique-request-'+n)))
  assert.equal(distinct.filter(r=>r.ok).length,1)
  assert.equal(distinct.filter(r=>r.status===409).length,7)

  const before = await s.json()
  const plan = command(2,{type:'simulate',days:30,policy:{
    skus:before.shops[0].stock.map(r=>r.sku),rule:{enabled:true,floor:3,target:12}
  }})
  const forecast = await (await s.post('/api/preview',plan)).json()
  assert.deepEqual(await s.json(),before)
  assert.deepEqual((await (await post(plan,'bulk-purchase')).json()).run,forecast.proposed)
  const after = await s.json()
  const proof = await s.json('/api/audit')
  assert(proof.ok && proof.verified===after.shops[0].seq)
  assert.equal((await s.json('/api/audit?seq=2')).balances.cash,5190)
  assert.equal((await s.get('/api/receipt?seq=9999999')).status,404)
  assert.equal((await s.get('/api/journal?from=2&to=1')).status,400)
  assert.equal((await s.get('/api/journal?kind=made-up')).status,400)
  const rows = await s.json('/api/journal?kind=sale&sku=milk')
  const csv = await (await s.get('/api/export.csv?kind=sale&sku=milk')).text()
  assert.equal(csv.trim().split('\n').length,rows.totals.count+1)
  assert.equal(csv.trim().split('\n').slice(1).reduce((n,r)=>n+Number(r.split(';')[10]),0),rows.totals.revenue)
  const milk = await s.json('/api/journal?kind=sale&q='+encodeURIComponent('МОЛОКО'))
  assert.deepEqual(rows,milk)
  await s.restart()
  assert.deepEqual(await s.json(),after)
  assert.deepEqual(await (await post(initialSale,'same-request')).json(),responses[0])
  assert.deepEqual(await s.json(),after)
  console.log('HTTP OK. Concurrent retries, conflicts, forecast, CSV, restart and durable replay checked.')
} finally { await s.close() }
