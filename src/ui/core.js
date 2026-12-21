'use strict'
const $ = (q) => document.querySelector(q),
  $$ = (q) => Array.from(document.querySelectorAll(q))
const el = (id) => document.getElementById(id)
const clone = (x) => structuredClone(x),
  clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const rnd = (x, d = 3) => Number(Number(x).toFixed(d)),
  num = (x, d = 1) => String(rnd(x, d))
const esc = (t) =>
  String(t ?? '').replace(
    /[<>&"']/g,
    (k) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[k]
  )
const iid = () => crypto.randomUUID().replaceAll('-', '')
const icon = (name, cl = '') =>
  `<svg class="ico ${cl}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.circle}</svg>`
const button = (cmd, name = '', ic = '', classes = 'flat', title = '') =>
  `<button class="${classes}${!name ? ' ib' : ''}" data-cmd="${cmd}" title="${esc(title || name)}">${ic ? icon(ic) : ''}${esc(name)}</button>`
const pad2 = (t) => String(Math.floor(t)).padStart(2, '0')
const tc = (t) => {
  let k = Math.max(0, Math.round(t * 1000))
  return `${pad2(k / 60000)}:${pad2((k / 1000) % 60)}.${String(k % 1000).padStart(3, '0')}`
}
const parseT = (s) =>
  String(s)
    .trim()
    .replace('：', ':')
    .split(':')
    .reduce((v, k) => 60 * v + Number(k), 0)
const stamp = () => new Date().toLocaleString('sv-SE', { hour12: false })
function prettyFile(n) {
  return n.split(/[\\/]/).pop()
}
function markSelected(q, yes) {
  let target = typeof q === 'string' ? $(q) : q
  if (target) {
    target.classList.toggle('selected', !!yes)
    target.setAttribute('aria-pressed', !!yes)
  }
}
function svgIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach((n) => (n.outerHTML = icon(n.dataset.icon)))
}
const host = window.chrome.webview,
  waiting = new Map()
let msgId = 0,
  busyCount = 0,
  busyTimer = 0,
  toastTimer = 0,
  toastAction = null
