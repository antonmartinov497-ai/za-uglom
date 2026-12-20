import {
  ui, cat, shop, row, product, total, short, cost, rub, num, pad, icon, pixel,
  neighbor, face, item, wallet, ready, target, required, ruleButton, supplyButton
} from './lib.js'

export const tabs = [
  ['counter','Store','Лавка'], ['stock','Boxes','Склад'], ['journal','ScrollText','Журнал'],
  ['report','ChartColumn','Отчёты'], ['growth','TrendingUp','Развитие']
]

export function bar() {
  return `<div class="wrap bar-inner">
    <a class="brand" href="#counter" aria-label="За углом, к лавке">${pixel(4,48)}<span>За углом</span></a>
    <nav class="tabs" aria-label="Игра">${tabs.map(([id,symbol,label]) =>
      `<a href="#${id}" ${ui.tab === id ? 'aria-current="page"' : ''}>
        ${icon(symbol)}${label}${id === 'growth' && ready() ? '<i class="dot"></i>' : ''}</a>`).join('')}</nav>
    <div class="utilities">
      <button class="icon-btn" data-do="help" title="Как играть" aria-label="Как играть">${icon('CircleHelp',22)}</button>
      <button class="icon-btn" data-do="sound" title="${ui.sound ? 'Выключить' : 'Включить'} звук" aria-label="Звук" aria-pressed="${ui.sound}">${icon(ui.sound ? 'Volume2' : 'VolumeX',22)}</button>
      <button class="wallet ${wallet()>=10000?'large':''}" data-do="wallet" title="Мой кошелёк · забрать деньги">${pixel(5,32)}<span>${rub(wallet())}</span>${icon('ChevronDown',16)}</button>
    </div>
  </div>`
}

const greetings = ['Привет! Я с прогулки.', 'Успел до автобуса!', 'Здравствуй, дорогая.', 'Я на минутку!', 'Привет соседям!', 'Как там ваш кот?', 'Что у вас вкусного?', 'Я со своей сумкой.']
const lines = {
  bread:'Батончик помягче!', milk:'Молоко на оладьи.', apple:'Эти с кислинкой?', cheese:'Кусочек к завтраку.',
  juice:'Сок детям, пожалуйста.', choco:'Это всё к чаю.', coffee:'Люблю покрепче.', croissant:'Пахнет выпечкой!',
  grapes:'Мне сладкую гроздь.', honey:'Возьму баночку к чаю.', lemonade:'Из холодильника?', cake:'Сегодня можно!'
}
function greeting(s) {
  if (s.basket.id === '1-1-0') return 'Доброе утро!'
  if (short().length) return 'Подожду поставку.'
  if (s.discounted.length) return 'А можно со скидкой?'
  if (s.slot === s.capacity-1) return 'Как раз до закрытия!'
  if (s.slot % 3 === 0) return lines[s.basket.items[0].sku]
  if (s.slot % 5 === 0) return s.slot >= s.capacity*.75 ? 'Добрый вечер!' : 'Хорошего дня!'
  return greetings[s.basket.guest]
}

function order() {
  const s = shop(), basket = s.basket
  const missing = short(), extra = cost(missing)
  const amount = total(basket.items), discount = total(s.discounted)
  return `<section class="ticket" aria-label="Заказ покупателя">
    <div class="ticket-top">
      <div class="client">${face(basket.guest, 62)}<div>
        <h2>${cat().guests[basket.guest]}</h2><p>${greeting(s)}</p>
      </div></div>
      <span class="ordinal">${icon('UsersRound',15)} ${s.slot + 1}/${s.capacity}</span>
    </div>
    <div class="ticket-body">
      <div class="bill-head"><span>Заказ</span><span>№ ${pad(s.checks + s.missed + 1, 4)}</span></div>
      <div class="order-lines">${basket.items.map(i => {
        const enough = row(i.sku).qty >= i.qty
        return `<div class="order-row ${enough ? '' : 'insufficient'}">
          ${item(i.sku,39)}<div><b>${product(i.sku).name}</b>
          ${enough ? '' : `<small>Осталось ${row(i.sku).qty} шт.</small>`}</div>
          <span>${rub(i.price)} × ${i.qty}</span><strong>${rub(i.price * i.qty)}</strong>
        </div>`
      }).join('')}</div>
    </div>
    <div class="ticket-total"><span>Итого</span><b>${rub(amount)}</b></div>
    ${discount ? `<div class="bargain">Бюджет ${rub(s.budget)} · Со скидкой ${rub(discount)}</div>` : ''}
    <div class="sale-actions">
      ${missing.length
        ? `<button class="btn yellow big" data-do="short">${icon('Truck')} Докупить за ${rub(extra)}</button>`
        : discount ? `<button class="btn green big" data-do="bargain">${icon('Tag',20)} Уступить за ${rub(discount)}</button>`
        : `<button class="btn green big" data-do="sell">${icon('Receipt',21)} Пробить чек <kbd>Пробел</kbd></button>`}
      <button class="skip-guest" data-do="skip">Пропустить ${icon('SkipForward',16)}</button>
    </div>
  </section>`
}

