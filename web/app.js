import {
  ui, api, shop, icon, product, pad, rub, times, dialog, notify, problem
} from './lib.js'
import {tabs,bar,counter} from './counter.js'
import {stockPage,demand,confirmReset} from './stock.js'
import {journalPage,logPage,resetLog,receipt,reconcile,reportPage} from './finance.js'
import {growth} from './growth.js'
import * as panels from './dialogs.js'
import {celebrate,sound} from './fx.js'

const main = document.querySelector('#content')
const topBar = document.querySelector('#bar')
const outlet = document.querySelector('#notifications')
const tab = () => tabs.find(([name]) => location.hash === '#'+name)?.[0] || 'counter'
let lastCustomer = 0

function render() {
  ui.tab = tab()
  topBar.innerHTML = bar()
  if (ui.tab === 'counter') main.innerHTML = counter()
  if (ui.tab === 'stock') stockPage(main)
  if (ui.tab === 'journal') journalPage(main)
  if (ui.tab === 'report') reportPage(main)
  if (ui.tab === 'growth') main.innerHTML = growth()
  document.title = tabs.find(([name]) => name === ui.tab)[2] + ' · За углом'
  fitFigures()
}

function fitFigures() {
  for (const b of document.querySelectorAll('.metric b, .wallet span:not(.sprite), .report-tiles b')) {
    b.style.removeProperty('font-size')
    const container = b.closest('.metric') || b.closest('.wallet') || b.parentElement
    let size = parseInt(getComputedStyle(b).fontSize)
    while (size > 11 && container.scrollWidth > container.clientWidth) b.style.fontSize = --size + 'px'
  }
}
window.addEventListener('resize', fitFigures)
document.fonts.ready.then(fitFigures)

function navigate(where) {
  dialog().close()
  if (tab() === where) { render(); window.scrollTo({top:0}) }
  else location.hash = where
}
window.addEventListener('hashchange', () => {
  outlet.replaceChildren()
  dialog().close()
  if (ui.game) render()
  window.scrollTo({top:0})
})

async function load() {
  const state = await api('state')
  if (ui.game && state.revision < ui.game.revision) return
  if (ui.game && state.revision !== ui.game.revision) {
    // Keep filters but discard the frozen journal cursor on the next visit.
    resetLog({...ui.log,head:0,cursors:[0]})
  }
  ui.game = state
  ui.store = shop().id
}

const goReceipt = (seq, store = shop().id) =>
  `<button data-do="receipt" data-store="${store}" data-seq="${seq}">Чек №${pad(seq,4)}</button>`

function feedback(action,r,seq,forecast) {
  if (action.type === 'simulate') return panels.runSummary(r,forecast)
  if (action.type === 'expand') {
    const branch = ui.game.stage === 3
    notify(branch ? 'Открыта вторая точка на набережной!' : 'Магазин открыт. Пора заказать новые товары!', 'ok',
      branch ? '<button data-do="branch">Моя сеть</button>' : '<button data-do="supply">Поставка</button>')
    return
  }
  const a = r.restocks
  const dest = ui.game.shops.find(b => b.id === a.store)
  const prefix = action.type === 'transfer' && dest ? `Перевод в «${dest.name}» принят. ` :
    action.type === 'move' ? 'Товар перемещён. ' : ''
  if (r.blocked) {
    const paid = a.count ? `Закуплено на ${rub(a.spent)}. ` : ''
    notify(prefix + paid + 'Не хватило денег на автозаказ ' + times(r.blocked) + '.', 'error',
      `<button data-do="blocked-log" data-store="${a.store}">Журнал</button>`)
  } else if (a.count) {
    const message = a.count === 1 ? `Автозаказ · ${product(a.lastSku).name} +${a.units} шт. за ${rub(a.spent)}` :
      `Автозаказы · ${a.count} на ${rub(a.spent)}`
    notify(prefix + message,'ok',goReceipt(a.lastSeq,a.store))
  } else {
    const message = {
      sell:'Продано на '+rub(r.revenue),bargain:'Со скидкой · '+rub(r.revenue),skip:'Покупатель ушёл без покупки.',
      purchase:'Поставка принята · '+rub(r.purchases),withdraw:'В кошельке ещё '+rub(r.withdrawn),
      price:'Цена обновлена для следующих покупателей.',rule:'Правило сохранено.',
      reset:'Тренды спроса вернулись к 100%.',transfer:'Деньги переведены.',move:'Товар перемещён.'
    }[action.type]
    notify(message+(r.days?' День закрыт.':''),'ok',goReceipt(seq))
  }
}