function rpc(cmd, data = {}, files) {
  const id = ++msgId
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject })
    try {
      const msg = { cmd, id, ...data }
      if (files) host.postMessageWithAdditionalObjects(msg, files)
      else host.postMessage(msg)
    } catch (e) {
      waiting.delete(id)
      reject(e)
    }
  })
}
function fire(cmd, data = {}) {
  host.postMessage({ cmd, ...data })
}
host.addEventListener('message', (e) => {
  let m = e.data
  if (m.id && waiting.has(m.id)) {
    const p = waiting.get(m.id)
    waiting.delete(m.id)
    if (m.error) p.reject(new Error(m.error))
    else if (m.cancelled) p.reject(Object.assign(new Error(tx('已取消')), { cancelled: true }))
    else p.resolve(m.result)
    return
  }
  if (m.evt === 'progress') {
    el('busyLabel').textContent = m.text
    el('percent').textContent = `${Math.floor(m.value * 100)}%`
    $('#progress div').style.transform = 'scaleX(' + clamp(m.value) + ')'
  } else if (m.evt === 'closeSave') {
    saveProject(false).catch((e) => {
      fire('closeCancelled')
      fail(e)
    })
  } else if (m.evt === 'external')
    toast(tx('磁盘上的工程有新版本'), tx('重新读取'), () => loadMedia('reload'), 9000)
  else if (m.error) fail(new Error(m.error))
})
async function busy(title, fn, cancellable = true) {
  if (busyCount) return null
  busyCount++
  el('busyTitle').textContent = title
  el('percent').textContent = ''
  el('busyLabel').textContent = tx('准备中')
  $('#progress div').style.transform = 'scaleX(.02)'
  el('cancelJob').hidden = !cancellable
  busyTimer = setTimeout(() => {
    if (!el('busy').open) el('busy').showModal()
  }, 260)
  try {
    return await fn()
  } finally {
    clearTimeout(busyTimer)
    busyCount--
    el('busy').close()
  }
}
el('busy').addEventListener('cancel', (e) => {
  e.preventDefault()
  if (!el('cancelJob').hidden) fire('cancel')
})
el('cancelJob').onclick = () => {
  fire('cancel')
  el('busyLabel').textContent = tx('正在取消')
}
function toast(text, label = '', fn = null, ms = 3200) {
  const target = el('toast')
  target.hidden = false
  clearTimeout(toastTimer)
  target.innerHTML =
    '<span>' + esc(text) + '</span>' + (label ? `<button class="flat">${esc(label)}</button>` : '')
  if (label)
    target.querySelector('button').onclick = () => {
      target.hidden = true
      guarded(fn)
    }
  toastTimer = setTimeout(() => (target.hidden = true), ms)
}
function fail(e) {
  if (e?.cancelled) return
  console.error(e)
  const message = e?.message || String(e)
  if (el('modal').open && $('#content .errorBox')) {
    $('#content .errorBox').textContent = message
    return
  }
  dialog(
    tx('这一步没有完成'),
    `<div class="message selectable">${esc(message)}</div>`,
    [{ text: tx('知道了'), value: true, primary: true }],
    'small'
  )
}
function guarded(fn) {
  try {
    Promise.resolve(fn()).catch(fail)
  } catch (e) {
    fail(e)
  }
}
let finishDialog = null
function dismiss(value = null) {
  const f = finishDialog
  finishDialog = null
  if (el('modal').open) el('modal').close()
  if (f) f(value)
}
function dialog(
  title,
  body,
  actions = [{ text: tx('取消') }, { text: tx('确定'), value: true, primary: true }],
  cls = '',
  onOpen = null
) {
  if (finishDialog) dismiss()
  closeMenu()
  const modal = el('modal')
  modal.className = cls
  el('content').innerHTML =
    tx`<div class="dialogTop"><h2>${esc(title)}</h2><button class="flat ib" id="dismiss" title="关闭">${icon('x')}</button></div><div class="dialogBody">${body}<div class="errorBox"></div></div><div class="dialogBottom">${actions.map((a, i) => `<button data-act="${i}" class="${a.primary ? 'primary' : a.danger ? 'danger' : 'subtle'}">${esc(a.text)}</button>`).join('')}</div>`
  el('dismiss').onclick = () => dismiss()
  $$('[data-act]').forEach(
    (b) =>
      (b.onclick = () =>
        guarded(async () => {
          const a = actions[Number(b.dataset.act)]
          const result = a.get ? await a.get() : a.value
          if (result !== false || !a.get) dismiss(result ?? null)
        }))
  )
  const answer = new Promise((resolve) => (finishDialog = resolve))
  modal.showModal()
  const first = $('#content input[type=text],#content textarea')
  if (first) {
    first.focus()
    first.select()
  } else $('#content .dialogBottom button.primary')?.focus()
  if (onOpen) onOpen()
  return answer
}
el('modal').addEventListener('cancel', (e) => {
  e.preventDefault()
  dismiss()
})
el('modal').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
    e.preventDefault()
    $('#content .dialogBottom button.primary')?.click()
  }
})
const ask = (title, msg, go = tx('确认')) =>
  dialog(
    title,
    `<div class="message">${esc(msg)}</div>`,
    [{ text: tx('取消') }, { text: go, value: true, primary: true }],
    'small'
  )
const promptText = (title, label, value = '', multiline = false, max = 100) =>
  dialog(
    title,
    `<label class="field">${esc(label)}${multiline ? `<textarea id="answer" rows="4" maxlength="${max}">${esc(value)}</textarea>` : `<input id="answer" type="text" value="${esc(value)}" maxlength="${max}">`}</label>`,
    [{ text: tx('取消') }, { text: tx('确定'), primary: true, get: () => el('answer').value.trim() }],
    'small'
  )
