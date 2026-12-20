import {
  ui, cat, shop, row, product, icon, pixel, item, short, cost, result, wallet, rub, num,
  days, checks, signed, mood, policy, explain, moneyRow, modal, field, show, dialog, submit,
  batchQty, api, problem, target, required, ready, link
} from './lib.js'

function form(title, symbol, content, wide = false) {
  return show(modal(title, `<form id="action-form">${content}</form>`, symbol), wide).querySelector('form')
}

export function supply(run, sku, fill = false, moving = false) {
  const s = shop()
  const dest = ui.game.shops.find(x => x.id !== s.id)
  const missing = short()
  const list = s.stock.map(r => {
    const p = product(r.sku)
    const needed = missing.find(i => i.sku === r.sku)?.qty || 0
    const initial = fill ? needed : sku ? (sku === r.sku ? Math.max(1, needed) : 0) : 0
    const limit = moving ? Math.min(r.qty,cat().maxQty) : cat().maxQty
    return `<div class="order-stock">
      ${item(r.sku,38)}<div><b>${p.name}</b><small>В наличии · ${num(r.qty)} шт.</small></div>
      <span class="unit">${moving ? '→ ' + num(dest.stock.find(i => i.sku === r.sku).qty) + ' шт.' : rub(p.buy) + ' / шт.'}</span>
      ${batchQty(r.sku,initial,limit,p.name)}
    </div>`
  }).join('')
  const f = form(moving ? 'Переместить товар' : 'Поставка', moving ? 'ArrowLeftRight' : 'Truck', `
    <div class="supply-meta">
      <b>${s.name} ${moving ? '→ ' + dest.name : '· в кассе ' + rub(s.cash)}</b>
      ${moving ? '' : '<button type="button" class="link" id="fill">До 12 шт. на полке</button>'}
    </div>
    <div class="supply-list">${list}</div>
    <div class="bill-summary" id="summary"></div>
    ${explain(moving
      ? 'Перемещение бесплатно. На исходной точке после отгрузки может сработать автозаказ.'
      : 'Партия поступит сразу. Если денег не хватает, поставщик отклонит весь заказ без списания.')}
    ${submit('Принять поставку',moving ? 'ArrowRightLeft' : 'Truck')}
  `, true)
  const inputs = Array.from(f.querySelectorAll('input'))
  function update() {
    const items = inputs.filter(i => i.valueAsNumber > 0).map(i => ({sku:i.name,qty:i.valueAsNumber}))
    const amount = moving ? 0 : cost(items)
    const count = items.reduce((sum,i) => sum + i.qty, 0)
    const valid = inputs.every(i => i.validity.valid)
    const message = !valid ? 'Проверьте количество' : amount > s.cash ? 'Не хватает ' + rub(amount - s.cash) : ''
    f.querySelector('#summary').innerHTML = moneyRow('Всего товаров', num(count) + ' шт.') +
      (moving ? '' : moneyRow('Останется в кассе', rub(s.cash - amount), amount > s.cash ? 'bad' : '')) +
      (message ? `<p class="bad">${message}</p>` : '')
    const button = f.querySelector('[type=submit]')
    button.disabled = !items.length || !!message
    button.querySelector('span').textContent = moving ? 'Переместить товар' : 'Принять за ' + rub(amount)
    return items
  }
  f.querySelector('#fill')?.addEventListener('click', () => {
    for (const i of inputs) i.value = Math.max(0,12 - row(i.name).qty)
    update()
  })
  f.addEventListener('input', update)
  f.onsubmit = e => {
    e.preventDefault()
    const items = update()
    if (items.length) run(moving ? {type:'move',to:dest.id,items} : {type:'purchase',items})
  }
  update()
  if (sku) f.elements.namedItem(sku)?.closest('.order-stock')?.scrollIntoView({block:'nearest'})
}

