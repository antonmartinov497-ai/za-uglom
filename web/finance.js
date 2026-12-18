import {
  ui, cat, shop, icon, pixel, item, product, num, rub, pad, signed, mood, esc,
  api, problem, header, show, modal, options, empty, explain, moneyRow, result, checks, noun
} from './lib.js'

const auditButton = () => `<button class="btn green" data-do="audit">${icon('ShieldCheck')} Сверить итоги</button>`
const dayField = (id,name,value) => `<input type="number" min="1" max="${shop().day}" inputmode="numeric" name="${id}" aria-label="${name}" placeholder="${name}" value="${esc(value)}">`
const pager = (before,after) => `<div class="pager">
  <button class="btn small" data-do="log-prev" ${before?'':'disabled'} aria-label="Предыдущая страница">${icon('ChevronLeft',17)}</button>
  ${ui.log.cursors.length}
  <button class="btn small" data-do="log-next" data-before="${after||0}" ${after?'':'disabled'} aria-label="Следующая страница">${icon('ChevronRight',17)}</button>
</div>`

function caption(e) {
  const d = e.details
  if (d.guest != null) return cat().guests[d.guest]
  if (e.kind === 'upgrade') return cat().stages[d.stage-1]
  if (e.kind === 'rule') return d.rule.enabled ? `≤ ${d.rule.floor} → ${d.rule.target}` : 'Выключено'
  if (d.other) return ui.game.shops.find(b => b.id === d.other)?.name
  if (d.trigger) return 'По записи №' + d.trigger
  if (e.kind === 'withdraw') return 'В кошелёк'
  if (e.kind === 'opening') return 'Первый день'
  if (e.kind === 'reset' || e.kind === 'close') return 'Спрос'
  return d.reason || ''
}

function journalRow(e) {
  const movement = e.items.reduce((n,i) => n+i.delta,0)
  const str = e.items.map(i => product(i.sku).name + (i.qty ? ' × ' + i.qty : '')).join(', ')
  let body = str || e.details.reason || '—'
  if (e.kind === 'price') body = str + ' · ' + rub(e.details.oldPrice) + ' → ' + rub(e.items[0].price)
  if (e.kind === 'miss' || e.kind === 'blocked') body += ' · ' + e.details.reason
  if (e.kind === 'close') body = 'Обновление спроса'
  if (e.kind === 'reset') body = 'Все тренды → 100%'
  return `<tr class="tappable" data-do="receipt" data-seq="${e.seq}">
    <td class="seq"><button class="inline mono" aria-label="Открыть запись ${e.seq}">№${pad(e.seq,4)}</button></td>
    <td class="stamp">День ${num(e.day)}<small>${e.time}</small></td>
    <td class="kind"><b class="kind-${e.kind}">${cat().kinds[e.kind]}</b><small>${caption(e)}</small></td>
    <td class="description"><span>${body}</span></td>
    <td class="qty-delta ${mood(movement)}">${movement ? (movement>0?'+':'')+num(movement)+' шт.' : '—'}</td>
    <td class="amount"><b class="${mood(e.delta)}">${signed(e.delta)}</b><small>Итог ${rub(e.after)}</small></td>
    <td class="more">${icon('ChevronRight',17)}</td>
  </tr>`
}

let pageRequest = 0, debounce
const filters = () => {
  const {q,kind,sku,from,to,head} = ui.log
  return {store:shop().id,q:q.trim(),kind,sku,from,to,head}
}

