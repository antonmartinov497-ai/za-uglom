// UI functions are pure except for the small client session below.
// Monetary totals and all mutations come from the server.
export const ui = {
  game: null, store: Number(localStorage.getItem('counter')) || 1, tab: 'counter',
  sound: localStorage.getItem('sound') === 'on', busy: false,
  stock: { term: '', category: '', status: '', sort: 'catalog' },
  log: { q: '', kind: '', sku: '', from: '', to: '', cursors: [0], head: 0 },
  period: { from: '', to: '' }
}
export const cat = () => ui.game.catalog
export const shop = () => ui.game.shops.find(s => s.id === ui.store) || ui.game.shops[0]
export const product = sku => cat().products.find(p => p.sku === sku)
export const row = sku => shop().stock.find(r => r.sku === sku)
export const total = items => items.reduce((sum, i) => sum + i.qty * i.price, 0)
export const cost = items => items.reduce((sum, i) => sum + i.qty * product(i.sku).buy, 0)
export const result = t => t.revenue - t.purchases - t.investments
export const wallet = () => ui.game.shops.reduce((sum, s) => sum + s.withdrawn, 0)
export const stage = () => cat().stages[ui.game.stage - 1]
export const target = () => cat().upgrades[ui.game.stage - 1]
export const required = t => t.fee + t.funding + t.reserve
export const ready = () => target() && shop().checks >= target().checks && shop().cash >= required(target())
export const short = () => shop().basket.items.flatMap(i => {
  const qty = i.qty - row(i.sku).qty
  return qty > 0 ? [{sku:i.sku,qty}] : []
})
export const pad = (n, len = 2) => String(n).padStart(len, '0')
const numbers = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })
export const num = n => numbers.format(n === 0 ? 0 : n).replaceAll('-', '−')
export const rub = n => num(n) + ' ₽'
export const signed = n => (n > 0 ? '+' : '') + rub(n)
export const mood = n => n > 0 ? 'good' : n < 0 ? 'bad' : 'muted'
export const noun = (n, a, b, c) => n % 100 > 10 && n % 100 < 15 ? c :
  n % 10 === 1 ? a : n % 10 >= 2 && n % 10 <= 4 ? b : c
export const days = n => num(n) + ' ' + noun(n, 'день', 'дня', 'дней')
export const times = n => num(n) + ' ' + noun(n, 'раз', 'раза', 'раз')
export const checks = n => num(n) + ' ' + noun(n, 'чек', 'чека', 'чеков')
export const esc = text => String(text ?? '').replace(/[&<>"']/g,
  ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch])
export const icon = (id, size = 20) => `<svg class="icon" aria-hidden="true" width="${size}" height="${size}"><use href="/art/icons.svg#${id}"></use></svg>`

function sprite(file, index, rows, size, cls) {
  return `<span aria-hidden="true" class="sprite ${cls}" style="--d:${size}px;background-image:url('/art/${file}.png');background-size:400% ${100 * rows}%;background-position:${index % 4 * 100 / 3}% ${Math.floor(index / 4) * 100 / (rows - 1)}%"></span>`
}
export const item = (sku, size = 38) => sprite('groceries', cat().products.findIndex(p => p.sku === sku), 3, size, 'food')
export const pixel = (index, size = 40) => sprite('hud', index, 2, size, 'pixel')
export const neighbor = id => `<span class="neighbor" aria-hidden="true" style="background-position:${id % 4 * 100 / 3}% ${id < 4 ? 0 : 100}%"></span>`
export const face = (id, size = 54) => `<span class="face face-${id}" style="--d:${size}px">${neighbor(id)}</span>`
export const options = (values, selected) => values.map(([id, title]) =>
  `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(title)}</option>`).join('')