export function editItem(run, sku) {
  const r = row(sku), p = product(sku)
  const rule = r.rule.enabled ? `${r.rule.floor} → ${r.rule.target} шт.` : 'Выключен'
  const f = form(p.name, '', `
    <div class="item-info">${item(sku,78)}
      <div>${moneyRow('На полке',num(r.qty)+' шт.')}${moneyRow('Закупка',rub(p.buy))}
      ${moneyRow('Обычная цена',rub(p.recommended))}</div>
    </div>
    <div class="pair">
      ${field('Цена продажи, ₽', `<input type="number" name="price" value="${r.price}" min="${p.buy}" max="${p.recommended*3}" required inputmode="numeric">`)}
      <div class="price-margin"></div>
    </div>
    ${explain('От ' + rub(p.buy) + ' до ' + rub(p.recommended * 3) + '. Чем выше цена, тем ниже спрос. Дорогая корзина может превысить бюджет покупателя. Текущий заказ останется по старой цене.')}
    ${submit('Сохранить цену','Tag')}
    <div class="simple-list">
      <button type="button" data-do="rule" data-sku="${sku}">${icon('Zap',18)} Автозаказ <b>${rule}</b> ${icon('ChevronRight',18)}</button>
      <button type="button" data-do="supply" data-sku="${sku}">${icon('Truck',18)} Заказать партию <b>${rub(p.buy)} / шт.</b> ${icon('ChevronRight',18)}</button>
      <button type="button" data-do="log-sku" data-sku="${sku}">${icon('History',18)} Движение товара <b></b> ${icon('ChevronRight',18)}</button>
    </div>
  `)
  const input = f.elements.price
  function update() {
    const next = input.valueAsNumber
    const factor = Math.min(155,Math.max(35,Math.round(100*p.recommended/next)))
    const other = shop().stock.filter(i => i.sku !== sku).reduce((n,i) => n+i.weight,0)
    const weight = p.popularity * r.trend * factor
    f.querySelector('.price-margin').innerHTML = input.validity.valid
      ? `<small>Наценка · ${rub(next-p.buy)}</small><b>Выбор · ${(weight*100/(weight+other)).toFixed(1).replace('.',',')}%</b>` : ''
    f.querySelector('[type=submit]').disabled = !input.validity.valid || next === r.price
  }
  input.oninput = update
  update()
  f.onsubmit = e => { e.preventDefault(); run({type:'price',sku,price:input.valueAsNumber}) }
}

function thresholds(rule) {
  return `<div class="pair">
    ${field('Если осталось ≤',`<input type="number" name="floor" required inputmode="numeric" min="0" max="${cat().maxTarget-1}" value="${rule.floor}">`)}
    ${field('Пополнить до',`<input type="number" name="target" required inputmode="numeric" min="1" max="${cat().maxTarget}" value="${rule.target}">`)}
  </div>`
}
const readThresholds = f => [f.elements.namedItem('floor').valueAsNumber, f.elements.namedItem('target').valueAsNumber]
const suggested = { enabled:true, floor:3, target:12 }

export function ruleForm(run, sku) {
  const s = shop(), chosen = sku ? row(sku) : null
  const initial = chosen?.rule || s.stock.find(r => r.rule.enabled)?.rule || suggested
  const f = form('Автозаказ', 'Zap', `
    <div class="rule-pick"><b>Товары</b><button class="link" type="button" id="all-skus">Выбрать все</button></div>
    <div class="options-grid">${s.stock.map(r => `<label>
      <input type="checkbox" name="skus" value="${r.sku}" ${!sku || r.sku === sku ? 'checked' : ''}>
      ${item(r.sku,30)}<span>${product(r.sku).name}<small>${r.rule.enabled ? '≤ '+r.rule.floor+' → '+r.rule.target : 'Выкл.'}</small></span>
    </label>`).join('')}</div>
    ${thresholds(initial)}
    <div class="hint-box" id="rule-example"></div>
    ${explain('Проверка сразу после сохранения, затем после каждой продажи, отгрузки и входящего перевода. Если на партию не хватит денег, отказ попадёт в журнал.')}
    <div class="footer-actions">
      <button type="button" id="disable-rule" class="btn">Отключить</button>
      ${submit('Включить правило','Zap')}
    </div>
  `, true)
  const boxes = Array.from(f.querySelectorAll('[name=skus]'))
  const selected = () => boxes.filter(i => i.checked).map(i => i.value)
  function update() {
    const [floor,target] = readThresholds(f)
    const skus = selected()
    const batch = skus.map(row).filter(r => r.qty <= floor).map(r => ({sku:r.sku, qty:target-r.qty}))
    const ok = floor < target && f.elements.namedItem('floor').validity.valid && f.elements.namedItem('target').validity.valid
    f.querySelector('#rule-example').textContent = !skus.length ? 'Отметьте хотя бы один товар.' :
      !ok ? 'Целевой запас должен быть больше порога и не выше 500 шт.' :
      batch.length ? `Сейчас под правило попадает ${batch.length} из ${skus.length}. На все партии нужно ${rub(cost(batch))}. В кассе ${rub(s.cash)}.` :
      `Когда останется ${floor} шт., поставщик привезёт ещё ${target-floor} шт. Сейчас поставка не нужна.`
    f.querySelector('[type=submit]').disabled = !ok || !skus.length
    f.querySelector('#disable-rule').disabled = !skus.some(id => row(id).rule.enabled)
    f.querySelector('#all-skus').textContent = skus.length === boxes.length ? 'Снять выбор' : 'Выбрать все'
  }
  f.querySelector('#all-skus').onclick = () => {
    const value = selected().length !== boxes.length
    boxes.forEach(b => b.checked = value)
    update()
  }
  f.querySelector('#disable-rule').onclick = () => run({type:'rule',policy:policy(selected(), false,initial.floor,initial.target)})
  f.oninput = update
  f.onsubmit = e => { e.preventDefault(); run({type:'rule',policy:policy(selected(),true,...readThresholds(f))}) }
  update()
}