async function run(action, {revision=ui.game.revision,forecast}={}) {
  const visit = ['sell','skip','bargain'].includes(action.type)
  if (ui.busy || (visit && performance.now()-lastCustomer < 350)) return
  if (visit) lastCustomer = performance.now()
  const store = shop().id
  const previous = main.querySelector('.street')
  if (previous) for (const el of previous.querySelectorAll('.guest')) el.dataset.x = el.offsetLeft
  const seq = shop().seq + 1
  const key = crypto.randomUUID()
  const box = dialog()
  const err = box.querySelector('#form-error')
  if (err) err.textContent = ''
  ui.busy = true
  document.body.classList.add('busy')
  if (box.open) box.setAttribute('aria-busy','true')
  try {
    const response = await api('command',{}, {store,revision,action},key)
    await load()
    box.close()
    if (action.type === 'expand' && ui.game.stage === 3) setStore(2)
    if (action.type === 'expand') history.replaceState(null,'','#counter')
    render()
    if (action.type === 'expand') window.scrollTo({top:0})
    sound(action.type)
    if (previous || action.type === 'expand') celebrate(action,response.run,previous)
    feedback(action,response.run,seq,forecast)
  } catch (error) {
    sound('error')
    if (['STALE','OLD_BASKET','OFFLINE'].includes(error.code)) {
      box.close()
      try { await load(); render() } catch { /* leave current view until reconnection */ }
    }
    problem(error)
  } finally {
    ui.busy = false
    document.body.classList.remove('busy')
    box.removeAttribute('aria-busy')
  }
}

function setStore(id) {
  ui.store = id
  localStorage.setItem('counter',String(id))
  resetLog()
  ui.period = {from:'',to:''}
  ui.stock = {term:'',category:'',status:'',sort:'catalog'}
}
function openLog(changes) {
  resetLog(changes)
  navigate('journal')
}

async function dispatch(button) {
  const {do:cmd,sku,seq,store,id,period,before} = button.dataset
  if (['counter','stock','journal','report','growth'].includes(cmd)) { navigate(cmd); return }
  switch (cmd) {
    case 'sell': case 'bargain': case 'skip': return run({type:cmd,basket:shop().basket.id})
    case 'supply': return panels.supply(run,sku)
    case 'short': return panels.supply(run,null,true)
    case 'sku': return panels.editItem(run,sku)
    case 'rule': return panels.ruleForm(run,sku)
    case 'wallet': return panels.walletForm(run)
    case 'simulate': return panels.simulate(run)
    case 'help': return panels.help()
    case 'cat': sound('cat'); return panels.catHint()
    case 'sound':
      ui.sound = !ui.sound
      localStorage.setItem('sound',ui.sound?'on':'off')
      topBar.innerHTML = bar()
      fitFigures()
      sound('tick')
      return
    case 'clear-stock':
      ui.stock = {term:'',category:'',status:'',sort:'catalog'}
      return stockPage(main)
    case 'demand': return demand()
    case 'confirm-reset': return confirmReset(run)
    case 'expand': return panels.expandForm(run)
    case 'branch': return panels.branches(run)
    case 'move': return panels.supply(run,null,false,true)
    case 'switch': setStore(+id); return navigate('counter')
    case 'log-sku': return openLog({sku,...(period?ui.period:{})})
    case 'period-log': return openLog(ui.period)
    case 'blocked-log':
      if (store && +store !== shop().id) setStore(+store)
      return openLog({kind:'blocked'})
    case 'clear-log': return openLog()
    case 'log-prev': return logPage('prev')
    case 'log-next': return logPage('next',+before)
    case 'receipt': return receipt(+seq, +store || shop().id)
    case 'rewind': return reconcile(+seq,+store || shop().id)
    case 'audit': return reconcile()
    case 'print': return window.print()
    case 'close': return dialog().close()
  }
}

document.addEventListener('click', e => {
  if (ui.busy || !ui.game) return
  const button = e.target.closest('[data-do],[data-step]')
  if (!button || button.disabled) return
  if (button.dataset.step) {
    const input = button.parentElement.querySelector('input')
    input.value = Math.max(0,Math.min(+input.max,Number(input.value)+Number(button.dataset.step)))
    input.dispatchEvent(new Event('input',{bubbles:true}))
  } else {
    if (outlet.contains(button)) outlet.innerHTML = ''
    dispatch(button).catch(problem)
  }
})
dialog().addEventListener('click', e => {
  if (e.target !== dialog() || ui.busy) return
  const b = dialog().getBoundingClientRect()
  if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dialog().close()
})
dialog().addEventListener('cancel',e => { if (ui.busy) e.preventDefault() })
window.addEventListener('keydown', e => {
  if (dialog().open || ui.tab !== 'counter' || !ui.game || e.altKey || e.ctrlKey || e.metaKey) return
  if (e.code === 'Space' && !e.target.closest('button,a,input,select,textarea')) {
    e.preventDefault()
    if (!e.repeat) document.querySelector('[data-do=sell]')?.click()
  }
})

// When returning to an idle tab, refresh it. Never silently rebase an open form.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || dialog().open || ui.busy || !ui.game) return
  const old = ui.game.revision
  try {
    const latest = await api('state')
    if (latest.revision > old && !dialog().open && !ui.busy && old === ui.game.revision) {
      ui.game = latest
      resetLog()
      render()
    }
  } catch (e) { problem(e) }
})

try {
  await load()
  render()
} catch (error) {
  console.error(error)
  main.innerHTML = `<div class="card empty">${icon('Store',36)}<strong>Касса не отвечает</strong>
    <p>Проверьте, запущена ли игра.</p><a class="btn" href="/">Подключиться снова</a></div>`
}