let menuActions = []
function closeMenu() {
  el('menu').hidden = true
  menuActions = []
}
function menu(anchor, options, right = false) {
  closeMenu()
  const t = el('menu')
  menuActions = options
  t.innerHTML = options
    .map((a, i) =>
      !a
        ? '<hr>'
        : typeof a === 'string'
          ? `<div class="menuTitle">${esc(a)}</div>`
          : `<button class="flat" data-idx="${i}" ${a.disabled ? 'disabled' : ''}>${a.icon ? icon(a.icon) : ''}<span>${esc(a.text)}</span>${a.hot ? `<kbd>${esc(a.hot)}</kbd>` : ''}</button>`
    )
    .join('')
  t.hidden = false
  const box = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor
  t.style.left = clamp(right ? box.right - t.offsetWidth : box.left, 8, innerWidth - t.offsetWidth - 8) + 'px'
  t.style.top =
    clamp(
      box.bottom + t.offsetHeight + 6 < innerHeight ? box.bottom + 5 : box.top - t.offsetHeight - 5,
      8,
      innerHeight - t.offsetHeight - 8
    ) + 'px'
}
el('menu').onclick = (e) => {
  const btn = e.target.closest('[data-idx]')
  if (!btn) return
  let a = menuActions[+btn.dataset.idx]
  closeMenu()
  guarded(a.fn)
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#menu')) closeMenu()
})
let P = null,
  media = new Map(),
  defaults,
  projectFile = null,
  dirty = false,
  recent = [],
  lutNames = {},
  recoverable = false
let tab = 'color',
  sub = 'base',
  activeRegion = -1,
  activeSound = -1,
  poseKey = 'first',
  pickedTone = 0,
  curveChannel = 0,
  logSub = 'versions'
let monitorMode = 'graded',
  splitAt = 0.38,
  showGuides = false,
  regionView = 'outline',
  scopeMode = 'hist',
  scopeOpen = true,
  tool = '',
  drawing = null
let playing = false,
  looping = false,
  monitorMuted = false,
  zoom = 1,
  current = 0,
  renderSeq = 0
let undos = [],
  redos = [],
  draftTimer = null,
  draftSerial = 0,
  changedAt = 0,
  beginState = null
const asset = (path) => media.get(path)
const item = () => P?.clips[P.active],
  state = () => item()?.state,
  edit = () => state()?.edit
const clip = () => (item() ? asset(item().source)?.meta : null),
  sound = () => P?.sounds[activeSound]
const region = () => state()?.regions[activeRegion],
  grade = () => (editingLook() ? currentStyle() : (region()?.grade ?? state()?.grade))
