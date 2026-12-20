import {
  ui, cat, shop, icon, pixel, item, product, pad, rub, num, face, signed, esc, options,
  api, problem, show, modal, moneyRow, total, explain, wallet
} from './lib.js'

const units = s => s.stock.reduce((sum,r) => sum+r.qty,0)
const nameOf = id => id===1 ? 'У парка' : 'На набережной'
const stageOf = stage => cat().stages[stage-1]
const label = id => 'Партия №'+id
const stamp = s => `День ${num(s.day)} · ${s.time}`
const cashOf = state => state.shops.reduce((sum,b)=>sum+b.cash,0)
const walletOf = state => state.shops.reduce((sum,b)=>sum+b.withdrawn,0)
const sceneFor = (stage,s) => {
  const name = s.id===2?'river':stage===1?'kiosk':'shop'
  return '/art/'+name+(s.slot>=s.capacity*.75?'-night':'')+'.png'
}

function into(content) {
  const box=show(modal('Машина времени',content,'History'),true)
  box.classList.add('machine')
  return box
}

function shopSummary(s,selected) {
  return `<div class="time-place ${s.id===selected?'watching':''}">
    ${pixel(7,34)}<div><b>${nameOf(s.id)}</b>
    <small>${stamp(s)} · №${pad(s.seq,4)}</small></div>
    <strong>${rub(s.cash)}</strong></div>`
}

function compareRow(name,a,b){
  return `<div><span>${name}</span><span>${a}</span><b>${b}</b></div>`
}

function confirmTravel(target,back,go,selected) {
  const fork = target.timeline===ui.game.timeline && !!target.receipt
  const destination = fork?'Новая партия':label(target.id)
  const request = fork ? {revision:target.revision,store:target.store,seq:target.seq} :
    {revision:ui.game.revision,timeline:target.id}
  const before=ui.game
  const box = show(modal(fork?'Продолжить отсюда?':'Открыть партию №'+target.id+'?',`
    <div class="time-confirm">
      <p>${fork?
        'Восстановим все магазины на выбранный момент. Вернутся деньги, товары, цены, покупатели, правила закупок и спрос.':
        'Продолжите с последнего хода этой партии. Все изменения текущей игры сохранены.'}</p>
      <div class="time-diff">
        ${compareRow('',label(before.timeline),destination)}
        ${compareRow('Бизнес',stageOf(before.stage),stageOf(target.stage))}
        ${compareRow('Все кассы',rub(cashOf(before)),rub(cashOf(target)))}
        ${compareRow('Кошелёк',rub(wallet()),rub(fork?walletOf(target):target.wallet))}
      </div>
      <div>${target.shops.map(s=>shopSummary(s,selected)).join('')}</div>
      ${explain(label(before.timeline)+' останется в «Моих партиях». К ней можно вернуться в любой момент.','Layers')}
      <div class="footer-actions">
        <button class="btn" id="cancel-time">Назад</button>
        <button class="btn green big" id="apply-time">${icon(fork?'Rewind':'CirclePlay',20)} ${fork?'Откатить и играть':'Продолжить'}</button>
      </div>
    </div>`,fork?'Rewind':'Layers'))
  box.querySelector('#cancel-time').onclick = () => { if (!ui.busy) back() }
  box.querySelector('#apply-time').onclick = () => go(request,selected)
}

export async function parties(go,back) {
  const now=ui.game
  const box=show(modal('Мои партии','<div class="loading">Открываем сохранения…</div>','Layers'),true)
  const pending=box.firstElementChild
  let data
  try { data = await api('timelines',{revision:now.revision}) }
  catch(e) { if (pending.isConnected && box.open) failed(e); return }
  if (!pending.isConnected || !box.open || now!==ui.game) return
  show(modal('Мои партии',`
    <div class="party-list">
    ${data.timelines.map(t=>{
      const active=t.id===data.timeline
      return `<section class="party ${active?'active':''}">
        <div class="party-title"><h3>${label(t.id)}</h3>
          ${active?`<span class="time-tag">${icon('Check',15)} Открыта</span>`:
          `<button type="button" class="btn small yellow" data-open-party="${t.id}">Открыть ${icon('ChevronRight',15)}</button>`}
        </div>
        <p>${stageOf(t.stage)} · ${t.parent?'Из партии №'+t.parent:'Исходная история'}</p>
        ${t.shops.map(s=>shopSummary(s)).join('')}
        <div class="party-wallet">${pixel(5,24)} В кошельке ${rub(t.wallet)}</div>
      </section>`
    }).join('')}
    </div>
    ${explain('При откате создаётся новая партия. В каждой можно играть дальше, сохраняя свой прогресс.','History')}
    <button class="btn big" id="return-time">${icon('History')} В машину времени</button>`,'Layers'),true)
  box.querySelector('#return-time').onclick = () => back ? back() : machine(go)
  for(const btn of box.querySelectorAll('[data-open-party]')) {
    btn.onclick = () => {
      const t = data.timelines.find(t=>t.id===Number(btn.dataset.openParty))
      confirmTravel(t,()=>parties(go,back),go,shop().id)
    }
  }
}

