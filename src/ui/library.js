'use strict'
const selectedBin = new Set()
let srcEntry = null,
  srcRef = 0,
  anchorBin = null,
  binDragged = false,
  compactBin = false,
  sourceTick = 0
const library = () => currentDoc()?.bin || []
const binSelection = () => [...selectedBin].map((s) => library().find((a) => a.source === s)).filter(Boolean)
function toggleBin(open = document.body.classList.contains('binClosed')) {
  document.body.classList.toggle('binClosed', !open)
  markSelected('#binToggle', open)
  requestAnimationFrame(() => {
    if (P) {
      stageSize()
      paintTracks()
    }
  })
}
function libraryAdd(assets, select = true) {
  const doc = currentDoc()
  if (!doc) return
  const byPath = new Map(doc.bin.map((a) => [a.source.toLowerCase(), a]))
  let count = 0
  if (select) {
    selectedBin.clear()
    el('binType').value = 'all'
    el('findMedia').value = ''
    toggleBin(true)
  }
  for (const { meta: m } of assets) {
    let a = byPath.get(m.path.toLowerCase())
    if (!a) {
      a = {
        id: iid(),
        source: m.path,
        sourceName: m.name,
        sourceBytes: m.bytes,
        start: 0,
        end: m.duration,
        favorite: false,
      }
      doc.bin.push(a)
      byPath.set(m.path.toLowerCase(), a)
      count++
    }
    if (select) selectedBin.add(a.source)
  }
  if (select) {
    anchorBin = binSelection()[0]?.source
    if (count) markDirty()
    paintLibrary()
    $('#binGrid .picked')?.scrollIntoView({ block: 'nearest' })
    toast(count ? tx('素材箱已加入 ') + count + tx(' 项，双击可预览裁切') : tx('素材已在箱内，已为你选中'))
  }
}
function mediaInUse(path) {
  return !!(P?.clips.some((q) => q.source === path) || P?.sounds.some((q) => q.source === path))
}
function visibleMedia() {
  const query = el('findMedia').value.toLowerCase(),
    type = el('binType').value
  return library().filter((a) => {
    const m = asset(a.source)?.meta
    return (
      a.sourceName.toLowerCase().includes(query) &&
      (type === 'all' ||
        (type === 'unused' && !mediaInUse(a.source)) ||
        (type === 'favorite' && a.favorite) ||
        (type === 'video' && m && !m.audioOnly) ||
        (type === 'audio' && m?.audioOnly))
    )
  })
}
function paintLibrary() {
  visibleMediaState = usageState()
  const grid = el('binGrid'),
    all = library(),
    vis = visibleMedia()
  el('binCount').textContent = all.length
  grid.classList.toggle('tiles', compactBin)
  el('binView').innerHTML = icon(compactBin ? 'files' : 'grid-3x3')
  grid.innerHTML = vis.length
    ? vis
        .map((a) => {
          const entry = asset(a.source),
            m = entry?.meta,
            t = entry?.timeline,
            i = all.indexOf(a)
          const cut = m && (a.start > 0.0001 || a.end < m.duration - 0.0001)
          const name = esc(a.sourceName || prettyFile(a.source))
          const detail = m
            ? m.audioOnly
              ? tx('音频')
              : m.width + ' × ' + m.height + ' · ' + num(m.fps, 2) + 'p'
            : tx('文件离线')
          const span = tc(Math.max(0, a.end - a.start))
          const cover = t?.strip
            ? `<i class="poster" style="background-image:url('${posterURL(entry)}');background-size:${100 * (t.count || 1)}% 100%;background-position:${t.count > 1 ? '19.05' : '0'}% center"></i>`
            : icon(m?.audioOnly ? 'music' : 'movie')
          return tx`<div class="binCard${m ? '' : ' offline'}" draggable="${!!m}" role="option" tabindex="-1" data-binx="${i}" title="${esc(a.source)}&#10;${m ? tc(a.start) + ' → ' + tc(a.end) + tx('   双击预览，右键查看更多') : tx('原文件不可用')}">
    <div class="thumb">${cover}<span class="binDuration ${cut ? 'cut' : ''}">${span.slice(0, span.length - 4)}</span>${a.favorite ? '<b>★</b>' : ''}${mediaInUse(a.source) ? '<em></em>' : ''}</div>
    <div class="binMeta"><b>${name}</b><small>${detail}</small></div>
    <button class="flat ib quickAdd" title="将所选范围加入时间线" ${m ? '' : 'disabled'}>${icon('plus')}</button></div>`
        })
        .join('')
    : `<div class="noMedia">${icon('files')}<b>${all.length ? tx('没有匹配的素材') : tx('拖放到这里')}</b><span>${all.length ? tx('换个筛选条件试试') : tx('视频、音频或文件夹')}</span></div>`
  watchLibraryPosters(all)
  syncBinSelection()
}
function syncBinSelection() {
  const entries = binSelection(),
    one = entries[0]
  for (const card of $$('#binGrid .binCard')) {
    const a = library()[+card.dataset.binx],
      on = selectedBin.has(a?.source)
    card.classList.toggle('picked', on)
    card.setAttribute('aria-selected', String(on))
  }
  el('previewBin').disabled = entries.length !== 1 || !asset(one?.source)
  el('appendBin').disabled = !entries.length || entries.some((a) => !asset(a.source))
  el('binHint').textContent =
    entries.length > 1
      ? tx('选中 ') + entries.length + tx(' 项，按选中顺序添加')
      : one
        ? tc(one.start) + '  →  ' + tc(one.end)
        : tx('双击预览 · 拖到时间线插入')
}
function selectMedia(a, ev = {}) {
  const visible = visibleMedia()
  if (ev.shiftKey && visible.some((v) => v.source === anchorBin)) {
    const i = visible.findIndex((v) => v.source === anchorBin),
      j = visible.indexOf(a)
    if (!ev.ctrlKey) selectedBin.clear()
    for (let q of visible.slice(Math.min(i, j), Math.max(i, j) + 1)) selectedBin.add(q.source)
  } else {
    if (!ev.ctrlKey && !ev.metaKey) selectedBin.clear()
    if (selectedBin.has(a.source)) selectedBin.delete(a.source)
    else selectedBin.add(a.source)
    anchorBin = a.source
  }
  syncBinSelection()
}
function removeBinItems() {
  const picks = binSelection()
  if (picks.some((v) => mediaInUse(v.source)))
    return toast(tx('选中素材仍在时间线上，先移除相应片段即可从素材箱移除'))
  if (!picks.length) return
  if (srcEntry && picks.includes(srcEntry)) closeSource()
  currentDoc().bin = library().filter((v) => !picks.includes(v))
  selectedBin.clear()
  paintLibrary()
  markDirty()
  toast(tx('已从素材箱移除，磁盘原文件保留'))
}
async function ensureMonitors(entries) {
  const paths = [...new Set(entries.map((a) => a.source))].filter((path) => !asset(path)?.url)
  if (!paths.length) return true
  const queued = paths.map((path) => pendingMonitors.get(path)).filter(Boolean)
  if (queued.length) await Promise.all(queued)
  if (paths.every((path) => asset(path)?.url)) return true
  const data = await busy(tx('准备所选素材的预览'), () => rpc('previewItems', { paths }))
  if (!data) return false
  for (const a of data) media.set(a.meta.path, a)
  paintLibrary()
  return true
}
async function placeMedia(entries = binSelection(), index = null, soundAt = null, asAudio = false) {
  if (!currentDoc() || !entries.length || busyCount) return
  if (entries.some((a) => !asset(a.source))) return toast(tx('文件离线，请检查素材路径'))
  const clips = entries.filter((a) => !asAudio && !asset(a.source).meta.audioOnly),
    sounds = entries.filter((a) => asAudio || asset(a.source).meta.audioOnly)
  if (!P && !clips.length) return toast(tx('请先拖入一段画面，再添加独立声音'))
  if (sounds.some((a) => !asset(a.source).meta.audio)) return toast(tx('所选素材没有音轨'))
  if (clips.length + (P?.clips.length || 0) > 200 || sounds.length + (P?.sounds.length || 0) > 200)
    return toast(tx('时间线最多可有 200 个视频片段和 200 段独立声音'))
  pause()
  el('srcVideo').pause()
  closeSource()
  const first = !P,
    doc = currentDoc(),
    size = first ? doc.canvas : P.clips[0].state.edit.canvas
  const insert = clamp(index ?? doc.clips.length, 0, doc.clips.length)
  const place = () => {
    let parts = clips.map((a) => {
      const z = freshPart(asset(a.source).meta)
      Object.assign(z.state.edit, { canvas: size || 'source', start: a.start, end: a.end })
      return z
    })
    if (parts.length) {
      P.clips.splice(insert, 0, ...parts)
      P.active = insert
      activeSound = activeRegion = -1
      poseKey = 'first'
      current = offset()
    }
    let at = soundAt ?? current
    for (const a of sounds) {
      if (at >= total() - 0.001) at = 0
      let s = freshSound(asset(a.source).meta, at)
      s.start = a.start
      s.end = a.end
      P.sounds.push(s)
      at += dur(s)
      activeSound = P.sounds.length - 1
    }
    if (sounds.length) {
      activeRegion = -1
      tab = 'cut'
    }
    tool = ''
    drawing = null
  }
  if (first) {
    const was = capture()
    P = blankDoc
    blankDoc = null
    P.blank = false
    place()
    syncP()
    beginState = was
    commit(tx('加入首段画面'))
    setBlank(false)
    setMode('graded')
    refresh(false)
  } else change(clips.length ? tx('从素材箱加入片段') : tx('从素材箱加入声音'), place)
  requestAnimationFrame(() => {
    const area = el('trackScroll')
    if (P)
      area.scrollLeft = Math.max(
        0,
        (trackWidth() * current) / Math.max(0.001, total()) - area.clientWidth * 0.33
      )
  })
  if (sounds.length && sound().at + dur(sound()) > total() + 0.02) toast(tx('声音已加入，导出到画面结束处'))
}
function libraryKey(e, k) {
  if (srcEntry && !(e.ctrlKey || e.metaKey)) {
    const act = {
      ' ': 'srcPlay',
      escape: 'sourceClose',
      i: 'srcIn',
      o: 'srcOut',
      enter: 'srcAdd',
      arrowright: 'srcRight',
      arrowleft: 'srcLeft',
      home: 'srcHome',
      end: 'srcEnd',
    }[k]
    if (act) {
      e.preventDefault()
      if (!e.repeat || k.startsWith('arrow')) guarded(() => libraryCommand(act))
    }
    return true
  }
  if (e.target.closest?.('#binGrid') && currentDoc()) {
    if ((e.ctrlKey || e.metaKey) && k === 'a') {
      e.preventDefault()
      selectedBin.clear()
      for (const a of visibleMedia()) selectedBin.add(a.source)
      syncBinSelection()
      return true
    }
    if (k === 'delete' || k === 'backspace') {
      e.preventDefault()
      removeBinItems()
      return true
    }
    if (k === 'enter') {
      e.preventDefault()
      guarded(() => (e.shiftKey ? placeMedia() : previewSource()))
      return true
    }
  }
  return false
}
function libraryCommand(k) {
  if (k === 'binToggle') return toggleBin()
  if (k === 'binView') {
    compactBin = !compactBin
    paintLibrary()
    return
  }
  if (k === 'previewBin') return previewSource()
  if (k === 'appendBin') return placeMedia()
  if (k === 'sourceClose') return closeSource()
  if (!srcEntry) return
  const v = el('srcVideo'),
    a = srcEntry,
    m = asset(a.source).meta
  const step = m.audioOnly ? 0.01 : 1 / m.fps
  if (k === 'srcPlay') {
    if (!v.paused) return v.pause()
    if (v.currentTime < a.start - 0.001 || v.currentTime >= a.end - 0.005)
      v.currentTime = monitorTime(a.start, m)
    return v.play()
  }
  if (k === 'srcAdd') return placeMedia([a])
  v.pause()
  if (k === 'srcLeft' || k === 'srcRight')
    v.currentTime = monitorTime(clamp(v.currentTime + (k === 'srcRight' ? step : -step), 0, m.duration), m)
  else if (k === 'srcHome') v.currentTime = monitorTime(a.start, m)
  else if (k === 'srcEnd') v.currentTime = monitorTime(Math.max(a.start, a.end - step), m)
  else if (k === 'srcReset') {
    a.start = 0
    a.end = m.duration
    v.currentTime = 0
    markDirty()
  } else if (k === 'srcIn' || k === 'srcOut') setSourceCut(k === 'srcIn', v.currentTime)
  paintSourceTime()
}
async function previewSource(a = binSelection()[0]) {
  if (!a || !asset(a.source)) return
  pause()
  closeSource()
  const token = ++srcRef
  if (!(await ensureMonitors([a])) || token !== srcRef) return
  srcEntry = a
  selectMedia(a)
  let entry = asset(a.source),
    c = entry.meta,
    v = el('srcVideo')
  el('sourceDesk').hidden = false
  document.body.classList.add('inSource')
  el('srcName').textContent = c.name
  el('srcName').title = a.source
  el('srcWave').hidden = !c.audioOnly
  v.hidden = c.audioOnly
  const mix = P?.sounds.find((s) => s.source === a.source && !s.muted)
  v.volume = monitorMuted ? 0 : clamp(mix ? mix.volume / 100 : 1)
  v.onloadedmetadata = () => {
    if (token === srcRef) {
      v.currentTime = monitorTime(a.start, c)
      paintSourceTime()
    }
  }
  v.onerror = () => {
    if (token === srcRef && srcEntry) {
      closeSource()
      toast(tx('无法读取该素材的预览，请检查媒体解码组件'))
    }
  }
  v.src = entry.url
  const strip = el('sourceStrip')
  strip.style.backgroundImage = c.audioOnly
    ? 'none'
    : 'url("data:image/jpeg;base64,' + entry.timeline.strip + '")'
  if (c.audioOnly)
    requestAnimationFrame(() => waveform(el('wavePreview'), entry, { start: 0, end: c.duration }))
  paintSourceTime()
  el('srcPlay').focus({ preventScroll: true })
}
function closeSource() {
  const v = el('srcVideo')
  srcRef++
  cancelAnimationFrame(sourceTick)
  srcEntry = null
  if (v.hasAttribute('src')) {
    v.onerror = null
    v.onloadedmetadata = null
    v.pause()
    v.removeAttribute('src')
    v.load()
  }
  el('sourceDesk').hidden = true
  document.body.classList.remove('inSource')
}
function paintSourceTime() {
  if (!srcEntry) return
  let a = srcEntry,
    v = el('srcVideo'),
    len = asset(a.source).meta.duration
  el('selectedSource').style.left = (a.start / len) * 100 + '%'
  el('selectedSource').style.width = ((a.end - a.start) / len) * 100 + '%'
  el('sourceNeedle').style.left = clamp(v.currentTime / len) * 100 + '%'
  el('srcCurrent').textContent = tc(v.currentTime) + ' / ' + tc(len)
  el('srcLength').textContent = tc(a.start) + ' → ' + tc(a.end) + ' · ' + tc(a.end - a.start)
  el('binHint').textContent = tc(a.start) + '  →  ' + tc(a.end)
}
function setSourceCut(left, t) {
  const a = srcEntry,
    m = asset(a.source).meta,
    step = Math.min(m.duration, m.audioOnly ? 0.01 : 1 / m.fps)
  const time = m.audioOnly ? rnd(t) : Math.round(t * m.fps) / m.fps
  if (left) a.start = clamp(time, 0, a.end - step)
  else a.end = clamp(time, a.start + step, m.duration)
  markDirty()
  paintSourceTime()
}
el('srcVideo').onplay = () => {
  el('srcPlay').innerHTML = icon('player-pause')
  const run = () => {
    if (!srcEntry) return
    const v = el('srcVideo')
    if (v.currentTime >= srcEntry.end - 0.0005) {
      v.pause()
      v.currentTime = srcEntry.end
    }
    paintSourceTime()
    if (!v.paused) sourceTick = requestAnimationFrame(run)
  }
  cancelAnimationFrame(sourceTick)
  run()
}
el('srcVideo').onpause = () => {
  el('srcPlay').innerHTML = icon('player-play')
  paintSourceTime()
}
el('srcVideo').onseeked = paintSourceTime
el('srcVideo').onclick = () => guarded(() => libraryCommand('srcPlay'))
el('sourceStrip').onpointerdown = (e) => {
  if (!srcEntry) return
  e.preventDefault()
  let a = srcEntry,
    m = asset(a.source).meta,
    r = el('sourceStrip').getBoundingClientRect(),
    v = el('srcVideo')
  v.pause()
  const id = e.target.id
  const move = (ev) => {
    if (srcEntry !== a) return
    let t = clamp((ev.clientX - r.left) / r.width) * m.duration
    if (id === 'dragIn' || id === 'dragOut') {
      setSourceCut(id === 'dragIn', t)
      t = id === 'dragIn' ? a.start : a.end
    }
    v.currentTime = monitorTime(t, m)
    paintSourceTime()
  }
  move(e)
  pointerSession(e, move, () => {
    if (srcEntry) paintLibrary()
  })
}
for (const n of ['findMedia', 'binType'])
  el(n).oninput = () => {
    selectedBin.clear()
    paintLibrary()
  }