const pose = () => edit()[poseKey]
const dur = (q) => Math.max(0, (q.end - q.start) / q.speed)
const partLen = (z) => dur(z.state.edit)
const total = () => (P ? P.clips.reduce((v, z) => v + partLen(z), 0) : 0)
function offset(i = P.active) {
  let t = 0
  for (let j = 0; j < i; j++) t += partLen(P.clips[j])
  return t
}
// Chromium truncates seeks to microseconds. At e.g. 4/24 s that can show frame 3.
// Nudge only the player's exact frame-boundary seeks, never project times or audio.
function monitorTime(time, meta) {
  if (!meta.fps || meta.audioOnly || time <= 0 || time >= meta.duration) return time
  const frame = Math.round(time * meta.fps)
  return Math.abs(time * meta.fps - frame) < 0.00001
    ? Math.min(meta.duration, frame / meta.fps + 0.00005)
    : time
}
// In/Out stay in source order. The boundary is used for a split or trim,
// while the displayed sample is the frame before the exclusive Out point.
// Match Edit.ReverseIndex and Edit.LocalAt in Model.cs.
function cutBoundary(e, seconds) {
  return e.reverse ? e.end - seconds * e.speed : e.start + seconds * e.speed
}
function reverseHead(e, fps) {
  return Math.max(0, Math.ceil(e.end * fps - 0.0001) - 1)
}
function sourceAt(e, seconds, fps) {
  if (!e.reverse || !fps) return clamp(cutBoundary(e, seconds), e.start, e.end)
  const n = Math.floor(Math.max(0, seconds) * e.speed * fps + 0.00001)
  return clamp((reverseHead(e, fps) - n) / fps, e.start, e.end)
}
function localAt(e, time, fps) {
  const distance = e.reverse ? (fps ? reverseHead(e, fps) / fps : e.end) - time : time - e.start
  return clamp(distance / e.speed, 0, dur(e))
}
function sourceTime() {
  return P ? Math.min(clip().duration, sourceAt(edit(), current - offset(), clip().fps)) : 0
}
function sourceProgress() {
  return P ? clamp((sourceTime() - edit().start) / Math.max(0.00001, edit().end - edit().start)) : 0
}
const freshPart = (m, s = clone(defaults)) => {
  s.edit.end = m.duration
  return {
    id: iid(),
    source: m.path,
    sourceName: m.name,
    sourceBytes: m.bytes,
    width: m.width,
    height: m.height,
    duration: m.duration,
    fps: m.fps,
    linked: true,
    state: s,
  }
}
const freshSound = (m, at = 0) => ({
  id: iid(),
  source: m.path,
  sourceName: m.name,
  sourceBytes: m.bytes,
  at,
  start: 0,
  end: m.duration,
  duration: m.duration,
  speed: 1,
  reverse: false,
  volume: 100,
  fadeIn: 0,
  fadeOut: 0,
  muted: false,
})
function syncP() {
  if (!P) return
  P.active = clamp(P.active, 0, P.clips.length - 1)
  const a = item()
  P.state = a.state
  P.source = a.source
  P.sourceName = a.sourceName
  P.sourceBytes = a.sourceBytes
  P.time = sourceTime()
}
function payload() {
  syncP()
  return currentDoc()
}
function versionRecord(name) {
  syncP()
  return clone({
    name,
    note: P.note,
    time: P.time,
    version: P.version,
    at: stamp(),
    state: state(),
    look: P.look ?? null,
    manualLook: P.manualLook ?? [],
    clips: P.clips,
    sounds: P.sounds,
    markers: P.markers,
    active: P.active,
  })
}
// Snapshots are immutable once archived. Share them across empty-document undos too.
function copyBlank(doc) {
  const { history, versions, ...fields } = doc
  return { ...clone(fields), history: history.slice(), versions: versions.slice() }
}
function capture() {
  if (!P) return blankDoc ? { empty: copyBlank(blankDoc) } : null
  syncP()
  const { clips, sounds, markers, active, title, version, note, versions } = P
  return {
    clips: clone(clips),
    sounds: clone(sounds),
    markers: clone(markers),
    active,
    title,
    version,
    note,
    look: clone(P.look ?? null),
    manualLook: clone(P.manualLook ?? []),
    assistantCopy: !!P.assistantCopy,
    versionLimit: versionLimit(),
    versions: versions.slice(),
    history: P.history.slice(),
    current,
    activeSound,
    activeRegion,
  }
}
// Bound every route into undo/redo, including repeated assistant trials and blank restores.
// Count shared version objects once per stack. UTF-16 JSON size is an estimate, not a heap limit.
const editSizes = new WeakMap()
function editSize(entry, snapshot = false) {
  if (!editSizes.has(entry)) {
    const data = snapshot ? { ...entry, history: undefined, versions: undefined } : entry
    editSizes.set(entry, JSON.stringify(data).length * 2)
  }
  return editSizes.get(entry)
}
function rememberEdit(stack, record, budget = 40 * 1024 * 1024) {
  stack.push(record)
  let size = 0
  const counted = new Set()
  for (let i = stack.length - 1; i >= 0; i--) {
    const doc = stack[i].empty || stack[i]
    size += editSize(doc, true)
    for (const step of [...doc.versions, ...doc.history]) {
      if (counted.has(step)) continue
      counted.add(step)
      size += editSize(step)
    }
    if (i < stack.length - 1 && (stack.length - i > 72 || size > budget)) {
      stack.splice(0, i + 1)
      break
    }
  }
}
function begin() {
  if (P && !beginState) beginState = capture()
}
function commit(name, writeLog = true) {
  if (!P || !beginState) return
  if (writeLog) {
    saveOriginal(beginState)
    protectManual(beginState)
  }
  rememberEdit(undos, beginState)
  const bytes = Math.max(1, JSON.stringify([P.clips, P.sounds, P.markers]).length * 2)
  beginState = null
  redos = []
  if (writeLog) {
    P.history.push(versionRecord(name))
    const max = Math.max(
      1,
      Math.min(
        versionLimit(),
        Math.floor(1800 / Math.max(1, P.clips.length + P.sounds.length)),
        Math.floor((12 * 1024 * 1024) / bytes)
      )
    )
    if (P.history.length > max) P.history = P.history.slice(-max)
  }
  markDirty()
}
function change(name, fn, writeLog = true) {
  if (!P) return
  pause()
  begin()
  try {
    fn()
    commit(name, writeLog)
    refresh()
  } catch (e) {
    let prev = beginState
    beginState = null
    if (prev) restore(prev)
    throw e
  }
}
function restore(s) {
  if (!s) return
  lookMode = false
  lookDraft = null
  if (s.empty) {
    let bin = s.restoreBin ? s.empty.bin : currentDoc().bin
    closeSource()
    clearPlayers()
    blankDoc = copyBlank(s.empty)
    blankDoc.bin = bin
    P = null
    current = 0
    activeSound = activeRegion = -1
    tool = ''
    drawing = null
    setBlank(true)
    return
  }
  if (!P && blankDoc) {
    P = blankDoc
    P.blank = false
    blankDoc = null
    setBlank(false)
  }
  const { current: t, activeSound: a, activeRegion: r, ...rest } = s
  Object.assign(P, rest)
  current = t
  activeSound = a
  activeRegion = r
  tool = ''
  drawing = null
  poseKey = edit().reverse ? 'last' : 'first'
  syncP()
  refresh()
}
function undo(forward = false) {
  if (!currentDoc()) return
  pause()
  let list = forward ? redos : undos,
    other = forward ? undos : redos
  if (!list.length) return
  beginState = null
  const last = list.pop(),
    here = capture()
  if (last.bin || last.restoreBin) {
    if (here.empty) here.restoreBin = true
    else here.bin = clone(P.bin)
    visibleMediaState = null
  }
  rememberEdit(other, here)
  restore(last)
  markDirty()
}
function markDirty() {
  dirty = true
  fire('dirty', { value: true })
  changedAt++
  updateTitle()
  scheduleDraft()
}
function scheduleDraft() {
  clearTimeout(draftTimer)
  const serial = ++draftSerial
  draftTimer = setTimeout(
    async () => {
      if (!dirty || !currentDoc() || serial !== draftSerial) return
      try {
        const saved = await rpc('draft', { project: payload() })
        if (!saved) return
        if (serial === draftSerial && dirty)
          el('statusLabel').textContent =
            tx('草稿已保存  ') + new Date().toLocaleTimeString('zh-CN', { hour12: false })
      } catch (e) {
        if (serial === draftSerial)
          toast(
            tx('草稿保存失败 · ') + (e.message || tx('请检查存储位置')),
            tx('存储设置'),
            storageDialog,
            7000
          )
      }
    },
    P && P.clips.length > 80 ? 2400 : 1200
  )
}
function updateTitle() {
  el('projectName').textContent = currentDoc()?.title || tx('未命名工程')
  el('projectVersion').textContent = currentDoc()?.version || ''
  el('dirty').hidden = !dirty
  el('undo').disabled = !undos.length
  el('redo').disabled = !redos.length
  el('projectLabel').title = (projectFile || tx('点击修改工程名与版本')) + (dirty ? tx('  ·  有改动') : '')
  el('statusLabel').textContent = dirty
    ? tx('有未保存的修改')
    : projectFile
      ? tx('工程已保存')
      : tx('本地编辑')
}
function refresh(keepScroll = true) {
  if (!P) return
  if (!region()) activeRegion = -1
  if (!sound()) activeSound = -1
  if (!edit().motion) poseKey = 'first'
  current = clamp(current, 0, total())
  syncP()
  updateTitle()
  syncLibraryUsage()
  paintPanel(keepScroll)
  paintTracks()
  stageSize()
  syncMedia(true)
  updateLook()
  updateControls()
}
function pointerSession(ev, move, end) {
  const id = ev.pointerId
  const mm = (e) => {
    if (e.pointerId === id) move(e)
  }
  const up = (e) => {
    if (e.pointerId !== id) return
    window.removeEventListener('pointermove', mm)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    end?.(e)
  }
  window.addEventListener('pointermove', mm)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}
