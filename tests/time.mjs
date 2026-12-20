// Real HTTP, separate disposable databases and an independent SQLite reader.
// Optionally pass the v1.0 binary as the second argument to exercise migration.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {setImmediate as yieldOnce} from 'node:timers/promises'
import {readFileSync,statSync} from 'node:fs'
import path from 'node:path'
import {root,server} from './server.mjs'

const [binary,legacy] = process.argv.slice(2)
const sql = readFileSync(new URL('../db/reconcile.sql',import.meta.url),'utf8')
const sell = basket=>({type:'sell',basket})
const price = (sku,price)=>({type:'price',sku,price})
const rule = (skus,floor=3,target=12)=>({skus,rule:{enabled:true,floor,target}})
const play = ({revision,timeline,timelineCount,moment,...rest})=>rest
const runTest = async (executable,test)=>{
  const s = await server(executable)
  try {
    let n=0
    const state=()=>s.json()
    const call=async(path,payload,key='case-time-'+(++n),status=200)=>{
      const r=await s.post('/api/'+path,payload,key)
      const data=await r.json()
      assert.equal(r.status,status,JSON.stringify({payload,data}))
      return data
    }
    const send=async (action,store=1)=>{
      await call('command',{revision:(await state()).revision,store,action})
      return state()
    }
    const time=async (props,key)=>{
      const was=await state()
      const request={revision:was.revision,...props}
      const response=await call('time',request,key)
      const now=await state()
      assert.equal(now.revision,was.revision+1)
      assert.equal(now.timeline,response.timeline)
      assert.equal(now.moment,response.moment)
      assert.equal(response.previous,was.timeline)
      return now
    }
    const preview=(seq,store=1)=>s.json('/api/time?store='+store+'&seq='+seq)
    const days=async (days,store=1)=>{
      const {shops}=await state()
      return send({type:'simulate',days,policy:rule(shops[store-1].stock.map(r=>r.sku))},store)
    }
    const check=async()=>{
      const snapshot=await state()
      for (const shop of snapshot.shops){
        const {id,seq}=shop
        const report=await s.json('/api/audit?store='+id)
        assert(report.ok,report.error)
        assert.equal(report.verified,seq)
        const cash=(await s.json('/api/report?store='+id)).closing
        assert.equal(cash,shop.cash)
        const rows=await s.json('/api/journal?store='+id)
        assert.equal(rows.totals.count,seq)
        const csv=await (await s.get('/api/export.csv?store='+id)).text()
        assert.equal(csv.trim().split('\n').length,seq+1)
        assert.equal(csv.trim().split('\n').slice(1).reduce((n,r)=>n+Number(r.split(';')[7]),0),cash)
      }
      const db=new DatabaseSync(s.database,{readOnly:true})
      try {
        assert.deepEqual(db.prepare(sql).all().slice(0,5),[])
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
      }finally{db.close()}
      const result=spawnSync(binary,['--check','--db',s.database],{encoding:'utf8',windowsHide:true})
      assert.equal(result.status,0,result.stderr||result.stdout)
      assert.equal(JSON.parse(result.stdout).timeline,snapshot.timeline)
    }
    await test({s,state,call,send,time,preview,days,check})
  }finally{await s.close()}
}