export function walletForm(run) {
  const s = shop()
  const f = form('Мой кошелёк','',`
    <div class="wallet-hero">${pixel(5,68)}<div><small>Забрано со всех точек</small><strong>${rub(wallet())}</strong></div></div>
    <div class="bill-summary">
      ${moneyRow('Результат · '+s.name,rub(result(s)))}
      ${moneyRow('Уже забрано здесь',rub(s.withdrawn))}
      ${moneyRow('В кассе',rub(s.cash))}
      ${moneyRow('Можно забрать',rub(s.available),'good')}
    </div>
    ${explain('Доступен положительный результат за всё время за вычетом прошлых снятий, в пределах кассы. Стартовый взнос и переводы дохода не дают.')}
    ${s.available ? `<div class="money-input">
      ${field('Сумма, ₽',`<input name="amount" inputmode="numeric" type="number" min="1" max="${Math.min(s.available,1e9)}" value="${Math.min(s.available,100)}" required>`)}
      <button type="button" class="btn" data-pct="0.5">½</button>
      <button type="button" class="btn" data-pct="1">Всё</button>
    </div><div class="after"></div>${submit('Забрать в кошелёк','Wallet')}` :
      `<div class="hint-box">${s.cash===0 ? 'Касса пуста.' : 'Сначала заработайте на продажах.'} Снятия уменьшают кассу, но не входят в расходы.</div>`}
    ${link('report','Как посчитан результат')}
  `)
  if (!s.available) return
  const input = f.elements.amount
  function update() {
    f.querySelector('[type=submit]').disabled = !input.validity.valid
    f.querySelector('.after').innerHTML = input.validity.valid ? moneyRow('В кассе останется',rub(s.cash-input.valueAsNumber)) : ''
  }
  f.querySelectorAll('[data-pct]').forEach(b => b.onclick = () => {
    input.value = Math.min(1e9,Math.max(1,Math.floor(s.available * Number(b.dataset.pct))))
    update()
  })
  input.oninput = update
  f.onsubmit = e => { e.preventDefault(); run({type:'withdraw',amount:input.valueAsNumber}) }
  update()
}

