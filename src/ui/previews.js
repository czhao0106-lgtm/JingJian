'use strict'
// Keep selection changes independent of filmstrip decoding and waveform layout.
let tracksSignature = null,
  visibleMediaState = null,
  monitorGeneration = 0,
  monitorRefresh = 0,
  monitorFailed = new Set()
const pendingMonitors = new Map()
const posterURLs = new Set()
function posterURL(a) {
  if (!a?.timeline?.strip) return ''
  if (!a.posterURL) {
    a.posterURL = URL.createObjectURL(new Blob([bytes64(a.timeline.strip)], { type: 'image/jpeg' }))
    posterURLs.add(a.posterURL)
  }
  return a.posterURL
}
// Large bins get poster frames as cards approach the viewport. A single background
// request shares the two native monitor slots. A fast scroll drops stale requests.
const posterQueue = new Set()
let posterTimer = 0,
  posterRunning = false
const posterObserver = new IntersectionObserver(
  (events) => {
    for (const { target, isIntersecting } of events) {
      if (isIntersecting && target.isConnected) posterQueue.add(target)
      else posterQueue.delete(target)
    }
    schedulePoster()
  },
  { root: el('binGrid'), rootMargin: '125px 0px' }
)
function clearPosterQueue() {
  posterObserver.disconnect()
  posterObserver.takeRecords()
  posterQueue.clear()
  clearTimeout(posterTimer)
  posterTimer = 0
}
function watchLibraryPosters(items) {
  clearPosterQueue()
  if (!items.some((a) => asset(a.source)?.timeline?.lazyPoster)) return
  for (const card of $$('#binGrid .binCard')) {
    const entry = asset(items[+card.dataset.binx]?.source)
    if (entry?.timeline?.lazyPoster && !entry.url) posterObserver.observe(card)
  }
}
function schedulePoster(delay = 65) {
  if (posterQueue.size && !posterRunning && !posterTimer) posterTimer = setTimeout(loadNextPoster, delay)
}
async function loadNextPoster() {
  posterTimer = 0
  if (busyCount || playing || pendingMonitors.size) return schedulePoster(260)
  const card = posterQueue.values().next().value
  if (!card) return
  posterQueue.delete(card)
  posterObserver.unobserve(card)
  const index = +card.dataset.binx
  const path = library()[index]?.source
  const entry = asset(path)
  if (!card.isConnected || !entry?.timeline?.lazyPoster || entry.url) return schedulePoster(1)
  posterRunning = true
  try {
    const strip = await rpc('poster', { path })
    if (asset(path) !== entry || entry.url || typeof strip !== 'string') return
    entry.timeline.lazyPoster = false
    if (!strip) return
    entry.timeline.strip = strip
    entry.timeline.count = 1
    // A filter, language change or monitor completion may have rebuilt the list.
    if (library()[index]?.source !== path) return
    const iconNode = $(`#binGrid .binCard[data-binx="${index}"] .thumb > .ico`)
    if (!iconNode) return
    const image = document.createElement('i')
    image.className = 'poster'
    image.style.backgroundImage = `url("${posterURL(entry)}")`
    image.style.backgroundSize = '100% 100%'
    iconNode.replaceWith(image)
  } catch {
    // A missing poster is cosmetic. Leave the fallback icon and allow direct playback.
  } finally {
    posterRunning = false
    schedulePoster(8)
  }
}
function clearMediaCache() {
  clearPosterQueue()
  monitorGeneration++
  pendingMonitors.clear()
  monitorFailed.clear()
  for (const url of posterURLs) URL.revokeObjectURL(url)
  posterURLs.clear()
  tracksSignature = visibleMediaState = null
  cancelAnimationFrame(monitorRefresh)
  monitorRefresh = 0
  el('monitorWait').hidden = true
}
function referencedPaths() {
  const doc = currentDoc()
  const paths = new Set()
  if (!doc) return paths
  function add(refs) {
    for (const ref of refs || []) if (ref.source) paths.add(ref.source.toLowerCase())
  }
  add(doc.bin)
  for (const entry of [doc, ...(doc.versions || []), ...(doc.history || [])]) {
    add(entry.originalBin)
    add(entry.clips)
    add(entry.sounds)
  }
  return paths
}
function assertCapacity(incoming) {
  const paths = referencedPaths()
  const count = paths.size
  for (const a of incoming) paths.add(a.meta.path.toLowerCase())
  if (paths.size > 500)
    throw Error(
      tx`本次导入未加入工程。还可添加 ${Math.max(0, 500 - count)} 个不同素材，含历史和版本最多 500 个。`
    )
}
function usageState() {
  return JSON.stringify([
    library().length,
    [...new Set([...(P?.clips || []), ...(P?.sounds || [])].map((a) => a.source))].sort(),
  ])
}
function syncLibraryUsage() {
  if (visibleMediaState !== usageState()) paintLibrary()
}
function syncTrackSelection() {
  for (const node of $$('.seg.active')) node.classList.remove('active')
  const selector = activeSound >= 0 ? `.sound[data-i="${activeSound}"]` : `.picture[data-i="${P.active}"]`
  $('#lanes ' + selector)?.classList.add('active')
  updateControls()
}
function tracksKey() {
  return JSON.stringify([
    zoom,
    el('trackWrap').clientWidth,
    el('trackWrap').clientHeight,
    devicePixelRatio,
    P.clips.map((a) => {
      let e = a.state.edit
      return [
        a.id,
        a.source,
        e.start,
        e.end,
        e.speed,
        !!e.reverse,
        e.volume === 0,
        a.linked,
        a.lockGrade,
        a.lockEdit,
        !!asset(a.source)?.url,
      ]
    }),
    P.sounds.map((a) => [
      a.id,
      a.source,
      a.start,
      a.end,
      a.speed,
      !!a.reverse,
      a.at,
      a.muted,
      a.lockEdit,
      a.volume === 0,
      !!asset(a.source)?.url,
    ]),
    P.markers,
  ])
}
let dragLayoutHandle = 0
function dragTrackLayout() {
  if (dragLayoutHandle) return
  dragLayoutHandle = requestAnimationFrame(() => {
    dragLayoutHandle = 0
    if (!timelineDragging || !P) return
    tracksSignature = null
    const time = total() || 1
    let at = 0
    for (const node of $$('#lanes .seg')) {
      const audio = node.classList.contains('sound'),
        index = +node.dataset.i
      const part = audio ? P.sounds[index] : P.clips[index]
      if (!part) continue
      const left = audio ? part.at : at
      const length = audio ? dur(part) : partLen(part)
      const width = Math.max(0, (Math.min(length, time - left) * 100) / time)
      node.style.left = (left * 100) / time + '%'
      node.style.width = `calc(${width}% - ${width < 2 ? 0 : 1}px)`
      if (!audio) at += length
    }
    updateCursor()
  })
}
function cancelMonitors() {
  monitorGeneration++
  clearReverse()
  pendingMonitors.clear()
  fire('cancelMonitor')
  pause()
  el('monitorWait').hidden = true
  toast(tx('已停止准备预览。点播放可重试。'))
}
function monitorFor(path, visible = false) {
  const previous = asset(path)
  if (!previous || previous.url || monitorFailed.has(path)) return
  if (visible) {
    el('monitorWait').hidden = false
    el('monitorLabel').textContent = tx('正在准备预览 · ') + previous.meta.name
  }
  if (pendingMonitors.has(path)) return pendingMonitors.get(path)
  // Only start the current, adjacent or audible media. Re-evaluate after each job.
  if (pendingMonitors.size >= 2) return
  const generation = monitorGeneration
  const task = rpc('monitor', { path })
    .then((a) => {
      if (!a || generation !== monitorGeneration || !P || asset(path) !== previous) return
      media.set(path, a)
      if (previous.posterURL) {
        URL.revokeObjectURL(previous.posterURL)
        posterURLs.delete(previous.posterURL)
      }
      tracksSignature = null
      if (!monitorRefresh)
        monitorRefresh = requestAnimationFrame(() => {
          monitorRefresh = 0
          if (!P) return
          paintTracks()
          paintLibrary()
        })
    })
    .catch((e) => {
      if (generation !== monitorGeneration || e.cancelled) return
      monitorFailed.add(path)
      if (P && (item().source === path || P.sounds.some((s) => s.source === path))) {
        if (item().source === path) pause()
        toast(
          tx('预览未完成 · ') + e.message,
          tx('重试'),
          () => {
            monitorFailed.delete(path)
            syncMedia(true)
          },
          10000
        )
      }
    })
    .finally(() => {
      if (generation !== monitorGeneration) return
      pendingMonitors.delete(path)
      if (!P) return
      if (item().source === path || !asset(item().source)?.url) syncMedia(true)
      else syncVoices(true)
      if (!pendingMonitors.has(item().source) && monitorFailed.has(item().source))
        el('monitorWait').hidden = true
    })
  pendingMonitors.set(path, task)
  return task
}
function warmNext() {
  const next = P?.clips[P.active + 1]
  if (next?.state.edit.reverse && playing) {
    const w = reverseWindow(next.source, next.state.edit, 0, false, false, true)
    if (w?.url) player(next.source, w)
  } else if (next && !asset(next.source)?.url) monitorFor(next.source)
}