const gridEl = el('binGrid')
function cardEntry(e) {
  const card = e.target.closest('.binCard')
  return card ? library()[+card.dataset.binx] : null
}
gridEl.onclick = (e) =>
  guarded(() => {
    const a = cardEntry(e)
    if (!a) return
    if (e.target.closest('button')) return placeMedia([a])
    if (srcEntry && a !== srcEntry) closeSource()
    selectMedia(a, e)
    gridEl.focus({ preventScroll: true })
  })
gridEl.ondblclick = (e) => {
  const a = cardEntry(e)
  if (a && !e.target.closest('button')) guarded(() => previewSource(a))
}
gridEl.oncontextmenu = (e) => {
  e.preventDefault()
  const a = cardEntry(e)
  if (!a) return
  if (!selectedBin.has(a.source)) selectMedia(a)
  const many = binSelection(),
    one = many.length === 1,
    unavailable = many.some((x) => !asset(x.source))
  menu({ left: e.clientX, top: e.clientY, bottom: e.clientY }, [
    {
      text: tx('预览与裁切'),
      icon: 'player-play',
      fn: () => previewSource(a),
      disabled: !one || unavailable,
    },
    { text: tx('加入时间线'), icon: 'plus', fn: () => placeMedia(), disabled: unavailable },
    {
      text: tx('仅添加声音'),
      icon: 'music',
      fn: () => placeMedia(many, null, null, true),
      disabled: !P || many.some((x) => !asset(x.source)?.meta.audio),
    },
    null,
    {
      text: a.favorite ? tx('取消收藏') : tx('收藏素材'),
      icon: 'flag-3',
      fn: () => {
        const liked = !a.favorite
        for (const x of many) x.favorite = liked
        markDirty()
        paintLibrary()
      },
    },
    { text: tx('从素材箱移除'), icon: 'trash', hot: 'Del', fn: removeBinItems },
  ])
}
gridEl.ondragstart = (e) => {
  const a = cardEntry(e)
  if (!a || !asset(a.source)) {
    e.preventDefault()
    return
  }
  if (!selectedBin.has(a.source)) selectMedia(a)
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData('application/x-jingjian-media', 'bin')
  binDragged = true
}
function endMediaDrag() {
  el('insertGuide').hidden = true
  el('trackWrap').classList.remove('receiving')
  binDragged = false
}
gridEl.ondragend = endMediaDrag
function dropWhere(e) {
  if (!P) return { index: 0, time: 0, at: 0 }
  let time = posTime(e),
    j = atClip(time),
    index = j + (time > offset(j) + partLen(P.clips[j]) * 0.5 ? 1 : 0)
  const audio = binSelection().every((q) => asset(q.source)?.meta.audioOnly)
  return { index, time, at: audio ? time : offset(index) }
}
el('trackWrap').ondragover = (e) => {
  if (!binDragged) return
  e.preventDefault()
  e.stopPropagation()
  e.dataTransfer.dropEffect = 'copy'
  const area = el('trackWrap'),
    line = el('insertGuide'),
    r = el('trackInner').getBoundingClientRect(),
    w = area.getBoundingClientRect()
  const loc = dropWhere(e)
  area.classList.add('receiving')
  line.hidden = !P
  if (P) line.style.left = clamp(r.left - w.left + (loc.at / total()) * r.width, 2, w.width - 2) + 'px'
}
el('trackWrap').ondragleave = (e) => {
  if (!el('trackWrap').contains(e.relatedTarget)) {
    el('insertGuide').hidden = true
    el('trackWrap').classList.remove('receiving')
  }
}
el('trackWrap').ondrop = (e) => {
  if (!binDragged) return
  e.preventDefault()
  e.stopPropagation()
  const { index, time } = dropWhere(e)
  endMediaDrag()
  guarded(() => placeMedia(binSelection(), index, time))
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (srcEntry && e.target.closest('#timeline,aside,#transport,#viewerBar')) closeSource()
  },
  true
)
