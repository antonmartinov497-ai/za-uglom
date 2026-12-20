// Optional integration harness. The game itself has no JS runtime dependency.
import {spawn} from 'node:child_process'
import {mkdir, mkdtemp, rm} from 'node:fs/promises'
import {once} from 'node:events'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))

export async function server(executable) {
  if (!executable) throw new Error('Pass the compiled server path as the first argument')
  const binary = path.resolve(executable)
  const base = path.dirname(binary)
  const temp = await mkdtemp(path.join(base,'shop-check-'))
  const database = path.join(temp,'тест игры','demo.sqlite')
  const servers = []
  async function startPeer() {
    const peer = await instance(binary,temp,database)
    servers.push(peer)
    return peer
  }
  async function close() {
    await Promise.all(servers.map(peer=>peer.stop()))
    // Only the fresh mkdtemp directory owned by this process.
    if (path.dirname(temp) !== base || !path.basename(temp).startsWith('shop-check-')) throw new Error('Invalid test path')
    await rm(temp,{recursive:true,force:true,maxRetries:3})
  }
  try {
    await mkdir(path.dirname(database))
    return Object.assign(await startPeer(),{startPeer,close})
  } catch(e) { await close(); throw e }
}

async function instance(binary,temp,database) {
  let child
  let url
  async function start() {
    child = spawn(binary, ['--port','0','--seed','4711','--db',database,'--web',path.join(root,'web')],
      {windowsHide:true, cwd:temp, stdio:['ignore','pipe','inherit']})
    url = await new Promise((resolve,reject) => {
      const timeout = setTimeout(()=>reject(new Error('Server did not start')),12000)
      const done = fn => value => { clearTimeout(timeout); fn(value) }
      child.once('error', done(reject))
      child.once('exit',done(code=>reject(new Error('Server exited: '+code))))
      let output = ''
      child.stdout.on('data', chunk => {
        output += chunk
        const address = output.match(/http:\/\/127\.0\.0\.1:\d+/)
        if (address) done(resolve)(address[0])
      })
    })
    for (let n=0; n<50; n++) {
      try { if ((await fetch(url+'/api/health')).ok) return } catch {}
      await new Promise(resolve=>setTimeout(resolve,30))
    }
    throw new Error('Server not ready')
  }
  async function stop() {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const closed = once(child,'exit')
      child.kill()
      await closed
    }
  }
  try { await start() } catch (e) { await stop(); throw e }
  return {
    database,
    get url() { return url },
    get: path => fetch(url+path),
    post(path, payload, key, headers={}) {
      return fetch(url+path,{
        method:'POST',
        headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{}),...headers},
        body:typeof payload === 'string'?payload:JSON.stringify(payload)
      })
    },
    async json(path='/api/state') {
      const r = await this.get(path)
      if (!r.ok) throw new Error('Request '+path+' returned '+r.status)
      return r.json()
    },
    async restart(replacement) {
      await stop()
      if (replacement) binary = path.resolve(replacement)
      await start()
    },
    stop
  }
}