function failed(error) {
  if (error.code==='STALE') {
    const box=into(`${explain('В другой вкладке изменили игру. Обновите данные и выберите момент заново.','RefreshCw')}
      <button class="btn big green" id="refresh-time">Обновить игру</button>`)
    box.querySelector('#refresh-time').onclick=()=>location.reload()
  } else {
    into('<p>Не удалось открыть выбранное сохранение.</p><button class="btn big" data-do="close">Закрыть</button>')
    problem(error)
  }
}

function postcard(data,s) {
  const info=(id,desc,value)=>`<div>${pixel(id,33)}<div><small>${desc}</small><b>${value}</b></div></div>`
  return `<div class="past-scene">
      <img src="${sceneFor(data.stage,s)}" alt="">
      <strong>${stamp(s)}</strong>
      <span>${data.stage===1?'Ларёк':'Магазин'} «${s.name}»</span>
    </div>
    <div class="past-metrics">
      ${info(0,'В кассе',rub(s.cash))}
      ${info(3,'На полках',num(units(s))+' шт.')}
      ${info(5,'В кошельке',rub(walletOf(data)))}
    </div>`
}

function recordDetails(data,s) {
  const others = data.shops.filter(b=>b.id!==s.id)
  const current = s.basket
  return `<details class="fold time-details">
    <summary>Товары, спрос и ${others.length?'обе точки':'итоги'}</summary>
    <div class="time-next">
      ${face(current.guest,44)}
      <div><small>Следующий покупатель</small><b>${cat().guests[current.guest]}</b></div>
      <strong>${rub(total(current.items))}</strong>
    </div>
    <p>${current.items.map(i=>esc(product(i.sku).name)+' × '+i.qty+' по '+rub(i.price)).join(', ')}</p>
    <div class="bill-summary">
      ${moneyRow('Выручка',rub(s.revenue))}
      ${moneyRow('Закупки',rub(s.purchases))}
      ${moneyRow('Расширение',rub(s.investments))}
      ${moneyRow('Снято в этой точке',rub(s.withdrawn))}
    </div>
    <div class="prior-stock"><div><b>Товар</b><b>Шт.</b><b>Цена</b><b>Спрос</b></div>
      ${s.stock.map(i=>`<div>
        <span>${item(i.sku,25)} ${product(i.sku).name}
          ${i.rule.enabled?`<small>${icon('Zap',12)} ${i.rule.floor} → ${i.rule.target}</small>`:''}</span>
        <span>${num(i.qty)}</span><span>${rub(i.price)}</span><span>${i.trend}%</span></div>`).join('')}
    </div>
    ${others.length?data.shops.map(b=>shopSummary(b,s.id)).join(''):''}
    <code class="hash">SHA-256 · ${s.head}</code>
  </details>`
}

function explanation(data,active) {
  if(data.decision==='archive')
    return 'В старой версии для этих записей неизвестен порядок ходов. Доступен конец группы. Соседние ходы можно выбрать стрелками.'
  const pieces=[]
  if(data.first!==data.last)
    pieces.push(`Записи №${data.first}–${data.last} связаны. Возврат после №${data.last}.`)
  if(data.stage===3 || active.stage===3){
    const here=active.shops.find(s=>s.id===data.store)
    if(data.stage<3) pieces.push('В этот момент филиал ещё не открыт.')
    else if(!data.current && data.last===here.seq)
      pieces.push('После этого хода изменения были только в другой точке. Откатятся оба магазина.')
    else pieces.push('Обе точки вернутся вместе.')
  }
  if(data.current) pieces.push(active.moment===1?'Пока это первый ход. История появится после первых действий.':'Это последний ход. Выберите более ранний момент.')
  else if(!pieces.length) pieces.push('Продолжите в новой партии. Исходная останется в «Моих партиях».')
  return pieces.join(' ')
}