function scene() {
  const s = shop()
  const name = s.id === 2 ? 'river' : ui.game.stage === 1 ? 'kiosk' : 'shop'
  const night = s.slot >= s.capacity * .75
  const dusk = night ? 0 : Math.max(0, s.slot / s.capacity - .48)
  return `<div class="street ${name} ${night?'evening':''}" style="--dusk:${dusk}">
    <img class="background" src="/art/${name}${night?'-night':''}.png" alt="${s.id === 2 ? 'Магазин на набережной' : ui.game.stage > 1 ? 'Магазин у парка' : 'Ларёк у парка'}" fetchpriority="high">
    <div class="sunlight"></div>
    <div class="leaves" aria-hidden="true">${[1,2,3,4,5].map(i => `<i style="--i:${i}"></i>`).join('')}</div>
    <button class="rooftop" data-do="cat" aria-label="Погладить кота" title="Погладить кота"></button>
    <div class="queue">${s.queue.map((id,i) => `<div class="guest guest-${i}">${neighbor(id)}
      ${i === 0 ? `<div class="bubble">${item(s.basket.items[0].sku)}</div>` : ''}</div>`).join('')}</div>
    <button class="clock" data-do="time" title="Машина времени · партия №${ui.game.timeline}" aria-label="Машина времени, день ${s.day}, ${s.time}">
      ${icon(night ? 'Moon' : 'Sun',21)} <b>День ${num(s.day)}</b><span></span>${s.time}${icon('History',17)}
    </button>
    <button class="speed" data-do="simulate" title="Сравнить сценарии и промотать дни">${icon('FastForward',18)} Промотать дни</button>
    <button class="location" data-do="${ui.game.stage === 3 ? 'branch' : 'growth'}">
      ${icon('MapPin',17)} ${ui.game.stage === 1 ? 'Ларёк' : 'Магазин'} «${s.name}» ${icon(ui.game.stage === 3 ? 'ChevronDown' : 'ChevronRight',15)}
    </button>
    ${ui.game.timelineCount>1 ? `<button class="location live-party" data-do="parties" title="Мои партии" aria-label="Мои партии, открыта партия №${ui.game.timeline}">
      ${icon('Layers',16)} <span>Партия</span> №${ui.game.timeline}
    </button>` : ''}
  </div>`
}

function metrics() {
  const s = shop()
  const arr = [
    [0,'В кассе',rub(s.cash),'wallet',''], [1,'Выручка',rub(s.revenue),'report','good'],
    [2,'Расходы',rub(s.purchases+s.investments),'report','bad'],
    [3,'На складе',num(s.stock.reduce((n,r) => n+r.qty,0))+' шт.','stock','']
  ]
  return `<div class="metrics">${arr.map(([art,title,value,cmd,cls]) =>
    `<button data-do="${cmd}" class="metric" title="${title} · за всё время">${pixel(art,44)}<span>${title}<b class="${cls}">${value}</b></span></button>`
  ).join('')}</div>`
}

function shelf() {
  const s = shop()
  return `<section class="shelf">
    <div class="shelf-top">
      <h2>На полках</h2>
      <div class="actions">${ruleButton()}${supplyButton()}</div>
    </div>
    <div class="goods">${s.stock.map(r => {
      const low = r.qty <= (r.rule.enabled ? r.rule.floor : 3)
      return `<button class="product ${low ? 'low' : ''}" data-do="sku" data-sku="${r.sku}" aria-label="${product(r.sku).name}, ${r.qty} штук, цена ${r.price} рублей">
        <span class="quantity">${r.rule.enabled ? icon('Zap',13) : ''} ${r.qty} шт.</span>
        ${item(r.sku, 65)}<strong>${product(r.sku).name}</strong>
        <span class="tag">${rub(r.price)}</span>
      </button>`
    }).join('')}</div>
  </section>`
}

function goal() {
  const step = target(), s = shop()
  if (!step) return `<button class="goal" data-do="branch">${pixel(7,40)}<b>Сеть · 2 магазина</b>
    <span>Общая касса ${rub(ui.game.shops.reduce((n,b) => n+b.cash,0))}</span> ${icon('ArrowLeftRight',18)} Управлять</button>`
  const next = ui.game.stage === 1 ? 'До магазина' : 'До сети'
  return `<button class="goal" data-do="growth">${pixel(7,40)} <b>${ready() ? 'Можно расширяться!' : next}</b>
    <span>${num(s.checks)} / ${step.checks} чеков</span>
    <progress max="${step.checks}" value="${s.checks}"></progress>
    <span>${rub(s.cash)} / ${rub(required(step))}</span>
    <progress max="${required(step)}" value="${s.cash}"></progress>${icon('ArrowRight',18)}</button>`
}

export function counter() {
  return `<h1 class="sr">Лавка «${shop().name}»</h1>
    <div class="play"><section class="world" aria-label="Торговая точка">${scene()}${metrics()}</section>${order()}</div>
    ${shelf()}${goal()}`
}