async function list() {
  const target = document.querySelector('#receipt-rows')
  if (!target) return
  const serial = ++pageRequest
  const log = ui.log
  target.setAttribute('aria-busy','true')
  try {
    const data = await api('journal',{...filters(),before:log.cursors.at(-1)})
    if (serial !== pageRequest || !target.isConnected) return
    const {entries,totals:t,more,head} = data
    log.head = head
    const search = new URLSearchParams(Object.entries(filters()).filter(([,v]) => v !== ''))
    const download = document.querySelector('#csv')
    download.href = '/api/export.csv?' + search
    download.removeAttribute('aria-disabled')
    const page = pager(log.cursors.length > 1,more && entries.at(-1)?.seq)
    target.innerHTML = `<div class="journal-meta">
      <b>Записей · ${num(t.count)}</b>
      <span>Выручка <b class="good">${rub(t.revenue)}</b></span>
      <span>Расходы <b class="bad">${rub(t.purchases+t.investments)}</b></span>
      <span>Владельцу <b>${rub(t.withdrawn)}</b></span>
      <span>Касса <b>${signed(t.net)}</b></span>
      ${page}
    </div>${!entries.length ? empty('Таких записей пока нет','Измените фильтры или выберите другой период.') :
    `<table class="journal">
      <thead><tr><th>Номер</th><th>Смена</th><th>Операция</th><th>Подробности</th><th>Склад</th><th>Касса</th><th></th></tr></thead>
      <tbody>${entries.map(journalRow).join('')}</tbody></table>
      <div class="table-foot"><span>Все суммы относятся к полным чекам в выборке. Нажмите на запись для сверки.</span>${page}</div>`}`
  } catch (e) {
    if (target.isConnected && serial === pageRequest) target.innerHTML = empty(esc(e.message))
  } finally {
    if (serial === pageRequest) target.removeAttribute('aria-busy')
  }
}

export function resetLog(changes = {}) {
  clearTimeout(debounce)
  ++pageRequest
  ui.log = { q:'',kind:'',sku:'',from:'',to:'',cursors:[0],head:0,...changes }
}
export function logPage(direction, seq) {
  clearTimeout(debounce)
  if (direction === 'next' && seq) ui.log.cursors.push(seq)
  if (direction === 'prev' && ui.log.cursors.length > 1) ui.log.cursors.pop()
  list()
  window.scrollTo({top:0})
}

export function journalPage(root) {
  const q = ui.log
  root.innerHTML = header('Журнал',`<a id="csv" class="btn" aria-disabled="true" download>${icon('Download',18)} CSV</a>${auditButton()}`) + `
    <section class="card sheet">
      <div class="filters" id="journal-filter">
        <label class="search">${icon('Search',18)}<input name="q" type="search" maxlength="80" placeholder="№ чека, имя, товар" aria-label="Поиск операций" value="${esc(q.q)}"></label>
        <select name="kind" aria-label="Тип операции">${options([['','Все операции'],...Object.entries(cat().kinds)],q.kind)}</select>
        <select name="sku" aria-label="Товар">${options([['','Все товары'],...shop().stock.map(r => [r.sku,product(r.sku).name])],q.sku)}</select>
        <span class="days-range">${dayField('from','С дня',q.from)} — ${dayField('to','По день',q.to)}</span>
        <button class="icon-btn" data-do="clear-log" title="Сбросить фильтры" aria-label="Сбросить фильтры">${icon('FilterX')}</button>
      </div>
      <div id="receipt-rows" aria-live="polite"><div class="loading">Читаем журнал…</div></div>
    </section>`
  document.querySelector('#journal-filter').oninput = e => {
    q[e.target.name] = e.target.value
    q.head = 0
    q.cursors = [0]
    ++pageRequest
    document.querySelector('#csv').removeAttribute('href')
    document.querySelector('#csv').setAttribute('aria-disabled','true')
    clearTimeout(debounce)
    debounce = setTimeout(list,e.target.tagName === 'SELECT' ? 0 : 210)
  }
  list()
}