function comparison(data, plan) {
  const a = data.current, b = data.proposed
  const rows = [
    ['Чеки',num(a.checks),num(b.checks)],
    ['Ушли без покупки',num(a.missed),num(b.missed)],
    ...(a.overBudget || b.overBudget ? [['Из-за цены',num(a.overBudget),num(b.overBudget)]] : []),
    ['Автозаказы',num(a.automated),num(b.automated)],
    ['Отказы поставщика',num(a.blocked),num(b.blocked)],
    ['Выручка',rub(a.revenue),rub(b.revenue)],
    ['Закупки',rub(a.purchases),rub(b.purchases)],
    ['Результат',signed(result(a)),signed(result(b))],
    ['Будет в кассе',rub(a.endingCash),rub(b.endingCash)]
  ]
  const diff = result(b)-result(a)
  const bar = value => Math.round(value/Math.max(1,a.checks,b.checks)*100)
  const delta = b.checks - a.checks
  const {floor,target} = plan.policy.rule
  return `<div class="forecast-intro">
    <span>${days(plan.days)} · ${shop().name} · ≤ ${floor} → ${target} шт.</span>
    <button class="link" type="button" id="edit-plan">Изменить</button>
  </div>
  <div class="forecast-money"><div>${pixel(1,54)}<div><small>Разница в кассе</small>
    <strong class="${mood(diff)}">${signed(diff)}</strong></div></div>
    <div class="scenario-bars">
      <div><span>Как сейчас</span><i><em style="width:${bar(a.checks)}%"></em></i><b>${num(a.checks)}</b></div>
      <div><span>С правилом</span><i><em style="width:${bar(b.checks)}%"></em></i><b>${num(b.checks)}</b></div>
    </div>
  </div>
  <div class="comparison">
    <div><b>Прогноз</b><b>Как сейчас</b><b>С правилом</b></div>
    ${rows.map(([label,va,vb]) => `<div><span>${label}</span><b>${va}</b><b>${vb}</b></div>`).join('')}
  </div>
  <div class="hint-box">${delta > 0 ? 'С новым правилом продаж станет больше на '+num(delta)+'.' : delta < 0 ? 'С новым правилом продаж станет меньше на '+num(-delta)+'.' : 'Количество продаж не изменится.'} Выберите, как провести ${days(plan.days)}. Второй вариант заменит правила для всех товаров этой точки.</div>
  <div class="footer-actions compare-choose">
    <button class="btn" type="button" id="stay">Сыграть как сейчас</button>
    <button class="btn green" type="button" id="proposed">Сыграть с правилом</button>
  </div>`
}

export function simulate(run) {
  const s = shop()
  const revision = ui.game.revision
  const f = form('Промотать дни','FastForward',`
    <div class="sim-where">${pixel(7,40)}<b>${s.name}</b><span>День ${num(s.day)} · ${s.time}</span></div>
    <div class="days-picker">
      ${[1,3,7,30,180].map(n => `<button type="button" class="btn small" data-days="${n}">${n}</button>`).join('')}
      <input type="number" name="days" inputmode="numeric" min="1" max="${cat().maxDays}" value="3" aria-label="Количество дней" required>
    </div>
    <div class="visit-count"></div>
    <div class="mode-pick">
      <label><input type="radio" name="mode" value="normal"> Сейчас <small>Активных правил · ${s.stock.filter(r => r.rule.enabled).length}</small></label>
      <label><input type="radio" name="mode" value="auto" checked> Что, если… <small>Сравнить с автозаказом</small></label>
    </div>
    <div id="test-rule">
      <p>Проверить для всех товаров</p>${thresholds(suggested)}
    </div>
    <div class="note" id="sim-note"></div>
    <div id="preview"></div>
    ${submit('Сравнить сценарии','GitCompareArrows')}
  `,true)
  const output = f.querySelector('#preview'), button = f.querySelector('[type=submit]')
  let version = 0
  const next = () => {
    const n = f.elements.days.valueAsNumber
    const test = f.elements.mode.value === 'auto'
    const a = {type:'simulate',days:n}
    if (test) a.policy = policy(s.stock.map(r => r.sku), true, ...readThresholds(f))
    return a
  }
  function update() {
    version++
    const a = next(), test = !!a.policy
    f.querySelectorAll('[data-days]').forEach(b => b.classList.toggle('chosen', +b.dataset.days === a.days))
    const visits = s.capacity-s.slot+(a.days-1)*cat().visits[ui.game.stage-1]
    const valid = f.elements.days.validity.valid
    f.querySelector('.visit-count').textContent = valid
      ? `Закроем ${days(a.days)}, включая остаток текущего. Придёт ${num(visits)} чел.` : 'Выберите от 1 до 180 дней.'
    const rules = f.querySelector('#test-rule')
    rules.hidden = !test
    rules.querySelectorAll('input').forEach(i => i.disabled = !test)
    const bad = test && (!f.checkValidity() || a.policy.rule.floor >= a.policy.rule.target)
    f.querySelector('#sim-note').innerHTML = icon('Info',17) + '<span>' +
      (bad ? 'Задайте порог ниже целевого запаса, максимум 500 шт.' :
        test ? 'Сначала сыграем оба варианта на копиях игры. Покупатели те же. Когда выберете вариант, дни пройдут по-настоящему.' :
        'Дни пройдут сразу. При нехватке товара или превышении бюджета покупатель уйдёт без покупки.') + '</span>'
    output.innerHTML = ''
    button.hidden = false
    button.disabled = !valid || bad
    button.innerHTML = test ? icon('GitCompareArrows')+' Сравнить сценарии' : icon('FastForward')+' Промотать сейчас'
  }
  f.querySelectorAll('[data-days]').forEach(b => b.onclick = () => { f.elements.days.value = b.dataset.days; update() })
  f.oninput = update
  f.onsubmit = async e => {
    e.preventDefault()
    if (f.classList.contains('has-forecast')) return
    const a = next()
    if (!a.policy) { run(a,{revision}); return }
    const mine = ++version
    button.disabled = true
    button.textContent = 'Сравниваем…'
    try {
      const data = await api('preview',{}, {store:s.id,revision,action:a})
      if (mine !== version || !f.isConnected || !dialog().open) return
      f.classList.add('has-forecast')
      output.innerHTML = comparison(data,a)
      const heading = dialog().querySelector('h2')
      heading.innerHTML = icon('GitCompareArrows',23)+' Что, если…'
      output.querySelector('#edit-plan').onclick = () => {
        f.classList.remove('has-forecast')
        heading.innerHTML = icon('FastForward',23)+' Промотать дни'
        update()
        dialog().scrollTop = 0
      }
      output.querySelector('#stay').onclick = () => run({type:'simulate',days:a.days},{revision,forecast:data.current})
      output.querySelector('#proposed').onclick = () => run(a,{revision,forecast:data.proposed})
      button.hidden = true
      dialog().scrollTop = 0
    } catch (error) {
      if (mine !== version) return
      update()
      problem(error)
    }
  }
  update()
}

