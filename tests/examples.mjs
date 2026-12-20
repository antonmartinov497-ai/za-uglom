// Reproduce the numbers in README.md and AI_HISTORY.md through the public API.
// Each example starts with an empty file and seed 4711 in the integration harness.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {resolve} from 'node:path'
import {server} from './server.mjs'

const executable=process.argv[2]
const buy=cart=>({
  type:'purchase',
  items:Object.entries(cart).map(([sku,qty])=>({sku,qty}))
})
const policy=(skus,floor=3,target=12,enabled=true)=>({skus,rule:{enabled,floor,target}})
const milkRule=(enabled=true)=>({type:'rule',policy:policy(['milk'],11,16,enabled)})
const first={type:'sell',basket:'1-1-0'}
const row=(s,sku)=>s.shops[0].stock.find(i=>i.sku===sku)
const balance=s=>[s.shops[0].cash,row(s,'milk').qty]
const total=items=>items.reduce((sum,i)=>sum+i.qty*i.price,0)
const plan=(s,days)=>({type:'simulate',days,policy:policy(s.shops[0].stock.map(r=>r.sku))})

async function example(name,run) {
  const app=await server(executable)
  let n=0
  try {
    async function call(route,props,status=200) {
      const before=await app.json()
      const res=await app.post('/api/'+route,{revision:before.revision,...props},'example-'+(++n))
      const data=await res.json()
      assert.equal(res.status,status,JSON.stringify(data))
      const after=await app.json()
      if (status!==200 || route==='preview') assert.deepEqual(after,before)
      else assert.equal(after.revision,before.revision+1)
      return {data,after}
    }
    const send=async action=>(await call('command',{store:1,action})).after
    const travel=async target=>(await call('time',target)).after
    await run({app,call,send,travel})
    const report=spawnSync(resolve(executable),['--check','--db',app.database],
      {encoding:'utf8',windowsHide:true})
    assert.equal(report.status,0,report.stderr+report.stdout)
    assert.equal(JSON.parse(report.stdout).ok,true)
    console.log('OK',name)
  } finally { await app.close() }
}

await example('A missing third line leaves the buyer, inventory and journal intact',async({app,send,call})=>{
  // After seven days the third visitor of day 8 will ask for milk, apples and cheese.
  let s=await send({type:'simulate',days:7})
  assert.deepEqual([s.shops[0].checks,s.shops[0].missed,s.shops[0].cash],[35,133,10050])
  for(let i=0;i<2;i++) s=await send({type:'skip',basket:s.shops[0].basket.id})
  const {id,items}=s.shops[0].basket
  assert.deepEqual(items.map(i=>[i.sku,i.qty]),[['milk',1],['apple',1],['cheese',1]])
  s=await send(buy({milk:1,apple:1}))
  assert.deepEqual(items.map(i=>row(s,i.sku).qty),[1,1,0])
  const prior=await app.json('/api/journal?store=1')
  const action={type:'sell',basket:id}
  const refused=await call('command',{store:1,action},409)
  assert.equal(refused.data.code,'NO_STOCK')
  assert.deepEqual(await app.json('/api/journal?store=1'),prior)
  await send(buy({cheese:1}))
  const accepted=await send(action)
  assert.deepEqual(items.map(i=>row(accepted,i.sku).qty),[0,0,0])
})

await example('Delivery, sale, withdrawal and rewind',async({send,travel,call,app})=>{
  assert.deepEqual(balance(await send(buy({milk:3}))),[4838,15])
  const sale=await send(first)
  assert.deepEqual(balance(sale),[5028,14])
  assert.equal(sale.shops[0].stock.reduce((n,r)=>n+r.qty,0),70)
  const {shops:[s]}=await send({type:'withdraw',amount:20})
  assert.deepEqual([s.cash,s.withdrawn,s.available],[5008,20,8])
  const {data}=await call('command',{store:1,action:{type:'withdraw',amount:9}},409)
  assert.equal(data.code,'NOT_EARNED')
  const {closing,totals:t}=await app.json('/api/report?store=1&from=1&to=1')
  assert.deepEqual([t.count,t.revenue,t.purchases,t.withdrawn,closing],[4,190,162,20,5008])
  assert.equal(t.revenue-t.purchases-t.investments,28)
  const audit=await app.json('/api/audit?store=1')
  assert(audit.ok)
  assert.deepEqual([audit.balances.cash,audit.balances.withdrawn,audit.stock.milk],[5008,20,14])
  const back=await travel({store:1,seq:1})
  assert.equal(back.shops[0].withdrawn,0)
  assert.deepEqual(balance(back),[5000,12])
})