export const field = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`
export const empty = (title, text = '') => `<div class="empty">${icon('PackageOpen', 32)}<strong>${title}</strong>${text}</div>`
export const explain = (text, symbol = 'Info') => `<p class="note">${icon(symbol, 17)}<span>${text}</span></p>`
export const link = (cmd, text) => `<button type="button" class="link" data-do="${cmd}">${text} ${icon('ArrowRight', 16)}</button>`
export const moneyRow = (title, value, cls = '') => `<div class="line ${cls}"><span>${title}</span><b>${value}</b></div>`

export function storeSwitch() {
  const s = shop()
  return ui.game.stage === 3
    ? `<button class="branch" data-do="branch">${icon('Store',17)} ${s.name} ${icon('ChevronDown',16)}</button>`
    : `<span class="where">${icon('MapPin',16)} ${s.name} · ${s.address}</span>`
}

export function header(title, tools = '') {
  return `<div class="page-top"><div><h1>${title}</h1>${storeSwitch()}</div><div class="actions">${tools}</div></div>`
}
export const supplyButton = () => `<button class="btn yellow" data-do="supply">${icon('Truck',21)}<span>Принять поставку</span></button>`
export const ruleButton = () => `<button class="btn" data-do="rule">${icon('Zap',19)} Автозаказ</button>`
export const simButton = () => `<button class="btn yellow" data-do="simulate">${icon('FastForward',18)} Промотать дни</button>`
export const closeButton = () => `<button class="icon-btn close" type="button" aria-label="Закрыть" data-do="close">${icon('X',20)}</button>`
export const modal = (title, content, symbol = '') => `<div class="modal-head"><h2 id="modal-heading">${symbol ? icon(symbol,23) : ''}${title}</h2>${closeButton()}</div>${content}`

export class ApiError extends Error {
  constructor(message, code) { super(message); this.code = code }
}

export async function api(endpoint, params = {}, payload, key) {
  if (!payload && ui.game && ['receipt','journal','report','audit'].includes(endpoint)) {
    params = {...params,timeline:ui.game.timeline}
  }
  const query = new URLSearchParams(Object.entries(params).filter(([,v]) => v !== '' && v != null))
  const config = payload ? {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(payload)
  } : {}
  const url = '/api/' + endpoint + (query.size ? '?' + query : '')
  async function request() {
    const response = await fetch(url,config)
    const value = await response.json()
    if (!response.ok) throw new ApiError(value.error || 'Ошибка запроса',value.code)
    return value
  }
  // A connection can fail after COMMIT, including midway through the body.
  // Retry transport errors once with the exact same idempotency key.
  for (let attempt=0;attempt<2;attempt++) {
    try { return await request() }
    catch (e) { if (e instanceof ApiError) throw e }
  }
  throw new ApiError('Нет связи с кассой. Проверьте, запущена ли игра.', 'OFFLINE')
}

export const dialog = () => document.querySelector('#modal')
export function show(html, wide = false) {
  document.querySelector('#notifications').replaceChildren()
  const box = dialog()
  box.className = wide ? 'wide' : ''
  box.innerHTML = html + '<div id="form-error" role="alert"></div>'
  if (!box.open) box.showModal()
  box.scrollTop = 0
  box.querySelector('.close')?.focus({preventScroll:true})
  return box
}

let toastTimer
export function notify(message, type = 'ok', action = '') {
  const outlet = document.querySelector('#notifications')
  clearTimeout(toastTimer)
  outlet.innerHTML = `<div class="toast ${type}">${icon(type === 'error' ? 'CircleAlert' : 'CircleCheck',19)}<span>${esc(message)}</span>${action}</div>`
  toastTimer = setTimeout(() => { outlet.innerHTML = '' }, type === 'error' ? 6000 : 3900)
}

export function problem(error) {
  if (!(error instanceof ApiError)) console.error(error)
  const message = error instanceof ApiError ? error.message : 'Не удалось обновить данные. Попробуйте ещё раз.'
  const output = document.querySelector('#form-error')
  if (dialog().open && output) {
    output.textContent = message
    output.scrollIntoView({block:'nearest'})
  } else notify(message,'error')
}
export const submit = (text, symbol = 'Check', attr = '') =>
  `<button type="submit" class="btn green big" ${attr}>${icon(symbol,20)}<span>${text}</span></button>`

export function policy(skus, enabled = true, floor = 3, target = 12) {
  return {skus, rule:{enabled,floor,target}}
}
export function batchQty(i, value, max, label) {
  return `<span class="stepper">
    <button type="button" aria-label="Уменьшить — ${label}" data-step="-1">${icon('Minus',16)}</button>
    <input type="number" class="step-input" min="0" max="${max}" name="${i}" value="${value}" inputmode="numeric" aria-label="Количество — ${label}">
    <button type="button" aria-label="Увеличить — ${label}" data-step="1">${icon('Plus',16)}</button>
  </span>`
}