const toReceipt = (store,seq,title) => `<button class="link" data-do="receipt" data-store="${store}" data-seq="${seq}">${title} ${icon('ChevronRight',15)}</button>`
export async function receipt(seq, store = shop().id) {
  const b = ui.game.shops.find(b => b.id === store)
  const box = show(modal('Запись №'+pad(seq,4), '<div class="loading">Печатаем чек…</div>'))
  const pending = box.firstElementChild
  const e = await api('receipt',{store,seq})
  if (!pending.isConnected || !box.open) return
  const d = e.details
  const info = []
  if (d.order) info.push('Заказ №' + pad(d.order,4))
  if (d.discount) info.push('Без скидки ' + rub(e.delta+d.discount) + ' · уступили ' + rub(d.discount))
  if (d.budget && (d.discount || e.kind === 'miss')) info.push('Бюджет покупателя ' + rub(d.budget))
  if (d.reason) info.push(esc(d.reason))
  if (e.kind === 'opening') info.push(e.store===1?'Стартовые деньги и товарный запас. Это вклад в бизнес.':'Филиал открыт без начального капитала. Стартовый перевод проведён отдельно.')
  if (e.kind === 'price') info.push('Было '+rub(d.oldPrice)+', стало '+rub(e.items[0].price)+'. Текущая корзина сохраняет старую цену.')
  if (d.rule) info.push(d.rule.enabled ? `При остатке ≤ ${d.rule.floor} шт. пополняем до ${d.rule.target} шт.` : 'Автозаказ отключён.')
  if (d.trigger) info.push(toReceipt(store,d.trigger,'Причина · №'+pad(d.trigger,4)))
  if (d.otherSeq) info.push(toReceipt(d.other,d.otherSeq,'Парная запись · №'+pad(d.otherSeq,4)))
  if (e.kind === 'upgrade') info.push('Вложения в расширение учтены в расходах.')
  const priced = ['sale','auto','purchase','miss','blocked'].includes(e.kind)
  const items = e.items.map(i =>
    `<div class="receipt-line">
      ${item(i.sku,36)}<div><b>${product(i.sku).name}</b>
      <small>${i.qty ? num(i.qty)+' шт.' : ''}${priced?' × '+rub(i.price):''}</small></div>
      <div><b>${i.before} → ${i.after} шт.</b>
      <small>${priced?rub(i.qty*i.price):''}</small></div></div>`).join('')
  const trends = d.trends?.map(r =>
    moneyRow(product(r.sku).name + ' · ' + r.sold + ' шт.',r.from+'% → '+r.to+'%')).join('') || ''
  const body = `<div class="receipt-print">
    <div class="receipt-sub"><b>${b.name}</b> День ${num(e.day)} · ${e.time}</div>
    <div class="receipt-kind"><span>${cat().kinds[e.kind]}<small>${caption(e)}</small></span><b class="${mood(e.delta)}">${signed(e.delta)}</b></div>
    ${info.length?`<div class="hint-box">${info.join('<br>')}</div>`:''}
    ${items||trends?`<div class="receipt-items">${items}${trends}</div>`:''}
    <div class="bill-summary">
      ${moneyRow('Касса до',rub(e.before))}
      ${moneyRow('Изменение',signed(e.delta),mood(e.delta))}
      ${e.owner?moneyRow('В кошелёк',signed(e.owner)):''}
      ${moneyRow('Касса после',rub(e.after),'strong')}
    </div>
    <details class="fold digest"><summary>SHA-256 · ${e.hash.slice(0,12)}…</summary>
      <p>Запись</p><code>${e.hash}</code>
      <p>Предыдущая</p><code>${e.parent}</code></details>
    <div class="footer-actions noprint">
      <button class="btn" data-do="print" aria-label="Распечатать чек">${icon('Printer')}</button>
      <button class="btn green" data-do="rewind" data-seq="${e.seq}" data-store="${store}">${icon('History')} Машина времени</button>
    </div>
  </div>`
  show(modal('Запись №'+pad(e.seq,4),body,'ReceiptText'))
}