export function runSummary(r, forecast) {
  const match = forecast && ['cash','checks','missed','automated','revenue','purchases','endingCash','blocked','overBudget'].every(k => r[k] === forecast[k])
  show(modal('Итоги за ' + days(r.days), `
    <div class="result-main">
      ${pixel(0,63)} <div><small>Денежный результат</small>
      <strong class="${mood(result(r))}">${signed(result(r))}</strong></div>
    </div>
    <div class="bill-summary">
      ${moneyRow('Выручка',rub(r.revenue))}
      ${moneyRow('Закупки',rub(r.purchases))}
      ${moneyRow('В кассе',rub(r.endingCash))}
    </div>
    <div class="bill-summary">
      ${moneyRow('Продажи',checks(r.checks))}
      ${moneyRow('Без покупки',num(r.missed))}
      ${r.overBudget ? moneyRow('Из них из-за цены',num(r.overBudget)) : ''}
      ${moneyRow('Автозаказы',num(r.automated))}
      ${r.blocked ? moneyRow('Не хватило денег на заказы',num(r.blocked),'bad') : ''}
      ${moneyRow('Новые записи',num(r.operations))}
    </div>
    ${forecast ? `<div class="hint-box ${match?'good':'bad'}">${icon('GitCompareArrows',17)} ${match ? 'Факт совпал с прогнозом.' : 'Итоги разошлись с прогнозом. Проверьте журнал.'}</div>` : ''}
    <div class="footer-actions">
      <button class="btn" data-do="audit">${icon('ShieldCheck')} Сверить</button>
      ${ready() ? '<button class="btn green" data-do="growth">Расшириться</button>' : '<button class="btn green" data-do="journal">Журнал</button>'}
    </div>
    ${link('demand','Как изменился спрос')}
  `,'ChartColumn'))
}

export function expandForm(run) {
  const step = target()
  if (!step || !ready()) return
  const f = form(ui.game.stage === 1 ? 'Открыть магазин' : 'Создать сеть','TrendingUp',`
    <div class="bill-summary">
      ${moneyRow('Сейчас в кассе',rub(shop().cash))}
      ${moneyRow('Стоимость открытия',signed(-step.fee),'bad')}
      ${step.funding ? moneyRow('Перевод в новую точку',signed(-step.funding)) : ''}
      ${moneyRow('Останется здесь',rub(shop().cash-step.fee-step.funding),'good')}
    </div>
    ${explain(`Для открытия необходимо ${rub(required(step))}, включая запас ${rub(step.reserve)} в кассе. Новые товары на этой точке нужно будет закупить. ` +
      (step.funding ? 'Филиал из перевода закупит по 3 шт. каждого товара.' : 'Со следующего дня придёт больше покупателей.'))}
    ${submit('Подтвердить открытие','Store')}
  `)
  f.onsubmit = e => {e.preventDefault();run({type:'expand'})}
}