await runTest(binary,async({s,state,call,send,time,preview,check})=>{
  const first=await state()
  const afterRule=await send({type:'rule',policy:rule(['milk'],11,16)})
  const a=await send(sell('1-1-0'))
  assert.equal(a.shops[0].seq,4)
  assert.equal(a.shops[0].cash,4920)
  const priced=await send(price('apple',80))
  const previewA=await preview(3)
  assert.equal(previewA.first,3)
  assert.equal(previewA.last,4)
  assert.equal(previewA.current,false)
  assert.deepEqual(previewA.shops,a.shops)
  assert.deepEqual((await preview(4)).shops,a.shops)
  assert.deepEqual(await state(),priced)
  const backRequest={revision:priced.revision,store:1,seq:3}
  const keys=Array.from({length:8},()=>call('time',backRequest,'rewind-repeat'))
  const results=await Promise.all(keys)
  assert(results.every(x=>x.timeline===2&&x.revision===4))
  assert.deepEqual(play(await state()),play(a))
  assert.equal((await s.json('/api/timelines')).timelines.length,2)
  for(const endpoint of ['receipt','journal','report','audit','export.csv','time','timelines']){
    const reply=await s.get('/api/'+endpoint+'?store=1&seq=1&timeline=1')
    assert.equal(reply.status,409)
    assert.equal((await reply.json()).code,'STALE')
  }
  assert.equal((await s.get('/api/timelines?revision='+priced.revision)).status,409)
  assert.equal((await s.get('/api/receipt?store=1&seq=1&timeline=2')).status,200)
  assert.equal((await call('command',{revision:4,store:1,action:price('bread',63)},'rewind-repeat',409)).code,'KEY_REUSED')
  assert.equal((await call('time',backRequest,'rewind-stale',409)).code,'STALE')
  assert.equal((await call('time',{...backRequest,seq:1},'rewind-repeat',409)).code,'KEY_REUSED')
  const later=await send(price('bread',63))
  assert.notEqual(later.shops[0].head,priced.shops[0].head)
  await s.restart()
  assert.deepEqual(await state(),later)
  assert.deepEqual(await call('time',backRequest,'rewind-repeat'),results[0])
  assert.deepEqual(await state(),later)
  const returnRequest={revision:later.revision,timeline:1}
  assert.deepEqual(play(await time({timeline:1},'resume-retry')),play(priced))
  const resumed=await state()
  await s.restart()
  assert.equal((await call('time',returnRequest,'resume-retry')).revision,resumed.revision)
  assert.deepEqual(await state(),resumed)
  assert.deepEqual(play(await time({timeline:2})),play(later))
  assert.deepEqual(play(await time({store:1,seq:2})),play(afterRule))
  assert.deepEqual(play(await send(sell('1-1-0'))),play(a))
  assert.deepEqual(play(await time({store:1,seq:1})),play(first))
  const held=await state()
  for (const [req,status,code] of [
    [{seq:1,store:1},409,'PRESENT'],[{timeline:held.timeline},409,'PRESENT'],
    [{timeline:234},404,'NOT_FOUND'],[{seq:2,store:1},404,'NOT_FOUND'],
    [{seq:1,store:2},404,'NOT_FOUND'],[{store:1,seq:0},400,'INVALID_INPUT'],
    [{timeline:1,seq:4,store:1},400,'INVALID_INPUT'],[{timeline:1.5},400,'INVALID_INPUT'],
    [{store:1,seq:1,cash:0},400,'INVALID_INPUT'],[{},400,'INVALID_INPUT']
  ])assert.equal((await call('time',{revision:held.revision,...req},undefined,status)).code,code)
  assert.equal((await s.get('/api/time?revision=0&store=1&seq=1')).status,409)
  assert.equal((await s.get('/api/time?day=1&seq=1')).status,400)
  assert.deepEqual(await state(),held)
  await check()
  console.log('Time OK. Grouped receipts, nested forks, 8 retries, stale/version checks, restart and independent continuations.')
})

