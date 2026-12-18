import {
  ui, cat, shop, product, icon, item, rub, num, esc, options, empty, explain, header,
  ruleButton, supplyButton, modal, show, submit
} from './lib.js'

function rate(r) {
  return `<span class="trend ${r.trend > 100 ? 'good' : r.trend < 100 ? 'bad' : 'muted'}">
    ${icon(r.trend > 100 ? 'TrendingUp' : r.trend < 100 ? 'TrendingDown' : 'Minus', 16)}
    ${r.trend}%</span>`
}
const low = r => r.qty <= (r.rule.enabled ? r.rule.floor : 3)
function stockRows() {
  const s = shop(), filters = ui.stock
  const fold = str => str.trim().toLowerCase().replaceAll('ё','е')
  let rows = s.stock.filter(r => {
    const p = product(r.sku)
    if (filters.term && !fold(p.name + ' ' + p.category + ' ' + p.sku).includes(fold(filters.term))) return false
    if (filters.category && p.category !== filters.category) return false
    if (filters.status === 'low') return low(r)
    if (filters.status === 'empty') return !r.qty
    if (filters.status === 'auto') return r.rule.enabled
    return true
  })
  if (filters.sort === 'qty') rows.sort((a,b) => a.qty - b.qty)
  if (filters.sort === 'margin') rows.sort((a,b) => b.price-product(b.sku).buy - (a.price-product(a.sku).buy))
  if (filters.sort === 'trend') rows.sort((a,b) => b.trend - a.trend)
  const container = document.querySelector('#stock-rows')
  if (!container) return
  container.innerHTML = rows.length ? `<div class="scroll"><table class="inventory">
    <thead><tr><th>Товар</th><th>Остаток</th><th>Закупка</th><th>Цена</th><th>Наценка</th><th>Спрос</th><th>Автозаказ</th><th></th></tr></thead>
    <tbody>${rows.map(r => {
      const p = product(r.sku)
      return `<tr><td data-name="Товар"><button class="prod-name" data-do="sku" data-sku="${p.sku}">${item(p.sku,44)}
        <span>${p.name}<small>${p.category}</small></span></button></td>
        <td data-name="Остаток"><b class="${low(r)?'bad':''}">${num(r.qty)} шт.</b></td>
        <td data-name="Закупка">${rub(p.buy)}</td>
        <td data-name="Цена"><button class="inline" data-do="sku" data-sku="${p.sku}">${rub(r.price)} ${icon('Tag',15)}</button></td>
        <td data-name="Наценка" class="good">${rub(r.price-p.buy)}</td>
        <td data-name="Спрос"><button class="inline" data-do="demand">${rate(r)}</button></td>
        <td data-name="Автозаказ"><button class="inline ${r.rule.enabled?'good':'muted'}" data-do="rule" data-sku="${p.sku}">${icon('Zap',16)}
          ${r.rule.enabled ? '≤ '+r.rule.floor+' → '+r.rule.target : 'Выкл.'}</button></td>
        <td><button class="btn small" data-do="supply" data-sku="${p.sku}">${icon('Plus',15)} Заказать</button></td>
      </tr>`
    }).join('')}</tbody></table></div>
    <div class="table-foot">${num(rows.length)} из ${s.stock.length} · ${num(rows.reduce((n,r) => n+r.qty,0))} шт.
       <span>Товар по закупочным ценам <b>${rub(rows.reduce((n,r) => n+r.qty*product(r.sku).buy,0))}</b></span></div>` :
    empty('Ничего не нашлось', 'Попробуйте другие условия. <button class="link" data-do="clear-stock">Сбросить фильтры</button>')
}

export function stockPage(root) {
  const s = shop(), filters = ui.stock
  const categories = [...new Set(s.stock.map(r => product(r.sku).category))]
  root.innerHTML = header('Склад',`<button class="btn" data-do="demand">${icon('ChartSpline')} Спрос</button>${ruleButton()}${supplyButton()}`) + `
    <section class="card sheet">
      <div class="filters" id="stock-filter">
        <label class="search">${icon('Search',18)}<input name="term" placeholder="Поиск товара" type="search" aria-label="Поиск товара" maxlength="80" value="${esc(filters.term)}"></label>
        <select name="category" aria-label="Категория">${options([['','Все категории'],...categories.map(c => [c,c])],filters.category)}</select>
        <select name="status" aria-label="Запас">${options([['','Все остатки'],['low','Заканчивается'],['empty','Нет в наличии'],['auto','С автозаказом']],filters.status)}</select>
        <select name="sort" aria-label="Сортировка">${options([['catalog','По умолчанию'],['qty','Мало на складе'],['margin','Выше наценка'],['trend','Рост спроса']],filters.sort)}</select>
      </div>
      <div id="stock-rows"></div>
    </section>
    <div class="page-note">${explain('Нажмите на цену, чтобы её поменять. Спрос пересчитывается после закрытия дня. Красным отмечены остатки на пороге автозаказа или ниже него. Если правило выключено, порог равен 3 шт.')}</div>`
  document.querySelector('#stock-filter').oninput = e => {
    ui.stock[e.target.name] = e.target.value
    stockRows()
  }
  stockRows()
}

export function demand() {
  const s = shop(), weight = s.stock.reduce((sum,r) => sum+r.weight,0)
  const body = `<p class="lead">Продажи за завершённые дни меняют вес товаров в будущих корзинах. После сброса прошло дней — ${num(s.learningDays)}.</p>
    <div class="demand-table">
      <div class="demand-head"><span>Товар</span><span>Вчера</span><span>Сегодня</span><span>Тренд</span><span>Выбор</span></div>
      ${s.stock.map(r => `<div><span>${item(r.sku,28)}${product(r.sku).name}</span><span>${r.previous}</span><span>${r.today}</span>
        ${rate(r)}<b>${(100*r.weight/weight).toFixed(1).replace('.',',')}%</b></div>`).join('')}
    </div>
    <details class="fold"><summary>Как устроен спрос</summary>
      <p>«Вчера» и «Сегодня» показывают проданные штуки после последнего сброса. Тренд начинает со 100%. В конце смены сравниваем долю товара в продажах с обычной долей и добавляем 12 условных продаж в базовых пропорциях для сглаживания.</p>
      <p>Цель ограничена диапазоном 60–160%. Новый тренд на две трети состоит из старого значения и на треть из цели. В день без продаж ничего не меняется.</p>
      <p>«Выбор» — шанс первым попасть в новую корзину. Вес равен базовой популярности × тренд × ценовой коэффициент. Последний равен отношению обычной цены к вашей, от 35 до 155%. Покупатели могут попросить даже отсутствующий товар.</p>
    </details>
    <button class="btn" data-do="confirm-reset">${icon('RotateCcw',17)} Сбросить спрос</button>`
  show(modal('Спрос · ' + s.name, body, 'ChartSpline'),true)
}

export function confirmReset(run) {
  const box = show(modal('Сбросить спрос?',`
    <p>На точке «${shop().name}» все тренды вернутся к 100%. Выборки для обучения начнут копиться с нуля. Текущий заказ, цены, выручка и проведённые операции сохранятся.</p>
    <div class="footer-actions"><button class="btn" data-do="demand">Отмена</button>
    <form>${submit('Сбросить','RotateCcw')}</form></div>`))
  box.querySelector('form').onsubmit = e => { e.preventDefault(); run({type:'reset'}) }
}