export function branches(run) {
  const s = shop(), other = ui.game.shops.find(b => b.id !== s.id)
  const f = form('Моя сеть','Building2',`
    <div class="branch-list">${ui.game.shops.map(b =>
      `<button type="button" data-do="switch" data-id="${b.id}" class="${b.id===s.id?'chosen':''}">
        ${pixel(7,37)}<span><b>${b.name}</b><small>День ${b.day} · ${b.time}</small></span>
        <b>${rub(b.cash)}</b>${icon(b.id===s.id?'Check':'ChevronRight',18)}</button>`
    ).join('')}</div>
    ${explain('В каждой точке своя смена и очередь. Время идёт только там, где вы играете.')}
    <h3>${s.name} → ${other.name}</h3>
    ${field('Перевести из кассы, ₽',`<input name="amount" inputmode="numeric" type="number" min="1" max="${Math.min(s.cash,1e9)}" required placeholder="Сумма">`)}
    ${submit('Перевести деньги','ArrowLeftRight',!s.cash?'disabled':'')}
    <button type="button" class="btn" data-do="move">${icon('Truck')} Переместить товар</button>
    ${explain('Перевод не меняет общий результат. После перевода в филиале могут сработать правила пополнения.')}
  `)
  f.onsubmit = e => { e.preventDefault(); run({type:'transfer',to:other.id,amount:f.elements.amount.valueAsNumber}) }
}

export function help() {
  const s = shop()
  show(modal('Как играть',`
    <ol class="guide">
      <li><b>Соберите заказ</b><p>Нажмите «Пробить чек» или пробел. Если не хватает товара, докупите недостающее или пропустите покупателя.</p></li>
      <li><b>Управляйте полкой</b><p>Нажмите на товар, чтобы поменять цену. Если покупателю дорого, на кассе можно уступить до обычной цены. При промотке он уйдёт без покупки.</p></li>
      <li><b>Закройте день</b><p>Смена длится с 08:00 до 20:00. Сегодня придут ${s.capacity} чел. Можете промотать дни и заранее сравнить два сценария.</p></li>
      <li><b>Откройте магазин и сеть</b><p>В «Развитии» указаны условия. Кошелёк наверху позволит забрать заработанное. Снятое нельзя вернуть в кассу.</p></li>
      <li><b>Измените прошлое</b><p>Нажмите на часы в лавке или откройте «Машину времени» в журнале. Выберите день или чек. «Продолжить отсюда» создаст отдельную партию со всеми точками и кошельком. Переключайтесь между ними в «Моих партиях».</p></li>
    </ol>
    ${explain('Игра сохраняется на этом компьютере после каждого действия. В закрытой игре время стоит.','CheckCheck')}
    <button class="btn green big" data-do="close">Продолжить</button>
  `,'BookOpen'))
}

export function catHint() {
  const s = shop(), exhausted = s.stock.find(i => i.qty === 0)
  const best = [...s.stock].sort((a,b) => b.today - a.today)[0]
  const low = [...s.stock].sort((a,b) => (a.qty / a.weight) - (b.qty / b.weight))[0]
  const tips = [
    [`Я бы приглядел за полкой «${product(low.sku).name}». На ней ${low.qty} шт. При нынешнем спросе она опустеет одной из первых.`,'sku',low.sku,'К полке'],
    ['Вот бы снова утро и полная миска… Нажми на часы в лавке. Можно вернуться к старому чеку и переиграть день.','time','','В машину времени'],
    ['На крыше видно будущее. В промотке можно сравнить две версии одной недели, прежде чем выбрать свою.','simulate','','Сравнить сценарии']
  ]
  if (best.today > 0) tips.push([`Сегодня чаще всего уносили товар «${product(best.sku).name}». Продано ${num(best.today)} шт. Даже я считал!`,'demand','','Открыть спрос'])
  if (exhausted) tips.unshift([`На полке «${product(exhausted.sku).name}» поселилась пустота. Я там уже поспал. Пора заказывать!`,'supply',exhausted.sku,'Заказать'])
  const n = Number(localStorage.getItem('pets') || 0)
  localStorage.setItem('pets', String(n + 1))
  const [text,cmd,sku,label] = tips[n % tips.length]
  show(modal('Персик на крыше',`
    <div class="cat-says">${pixel(4,92)}<p>${text}</p></div>
    <button class="btn green big" data-do="${cmd}" data-sku="${sku}">${label}</button>
    <button class="link" data-do="cat">Погладить ещё раз</button>`))
}
