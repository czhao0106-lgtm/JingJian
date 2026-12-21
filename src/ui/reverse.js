'use strict'
// WebView2 plays short reversed media windows at a positive rate. A paused
// playhead can still use the normal monitor to scrub without re-encoding.
const reverseWindows = new Map()
const failedPrefetch = new Set()
let reverseWait = null
function forgetWindow(w) {
  reverseWindows.delete(w.key)
  if (!w.url) return
  const node = vids.get(w.url)
  if (node) {
    vids.delete(w.url)
    if (decodedVideo === node) decodedVideo = null
    releaseNode(node)
  }
  for (const [id, n] of voices)
    if (n.getAttribute('src') === w.url) {
      voices.delete(id)
      releaseNode(n)
    }
  fire('releaseReverse', { tag: w.tag })
}
function trimWindows() {
  if (reverseWindows.size <= 8) return
  // A waiting voice is paused, so looking only at HTMLMediaElement.paused
  // can continuously evict and recreate takes in a multi-track project.
  const keep = new Set()
  if (playing && P) {
    if (edit().reverse) keep.add(reverseRange(item().source, edit(), current - offset(), false, false)?.key)
    for (const s of P.sounds)
      if (activeReverseSound(s)) keep.add(reverseRange(s.source, s, current - s.at, true, false)?.key)
  }
  for (const w of reverseWindows.values()) {
    if (reverseWindows.size <= Math.max(8, keep.size + 5)) break
    if (!w.url || keep.has(w.key) || w === reverseWait || video?.jjWindow === w) continue
    if ([...voices.values()].some((n) => !n.paused && n.getAttribute('src') === w.url)) continue
    forgetWindow(w)
  }
}
function clearReverse() {
  reverseWait = null
  for (const w of reverseWindows.values()) forgetWindow(w)
}
function stopWaitingReverse() {
  if (reverseWait) el('monitorWait').hidden = true
  reverseWait = null
}
function waitForReverse(w) {
  if (video) video.pause()
  for (const n of voices.values()) n.pause()
  video = null
  reverseWait = w
  el('monitorWait').hidden = false
  el('monitorLabel').textContent = tx('正在准备倒放预览')
}
function reverseFailed(w, detail) {
  const visible = reverseWait === w || video?.jjWindow === w
  if (!visible) failedPrefetch.add(w.key)
  if (visible) {
    pause()
    if (video?.jjWindow === w) video = null
    toast(tx('倒放预览失败') + (detail ? ' · ' + detail : ''), tx('重试'), () => togglePlay(), 9000)
  }
  forgetWindow(w)
}
function reverseRange(path, e, elapsed, audioOnly, next) {
  const meta = asset(path)?.meta
  if (!meta) return null
  const span = audioOnly ? 12 : Math.max(1, Math.min(120, Math.floor(4 * meta.fps))) / meta.fps
  const length = e.end - e.start
  const distance = clamp(elapsed * e.speed, 0, Math.max(0, length - 0.00001))
  const index = Math.floor((distance + 0.000001) / span) + (next ? 1 : 0)
  const skipped = index * span
  if (skipped >= length - 0.000001) return null
  const start = Math.max(e.start, e.end - skipped - span),
    end = e.end - skipped
  // Include the trim and offset: identical source ranges can occur at
  // different positions following a split.
  const key = JSON.stringify([path, audioOnly, e.start, e.end, index])
  return { key, start, end, skipped }
}
function reverseWindow(path, e, elapsed, audioOnly = false, next = false, preload = next) {
  const range = reverseRange(path, e, elapsed, audioOnly, next)
  if (!range) return null
  const { key, start, end, skipped } = range
  if (preload && failedPrefetch.has(key)) return null
  let w = reverseWindows.get(key)
  if (w) {
    reverseWindows.delete(key)
    reverseWindows.set(key, w)
    return w
  }
  const more = start - e.start > 0.000001
  w = { key, path, skipped, seconds: end - start, more, audioOnly }
  reverseWindows.set(key, w)
  rpc('reverseMonitor', { path, start, end, audioOnly })
    .then((data) => {
      if (reverseWindows.get(key) !== w || !P || !data) {
        if (data?.tag) fire('releaseReverse', { tag: data.tag })
        if (reverseWindows.get(key) === w) reverseFailed(w)
        return
      }
      Object.assign(w, data)
      if (playing && reverseWait === w) syncMedia(true)
      else if (playing && !audioOnly && next) player(path, w)
      trimWindows()
    })
    .catch((err) => {
      if (reverseWindows.get(key) === w) reverseFailed(w, err.message)
    })
  return w
}
function activeReverseSound(s) {
  return !s.muted && s.reverse && current >= s.at && current < s.at + dur(s) - 0.000001 && s.at < total()
}
function needReverseSound() {
  // Wait before starting the take, so an independently reversed track
  // cannot miss its first beats while its monitor is being prepared.
  if (!playing) return false
  let pending = null
  for (const s of P.sounds) {
    if (!activeReverseSound(s)) continue
    const w = reverseWindow(s.source, s, current - s.at, true)
    if (w && !w.url) pending = w
  }
  if (pending) waitForReverse(pending)
  return !!pending
}
function finishVideoWindow(node) {
  if (node !== video || !playing || !P) return
  const w = node.jjWindow
  if (w?.more) {
    const t = offset() + (w.skipped + w.seconds) / edit().speed
    if (reviewClip && t >= reviewClip.last) return finishMarker()
    go(t, true, P.active)
  } else advance()
}