export function machine(go, store=shop().id, seq=0) {
  const game=ui.game, branch=game.shops.find(b=>b.id===store)
  if(!branch) return
  const revision=game.revision
  const box=into(`<div class="time-browser">
    <div class="time-top">
      <b>${label(game.timeline)}</b>
      ${game.shops.length>1?`<select aria-label="Точка отсчёта" id="time-store">
        ${options(game.shops.map(b=>[b.id,b.name]),store)}</select>`:''}
      ${game.moment!==1?`<button class="link" id="time-opening" title="Открытие ларька в первый день">${icon('Flag',16)} К началу игры</button>`:''}
      <button class="link" id="time-parties">${icon('Layers',17)} Мои партии</button>
    </div>
    <div id="past" class="past"><div class="loading">Восстанавливаем смену…</div></div>
    <div class="time-nav">
      <div class="time-fields">
        <label>День <input id="time-day" aria-label="К началу дня" type="number" inputmode="numeric" min="1" max="${branch.day}" value="${branch.day}" required></label>
        <button id="time-start" class="link">${icon('RotateCcw',15)} К началу дня</button>
        <label>Запись <input id="time-seq" aria-label="Номер записи" type="number" inputmode="numeric" min="1" max="${branch.seq}" value="${seq||branch.seq}" required></label>
      </div>
      <input id="timeline" aria-label="Запись в журнале" type="range" min="1" max="${branch.seq}" value="${seq||branch.seq}" step="1">
      <div class="time-steps">
        <button class="btn small" id="time-prev" disabled aria-label="Назад на ход">${icon('ChevronLeft',19)}</button>
        <button class="link" id="time-receipt" disabled>Запись №${pad(seq||branch.seq,4)}</button>
        <button class="btn small" id="time-next" disabled aria-label="Вперёд на ход">${icon('ChevronRight',19)}</button>
      </div>
    </div>
    <div id="time-comment" aria-live="polite"></div>
    <button class="btn big green" id="time-continue" disabled>${icon('Rewind',21)} Продолжить отсюда</button>
    <div id="time-detail"></div>
  </div>`)
  const el=id=>box.querySelector('#'+id)
  const scope=box.querySelector('.time-browser')
  const day=el('time-day'),step=el('time-seq'),slider=el('timeline')
  const prev=el('time-prev'),next=el('time-next'),commit=el('time-continue'),receipt=el('time-receipt')
  let selected, generation=0, timer
  function disable(){
    clearTimeout(timer)
    generation++
    selected=null
    commit.disabled=prev.disabled=next.disabled=receipt.disabled=true
    el('past').setAttribute('aria-busy','true')
    el('time-detail').replaceChildren()
  }
  async function pick(params) {
    if(!scope.isConnected || !box.open || ui.busy) return
    disable()
    const id=generation
    el('time-comment').textContent='Восстанавливаем смену…'
    try {
      const data=await api('time',{store,revision,...params})
      if(id!==generation || !scope.isConnected || !box.open || ui.game!==game)return
      const s=data.shops.find(s=>s.id===store)
      const e=data.receipt
      selected=data
      slider.value=step.value=data.seq
      fillTrack()
      day.value=s.day
      el('past').innerHTML=postcard(data,s)
      el('past').removeAttribute('aria-busy')
      const detail=e.delta?' · '+signed(e.delta):''
      receipt.textContent=`№${pad(e.seq,4)} · ${cat().kinds[e.kind]}${detail}`
      receipt.dataset.do='receipt'
      receipt.dataset.store=store
      receipt.dataset.seq=e.seq
      receipt.disabled=false
      el('time-comment').innerHTML=explain(explanation(data,game),'Info')
      el('time-detail').innerHTML=recordDetails(data,s)
      prev.disabled=data.first<=1
      next.disabled=data.last>=branch.seq
      commit.disabled=data.current
      commit.innerHTML=data.current?`${icon('Check',20)} Текущий момент`:`${icon('Rewind',20)} Продолжить отсюда`
    } catch (e) {
      if(id===generation && scope.isConnected && box.open) failed(e)
    }
  }
  function fillTrack(){
    const at = branch.seq > 1 ? (slider.valueAsNumber-1)/(branch.seq-1) : 1
    slider.style.setProperty('--at',(at*100)+'%')
  }
  function change(input){
    disable()
    if(!input.validity.valid){
      el('time-comment').textContent=`Введите целое число от 1 до ${input.max}.`
      return
    }
    const byDay=input===day
    const n=input.valueAsNumber
    if(!byDay) { slider.value=step.value=n; fillTrack() }
    const params=byDay?{day:n}:{seq:n}
    el('time-comment').textContent=byDay?'Начало дня '+n:'Запись №'+pad(n,4)
    timer=setTimeout(()=>pick(params),input===slider?95:520)
  }
  for(const input of [step,day,slider]){
    input.oninput=()=>change(input)
    input.onkeydown=e=>{
      if(e.key==='Enter'){
        e.preventDefault()
        if(input.reportValidity()) pick(input===day?{day:input.valueAsNumber}:{seq:input.valueAsNumber})
      }
    }
  }
  fillTrack()
  slider.onchange=()=>pick({seq:slider.valueAsNumber})
  el('time-start').onclick=()=>{if(day.reportValidity())pick({day:day.valueAsNumber})}
  if(el('time-opening')) el('time-opening').onclick=()=>store===1 ? pick({seq:1}) : machine(go,1,1)
  prev.onclick=()=>{if(selected)pick({seq:selected.first-1})}
  next.onclick=()=>{if(selected)pick({seq:selected.last+1})}
  const restore=()=>machine(go,store,selected?.seq || seq)
  el('time-parties').onclick=()=>parties(go,restore)
  if(el('time-store'))el('time-store').onchange=e=>machine(go,Number(e.target.value))
  commit.onclick=()=>{
    if(!selected || selected.current || ui.busy) return
    confirmTravel(selected,restore,go,store)
  }
  return pick({seq:seq||branch.seq})
}