export async function reconcile(at, store = shop().id) {
  const branch = ui.game.shops.find(b => b.id === store)
  const back = !!at
  const title = back ? 'Машина времени' : 'Сверка итогов'
  const box = show(modal(title, '<div class="loading">Восстанавливаем кассу и склад по журналу…</div>'))
  const pending = box.firstElementChild
  const data = await api('audit',{store,seq:at||null})
  if (!pending.isConnected || !box.open) return
  const a = data.balances
  const total = Object.values(data.stock).reduce((n,i) => n+i,0)
  const body = `
    ${back ? `<div class="timeline">
      <label for="timeline">После записи <b>№${pad(at,4)}</b></label>
      <input id="timeline" type="range" min="1" max="${branch.seq}" value="${at}" step="1">
      <div class="footer-actions time-steps">
        <button class="btn" data-do="rewind" data-store="${store}" data-seq="${at-1}" ${at<=1?'disabled':''} aria-label="Назад на запись">${icon('ChevronLeft',18)}</button>
        ${toReceipt(store,at,'Открыть запись №'+pad(at,4))}
        <button class="btn" data-do="rewind" data-store="${store}" data-seq="${at+1}" ${at>=branch.seq?'disabled':''} aria-label="Вперёд на запись">${icon('ChevronRight',18)}</button>
      </div>
    </div>` : ''}
    <div class="audit-result ${data.ok?'':'failed'}">
      ${icon(data.ok?'ShieldCheck':'TriangleAlert',36)}
      <div><b>${data.ok ? back?'Цепочка цела':'Итоги сходятся' : 'Обнаружено расхождение'}</b>
      <p>${branch.name} · проверено записей ${num(data.verified)}</p></div>
    </div>
    ${!data.ok ? `<p class="bad">${esc(data.error)}</p>` : `
      ${back ? explain('Восстановлено состояние сразу после записи №'+pad(data.seq,4)+'. Текущая игра не изменится.','History') :
      explain('Пересчитали кассу и остатки по чекам. Сверили цены, скидки, автозаказы, переводы между точками и цепочку SHA-256 с сохранением.','CheckCheck')}
      <div class="bill-summary">
        ${moneyRow('В кассе',rub(a.cash),'strong')}
        ${moneyRow('Выручка',rub(a.revenue))}
        ${moneyRow('Закупки',rub(a.purchases))}
        ${moneyRow('Расширение',rub(a.investments))}
        ${moneyRow('Забрал владелец',rub(a.withdrawn))}
        ${moneyRow('На складе',num(total)+' шт.','strong')}
      </div>
      <div class="audit-stock">${Object.entries(data.stock).map(([sku,n]) =>
        `<div>${item(sku,27)}<span>${product(sku).name}</span><b>${num(n)}</b></div>`).join('')}</div>
      <code class="hash">SHA-256 · ${data.head}</code>
    `}
    ${back ? '' : `<button class="btn green big" data-do="close">Готово</button>`}`
  show(modal(title,body,back?'History':'Scale'))
  if (back) {
    const slider = box.querySelector('#timeline')
    slider.oninput = () => box.querySelector('.timeline b').textContent = '№' + pad(slider.value,4)
    slider.onchange = () => reconcile(slider.valueAsNumber,store).catch(problem)
  }
}

function graph(rows,from,to) {
  const first = Math.max(from,to-29)
  const byDay = new Map(rows.map(r => [r.day,r]))
  const data = Array.from({length:to-first+1},(_,n) =>
    byDay.get(first+n) || {day:first+n,revenue:0,spent:0,checks:0,missed:0,empty:true})
  const high = Math.max(...data.flatMap(r => [r.revenue,r.spent]),1)
  const index = data.findLastIndex(r => r.revenue || r.spent)
  const anchor = data[index < 0 ? 0 : index]
  const tip = r => r.empty ? `День ${r.day} · Пока нет операций` :
    `День ${r.day} · ${checks(r.checks)} · Выручка ${rub(r.revenue)} · Расходы ${rub(r.spent)}`
  return `<div class="plot">
    <div class="plot-legend"><span>Выручка</span><span>Расходы</span><b>${rub(high)}</b></div>
    <div class="bars">${data.map(r =>
      `<button type="button" class="bar ${r===anchor?'selected':''} ${r.empty?'no-sales':''}" data-label="${r.day}" aria-label="${tip(r)}" data-hint="${tip(r)}">
        <i style="height:${r.revenue*100/high}%"></i><i style="height:${r.spent*100/high}%"></i>
      </button>`
    ).join('')}</div>
    <div class="plot-ends"><span>День ${data[0].day}</span>${data.length>1?`<span>День ${data.at(-1).day}</span>`:''}</div>
    <p id="bar-tip">${tip(anchor)}</p>
  </div>`
}