async function networkCase({s,state,send,preview,time,days,check},upgrade) {
  const opening=await state()
  const priced=await send(price('bread',60))
  await send(sell('1-1-0'))
  const week=await days(7)
  const paid=await send({type:'withdraw',amount:550})
  await send({type:'expand'})
  const single=await days(10)
  const stores=await send({type:'expand'})
  await send({type:'rule',policy:rule(['milk'],3,45)},2)
  const funded=await send({type:'transfer',to:2,amount:1000})
  assert.equal(funded.shops[1].cash,487)
  const cargo=await send({type:'move',to:1,items:[{sku:'apple',qty:1}]},2)
  await days(3,2)
  const reset=await send({type:'reset'},1)
  const end=await days(4,1)
  if (upgrade){
    const oldRevision=end.revision
    await s.restart(binary)
    assert.equal((await state()).revision,oldRevision)
    assert.deepEqual(play(await state()),play(end))
  }
  for(const [snap,store,seq] of [
    [opening,1,1],[priced,1,2],[week,1,week.shops[0].seq],[paid,1,paid.shops[0].seq],
    [stores,1,single.shops[0].seq+1],[stores,2,1],[stores,2,2],[stores,2,3],
    [funded,1,funded.shops[0].seq],[funded,2,6],[funded,2,7],
    [cargo,1,cargo.shops[0].seq],[cargo,2,cargo.shops[1].seq],[reset,1,reset.shops[0].seq]
  ]){
    const seen=await preview(seq,store)
    assert.deepEqual(seen.shops,snap.shops,'snapshot at '+store+' / '+seq)
    assert.equal(seen.stage,snap.stage)
  }
  const toWeek=await s.json('/api/time?store=1&day=8')
  assert.deepEqual(toWeek.shops,week.shops)
  const stop=await time({store:2,seq:6})
  assert.deepEqual(play(stop),play(funded))
  await check()
  assert.deepEqual(play(await send({type:'move',to:1,items:[{sku:'apple',qty:1}]},2)),play(cargo))
  const beforeBranch=await time({store:1,seq:single.shops[0].seq})
  assert.deepEqual(play(beforeBranch),play(single))
  assert.equal((await s.get('/api/journal?store=2')).status,404)
  await check()
  assert.deepEqual(play(await send({type:'expand'})),play(stores))
  assert.deepEqual(play(await time({store:1,seq:week.shops[0].seq})),play(week))
  assert.equal((await state()).shops[0].withdrawn,0)
  assert.deepEqual(play(await send({type:'withdraw',amount:550})),play(paid))
  assert.deepEqual(play(await time({store:1,seq:2})),play(priced))
  assert.equal((await state()).shops[0].basket.items[0].price,45)
  await send(sell('1-1-0'))
  assert.deepEqual(play(await days(7)),play(week))
  await s.restart()
  assert.deepEqual(play(await time({timeline:1})),play(end))
  await check()
  console.log('Time OK. '+(upgrade?'Migrated old Windows save. ':'')+'Network, both sides of funding, procurement, inventory, wallet, lock, replay, SQL, CSV and CLI.')
}
await runTest(binary,c=>networkCase(c,false))
if(legacy)await runTest(legacy,c=>networkCase(c,true))

if(legacy)await runTest(legacy,async({s,state,days})=>{
  // Stop only a test child. Reopen with the old binary after an interrupted
  // schema migration, then finish the upgrade with the same database.
  await days(180)
  await days(180)
  const old=await state()
  await s.stop()
  const source=new DatabaseSync(s.database)
  assert.equal(source.prepare('PRAGMA user_version').get().user_version,2)
  assert.equal(source.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy,0)
  source.close()
  const child=spawn(path.resolve(binary),['--port','0','--db',s.database,'--web',path.join(root,'web')],
                    {windowsHide:true,stdio:['ignore','pipe','inherit']})
  const exit=once(child,'exit')
  let listening=false, bytes=0
  child.stdout.on('data',()=>{listening=true})
  try{
    const deadline=performance.now()+30000
    while(!listening && child.exitCode===null && performance.now()<deadline){
      bytes=statSync(s.database+'-wal',{throwIfNoEntry:false})?.size||0
      if(bytes>65536)break
      await yieldOnce()
    }
    assert(bytes>65536 && !listening,'Could not observe the pending migration')
  }finally{child.kill();await exit}
  const recovered=new DatabaseSync(s.database)
  assert.equal(recovered.prepare('PRAGMA user_version').get().user_version,2)
  assert.equal(recovered.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='moments'").get().n,0)
  recovered.close()
  await s.restart()
  assert.deepEqual(await state(),old)
  await s.restart(binary)
  assert.deepEqual(play(await state()),play(old))
  const result=await s.json('/api/time?store=1&day=176')
  assert.equal(result.shops[0].day,176)
  assert.equal(result.shops[0].slot,0)
  console.log('Migration OK. Interrupted WAL write, v2 recovery with old binary and successful v3 retry.')
})
