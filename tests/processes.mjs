// Two copies of the packaged executable, different ports, one disposable save.
// No shared in-process lock can make this test pass.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import path from 'node:path'
import {server} from './server.mjs'

const executable=process.argv[2]
const first=await server(executable)
try {
  const second=await first.startPeer()
  assert.notEqual(first.url,second.url)
  assert.equal(first.database,second.database)

  async function state() {
    const [a,b]=await Promise.all([first.json(),second.json()])
    assert.deepEqual(a,b)
    return a
  }
  async function repeat(route,body) {
    const key='shared-'+body.revision
    const requests=Array.from({length:10},(_,i)=>
      (i%2 ? first : second).post(route,body,key))
    const replies=await Promise.all(requests)
    const values=await Promise.all(replies.map(r=>r.json()))
    replies.forEach((reply,i)=>{
      assert.equal(reply.status,200,JSON.stringify(values[i]))
      assert.deepEqual(values[i],values[0])
    })
    const now=await state()
    assert.equal(now.revision,body.revision+1)
    return now
  }
  const command=(s,action)=>repeat('/api/command',{revision:s.revision,store:1,action})
  const travel=(s,args)=>repeat('/api/time',{revision:s.revision,...args})
  const policy=(skus,floor=3,target=12,enabled=true)=>({skus,rule:{enabled,floor,target}})
  const sell=s=>({type:'sell',basket:s.shops[0].basket.id})
  const days=(s,days)=>command(s,{type:'simulate',days,policy:policy(s.shops[0].stock.map(r=>r.sku))})
  const playable=({revision,timelineCount,...rest})=>rest

  const initial=await state()
  const rule=await command(initial,{type:'rule',policy:policy(['milk'],11,16)})
  const paid=await command(rule,sell(rule))
  assert.equal(paid.shops[0].cash,4920)
  const back=await travel(paid,{store:1,seq:2})
  assert.deepEqual(back.shops,rule.shops)
  const disabled=await command(back,{type:'rule',policy:policy(['milk'],11,16,false)})
  const alternate=await command(disabled,sell(disabled))
  assert.equal(alternate.shops[0].cash,5190)
  assert.equal(alternate.shops[0].stock.find(i=>i.sku==='milk').qty,11)

  // A retry can reach a different process after the user has left the timeline.
  const retry=await second.post('/api/command',
    {store:1,revision:rule.revision,action:sell(rule)},'shared-'+rule.revision)
  assert.equal(retry.status,200)
  assert.equal((await retry.json()).revision,paid.revision)
  assert.deepEqual(await state(),alternate)
  const returned=await travel(alternate,{timeline:1})
  assert.deepEqual(playable(returned),playable(paid))

  const shop=await command(await days(returned,7),{type:'expand'})
  const network=await command(await days(shop,30),{type:'expand'})
  assert.equal(network.stage,3)
  // Remove external costs. A transfer alone must conserve the sum of both tills.
  const all=network.shops[0].stock.map(r=>r.sku)
  let current=await command(network,{type:'rule',policy:policy(all,3,12,false)})
  const balances=current.shops.map(sh=>sh.cash)
  const total=balances[0]+balances[1]
  for(let i=0;i<48;i++){
    const {revision}=current
    const replies=await Promise.all([first,second].map((app,id)=>
      app.post('/api/command',{
        store:id+1,revision,action:{type:'transfer',to:2-id,amount:17}
      },'transfer-'+id+'-'+i)))
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409])
    const winner=replies.findIndex(r=>r.ok)
    const loser=1-winner
    assert.equal((await replies[loser].json()).code,'STALE')
    assert.equal((await replies[winner].json()).revision,revision+1)
    balances[winner]-=17
    balances[loser]+=17
    current=await state()
    assert.equal(current.revision,revision+1)
    assert.deepEqual(current.shops.map(sh=>sh.cash),balances)
    assert.equal(balances[0]+balances[1],total)
  }

  // The surviving process rewinds the network. The restarted one must see it.
  await first.stop()
  const response=await second.post('/api/time',
    {revision:current.revision,store:1,seq:1},'second-alone')
  assert.equal(response.status,200)
  const opening=await second.json()
  assert.equal((await response.json()).revision,opening.revision)
  assert.deepEqual(opening.shops,initial.shops)
  await first.restart()
  assert.deepEqual(await state(),opening)
  const original=await travel(opening,{timeline:1})
  assert.deepEqual(playable(original),playable(current))
  const active=await travel(original,{timeline:2})
  assert.deepEqual(playable(active),playable(alternate))

  const db=new DatabaseSync(first.database,{readOnly:true})
  try {
    const row=db.prepare(`SELECT count(*) AS total,
      count(DISTINCT json_extract(result,'$.revision')) AS versions FROM commands`).get()
    assert.equal(row.total,active.revision)
    assert.equal(row.versions,row.total)
  } finally { db.close() }

  const check=spawnSync(path.resolve(executable),['--db',first.database,'--check'],
    {windowsHide:true,encoding:'utf8'})
  assert.equal(check.status,0,check.stderr+check.stdout)
  const report=JSON.parse(check.stdout)
  assert(report.ok && report.history.ok && report.sqlDifferences===0)
  assert.equal(report.history.timelines,3)
  console.log('Processes OK. 48 competing pairs, 3 timelines,',active.revision,'unique commands.')
} finally { await first.close() }