// Reach the exact cash balances via real purchases, without changing the saved file by hand.
for(const [cart,start,end,units,kind] of [
  [{bread:165,juice:10},80,0,16,'auto'],
  [{bread:182,juice:3},79,269,11,'blocked']
]){
  await example('Auto order with '+start+' RUB before the sale',async({send,app})=>{
    assert.deepEqual(balance(await send(buy(cart))),[start,12])
    await send(milkRule())
    assert.deepEqual(balance(await send(first)),[end,units])
    const {entries:[order,sale]}=await app.json('/api/journal?store=1')
    assert.equal(order.kind,kind)
    assert.equal(order.details.trigger,sale.seq)
    assert.equal(sale.kind,'sale')
    assert.equal(sale.delta,190)
  })
}

await example('Milk with and without the rule in separate timelines',async({app,send,travel})=>{
  await send(milkRule())
  const paid=await send(first)
  assert.deepEqual(balance(paid),[4920,16])
  const p=await app.json('/api/time?store=1&seq=3')
  assert.equal(p.last,4)
  assert.deepEqual(p.shops,paid.shops)
  const earlier=await travel({store:1,seq:2})
  assert.equal(earlier.shops[0].basket.id,first.basket)
  await send(milkRule(false))
  assert.deepEqual(balance(await send(first)),[5190,11])
  assert.deepEqual((await travel({timeline:1})).shops,paid.shops)
})

await example('Price changes respect quoted baskets and customer budgets',async({app,send,call})=>{
  const {shops:[opening]}=await app.json()
  for (const i of opening.stock) await send({type:'price',sku:i.sku,price:i.price*3})
  assert.deepEqual((await app.json()).shops[0].basket,opening.basket)
  const {shops:[next]}=await send(first)
  assert.equal(next.cash,5190)
  assert.deepEqual([total(next.basket.items),total(next.discounted)],[720,240])
  const basket=next.basket.id
  const {data}=await call('command',{store:1,action:{type:'sell',basket}},409)
  assert.equal(data.code,'BUDGET')
  const discount=await send({type:'bargain',basket})
  assert.equal(discount.shops[0].cash,5430)
  const {data:{run}}=await call('command',{store:1,action:{type:'simulate',days:1}})
  assert.deepEqual([run.checks,run.overBudget,run.endingCash],[0,22,5430])
})

await example('Demand changes a future basket, never the existing receipt or buyer',async({app,send,travel})=>{
  const {shops:[day8]}=await send(plan(await app.json(),7))
  assert.deepEqual([day8.day,day8.slot,day8.seq],[8,0,216])
  const receipt=()=>app.json('/api/receipt?store=1&seq=3')
  const sold=await receipt()
  async function firstThree(shop) {
    const orders=[shop.basket]
    for(let i=0;i<2;i++) {
      const s=await send({type:'sell',basket:orders[i].id})
      orders.push(s.shops[0].basket)
      if(i===1) {
        const {time,cash,stock}=s.shops[0]
        assert.deepEqual([time,cash,stock.reduce((n,r)=>n+r.qty,0)],['09:00',16443,56])
      }
    }
    return orders
  }
  const trained=await firstThree(day8)
  const fork=await travel({store:1,seq:day8.seq})
  assert.deepEqual(fork.shops[0],day8)
  const {shops:[clean]}=await send({type:'reset'})
  assert(clean.stock.every(i=>i.trend===100 && !i.previous && !i.today))
  assert.deepEqual(await receipt(),sold)
  const cleared=await firstThree(clean)
  assert.deepEqual(trained.slice(0,2),cleared.slice(0,2))
  for(const order of [trained[2],cleared[2]]) {
    assert.deepEqual([order.id,order.guest],['1-8-2',4])
  }
  const cart=basket=>basket.items.map(i=>[i.sku,i.qty])
  assert.deepEqual(cart(trained[2]),[['milk',1],['apple',1],['bread',1]])
  assert.deepEqual(cart(cleared[2]),[['milk',1],['apple',1],['cheese',1]])
  assert.deepEqual([total(trained[2].items),total(cleared[2].items)],[160,290])
})

await example('Week forecast and full network recovery',async({app,send,call,travel})=>{
  const opening=await app.json()
  const action=plan(opening,7)
  const {data:{current,proposed}}=await call('preview',{store:1,action})
  assert.deepEqual([current.checks,current.missed,current.endingCash],[35,133,10050])
  assert.deepEqual([proposed.checks,proposed.missed,proposed.endingCash],[168,0,16298])
  const {data,after:week}=await call('command',{store:1,action})
  assert.deepEqual(data.run,proposed)
  assert.equal(week.shops[0].cash,16298)
  assert.deepEqual([row(week,'bread').trend,row(week,'milk').trend],[124,91])
  await send({type:'reset'})
  const shop=await send({type:'expand'})
  await send(plan(shop,30))
  assert.equal((await send({type:'expand'})).stage,3)
  await send({type:'transfer',to:2,amount:500})
  const end=await send({type:'withdraw',amount:800})
  assert.deepEqual((await travel({store:1,seq:1})).shops,opening.shops)
  await app.restart()
  assert.deepEqual((await travel({timeline:1})).shops,end.shops)
})