async function refreshReport() {
  const target = document.querySelector('#numbers')
  const block = document.createElement('div')
  target.replaceChildren(block)
  block.innerHTML = '<div class="loading">Считаем итоги…</div>'
  try {
    const data = await api('report',{store:shop().id,...ui.period})
    if (!block.isConnected) return
    const t = data.totals, revenue = t.revenue, spent = t.purchases+t.investments
    const profit = result(t)
    const expected = data.opening+t.capital+t.transfers+profit-t.withdrawn
    const tiles = [[1,'Выручка',revenue,'good'],[2,'Расходы',spent,'bad'],[0,'Результат',profit,mood(profit)],[5,'Забрал владелец',t.withdrawn,'']]
    block.innerHTML = `<div class="report-tiles card">${tiles.map(([id,text,value,cls]) =>
      `<div>${pixel(id,42)}<span>${text}<b class="${cls}">${rub(value)}</b></span></div>`).join('')}</div>
      <div class="financial">
        <section class="card report-money">
          <h2>Касса · дни ${data.from}–${data.to}</h2>
          ${moneyRow('На начало',rub(data.opening))}
          ${t.capital ? moneyRow('Стартовый взнос',signed(t.capital)):''}
          ${moneyRow('Продажи',signed(t.revenue),'good')}
          ${moneyRow('Поставки и автозаказы',signed(-t.purchases),'bad')}
          ${moneyRow('Открытие точек',signed(-t.investments),'bad')}
          ${moneyRow('Переводы между точками',signed(t.transfers))}
          ${moneyRow('В личный кошелёк',signed(-t.withdrawn))}
          ${moneyRow('На конец',rub(data.closing),'strong')}
          <button data-do="period-log" class="link">${icon('ScrollText',17)} ${num(t.count)} ${noun(t.count,'запись','записи','записей')} за период ${icon('ArrowRight',17)}</button>
          ${expected!==data.closing?'<p class="bad">Итог не совпадает. Запустите сверку.</p>':''}
        </section>
        <section class="card report-chart"><h2>По дням</h2>
          ${data.to-data.from>=30?'<small>Последние 30 дней выбранного периода</small>':''}
          ${graph(data.byDay,data.from,data.to)}
          ${explain('Денежный результат равен выручке минус все закупки и расширения, включая ещё не проданные остатки. Взнос, переводы и снятия влияют только на кассу.')}
        </section>
      </div>
      <section class="card sheet breakdown">
        <div class="sheet-title"><h2>По товарам</h2><button class="link" data-do="demand">Как меняется спрос ${icon('ArrowRight',17)}</button></div>
        ${data.bySku.length ? `<div class="scroll"><table>
          <thead><tr><th>Товар</th><th>Продано</th><th>Выручка</th><th>Куплено</th><th>Закупки</th><th>Разница</th></tr></thead>
          <tbody>${data.bySku.map(r => `<tr>
            <td><button class="prod-name" data-do="log-sku" data-sku="${r.sku}" data-period="true">${item(r.sku,34)}${product(r.sku).name}</button></td>
            <td>${num(r.sold)} шт.</td><td>${rub(r.revenue)}</td><td>${num(r.bought)} шт.</td>
            <td>${rub(r.spent)}</td><td class="${mood(r.revenue-r.spent)}">${signed(r.revenue-r.spent)}</td>
          </tr>`).join('')}</tbody></table></div>` : empty('Ещё нет поставок или продаж')}
      </section>`
    for (const bar of block.querySelectorAll('.bar')) {
      const choose = () => {
        block.querySelector('#bar-tip').textContent = bar.dataset.hint
        block.querySelector('.bar.selected')?.classList.remove('selected')
        bar.classList.add('selected')
      }
      bar.onmouseenter = bar.onfocus = bar.onclick = choose
    }
  } catch (e) {
    if (block.isConnected) { block.innerHTML = empty('Проверьте период',esc(e.message)); problem(e) }
  }
}

export function reportPage(root) {
  const p = ui.period
  root.innerHTML = header('Отчёты',auditButton()) + `
    <form class="period">
      <div class="period-buttons">
        ${[[0,'Всё время'],[1,'Сегодня'],[7,'7 дней'],[30,'30 дней']].map(([n,label]) =>
          `<button type="button" class="btn small" data-span="${n}">${label}</button>`).join('')}
      </div>
      <span class="days-range">${dayField('from','С дня',p.from)} — ${dayField('to','По день',p.to)}</span>
      <button class="btn small" type="submit">Показать</button>
    </form>
    <div id="numbers"></div>`
  const form = root.querySelector('form')
  function refresh() {
    form.elements.from.value = p.from
    form.elements.to.value = p.to
    refreshReport()
  }
  for (const b of form.querySelectorAll('[data-span]')) b.onclick = () => {
    const span = +b.dataset.span
    p.from = span ? Math.max(1,shop().day-span+1) : ''
    p.to = span ? shop().day : ''
    refresh()
  }
  form.onsubmit = e => {
    e.preventDefault()
    p.from = form.elements.from.value
    p.to = form.elements.to.value
    refresh()
  }
  refresh()
}
