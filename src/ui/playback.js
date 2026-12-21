'use strict'
const vids = new Map(),
  voices = new Map(),
  gains = new WeakMap()
let audioCtx = null,
  tickHandle = 0,
  playToken = 0,
  playWarning = false
function setGain(node, v) {
  if (!node) return
  v = monitorMuted ? 0 : clamp(v, 0, 2)
  if (audioCtx?.state === 'running') {
    try {
      if (!gains.has(node)) {
        const src = audioCtx.createMediaElementSource(node),
          gain = audioCtx.createGain()
        gain.gain.value = v
        src.connect(gain)
        gain.connect(audioCtx.destination)
        gains.set(node, gain)
      }
      node.volume = 1
      node.muted = false
      gains.get(node).gain.setTargetAtTime(v, audioCtx.currentTime, 0.006)
      return
    } catch (err) {
      console.warn(err)
    }
  }
  node.volume = clamp(v)
  node.muted = v <= 0
}
function releaseNode(n) {
  n.pause()
  n.removeAttribute('src')
  n.load()
  n.remove()
  if (gains.has(n)) {
    gains.get(n).disconnect()
    gains.delete(n)
  }
}
function clearPlayers() {
  pause()
  video = null
  clearReverse()
  decodedVideo = null
  for (const n of [...vids.values(), ...voices.values()]) releaseNode(n)
  vids.clear()
  voices.clear()
}
function player(source, windowPart = null) {
  const data = asset(source)
  const url = windowPart?.url || data?.url
  if (!url) return null
  if (vids.has(url)) return vids.get(url)
  const v = document.createElement('video')
  v.jjWindow = windowPart
  v.crossOrigin = 'anonymous'
  v.preload = 'auto'
  v.playsInline = true
  v.preservesPitch = true
  v.addEventListener('error', () =>
    guarded(async () => {
      if (windowPart && v.getAttribute('src') && reverseWindows.get(windowPart.key) === windowPart)
        return reverseFailed(windowPart)
      if (!v.getAttribute('src') || !P || item().source !== source || data.url !== v.getAttribute('src'))
        return
      pause()
      if (data.failed)
        return fail(Error(tx('无法播放当前代理文件。请确认本机安装了 H.264 视频解码组件。原片仍然保留。')))
      data.failed = true
      const url = await busy(tx('正在转换为兼容预览'), () => rpc('previewFix', { path: source }))
      if (url) {
        data.url = url
        syncMedia(true)
      }
    })
  )
  v.addEventListener('loadedmetadata', () => {
    if (v === video && P) syncMedia(true)
  })
  for (const evt of ['seeked', 'loadeddata', 'canplay'])
    v.addEventListener(evt, () => {
      if (v === video) {
        needsTexture = true
        requestDraw()
      }
    })
  v.addEventListener('ended', () => {
    if (v.ended && !v.seeking) finishVideoWindow(v)
  })
  v.src = url
  el('players').append(v)
  vids.set(url, v)
  if (vids.size > 5) {
    for (let [key, node] of vids)
      if (node !== video && node !== v) {
        vids.delete(key)
        releaseNode(node)
        break
      }
  }
  return v
}
function volumeAt(s, t) {
  let v = s.muted ? 0 : s.volume / 100
  const pos = t - s.at
  if (s.fadeIn > 0) v *= clamp(pos / s.fadeIn)
  if (s.fadeOut > 0) v *= clamp((dur(s) - pos) / s.fadeOut)
  return v
}
function playNode(n) {
  if (!n || !playing) return
  const token = playToken
  n.play().catch((e) => {
    if (e.name === 'AbortError' || token !== playToken || !playing) return
    if (n === video) pause()
    if (!playWarning) {
      toast(tx('预览播放中断，请重新播放或检查素材'))
      playWarning = true
    }
  })
}
function syncVoices(force = false) {
  if (!P) return
  let live = new Set()
  const prefetchSound = P.sounds.length <= 3 || P.sounds.filter(activeReverseSound).length <= 3
  for (const s of P.sounds) {
    if (s.muted || current < s.at || current >= s.at + dur(s) || s.at >= total()) continue
    if (s.reverse && (!playing || !activeReverseSound(s))) continue
    const part = s.reverse ? reverseWindow(s.source, s, current - s.at, true) : null
    if (part && !part.url) return waitForReverse(part)
    if (part?.more && prefetchSound) reverseWindow(s.source, s, current - s.at, true, true)
    live.add(s.id)
    let n = voices.get(s.id),
      url = part?.url || asset(s.source)?.url
    if (!url) {
      monitorFor(s.source)
      continue
    }
    if (!n || n.getAttribute('src') !== url) {
      if (n) releaseNode(n)
      n = document.createElement('audio')
      n.crossOrigin = 'anonymous'
      n.preload = 'auto'
      n.preservesPitch = true
      if (part)
        n.addEventListener('error', () => {
          if (voices.get(s.id) === n && n.getAttribute('src') && reverseWindows.get(part.key) === part) {
            pause()
            forgetWindow(part)
            toast(tx('倒放预览失败'), tx('重试'), () => togglePlay())
          }
        })
      n.src = url
      el('players').append(n)
      voices.set(s.id, n)
    }
    const t = (part ? -part.skipped : s.start) + Math.max(0, current - s.at) * s.speed
    if (force || Math.abs(n.currentTime - t) > 0.12) {
      if (!n.seeking || force)
        try {
          n.currentTime = t
        } catch {}
    }
    if (n.playbackRate !== s.speed) n.playbackRate = s.speed
    setGain(n, volumeAt(s, current))
    if (playing && n.paused && !n.ended) playNode(n)
    if (!playing && !n.paused) n.pause()
  }
  for (const [key, n] of voices)
    if (!live.has(key)) {
      n.pause()
      if (!P.sounds.some((z) => z.id === key) || voices.size > 12) {
        voices.delete(key)
        releaseNode(n)
      }
    }
}
function syncMedia(force = false) {
  if (!P || !clip()) return
  stopWaitingReverse()
  const e = edit(),
    elapsed = current - offset()
  const part = e.reverse && playing ? reverseWindow(item().source, e, elapsed) : null
  if (part && !part.url) return waitForReverse(part)
  if (needReverseSound()) return
  const v = player(item().source, part)
  if (!v) {
    if (video) video.pause()
    for (const n of voices.values()) n.pause()
    video = null
    if (monitorFailed.has(item().source)) {
      pause()
      el('monitorWait').hidden = true
      toast(tx('监看文件不可用'), tx('重试'), () => {
        monitorFailed.delete(item().source)
        syncMedia(true)
      })
      return
    }
    monitorFor(item().source, true)
    return
  }
  el('monitorWait').hidden = true
  const switched = v !== video
  if (switched) {
    if (video) video.pause()
    video = v
    needsTexture = true
  }
  if (v.playbackRate !== e.speed) v.playbackRate = e.speed
  setGain(v, item().linked ? e.volume / 100 : 0)
  const target = part
    ? monitorTime(clamp(elapsed * e.speed - part.skipped, 0, part.seconds), clip())
    : monitorTime(clamp(sourceTime(), 0, Math.max(0, clip().duration - 0.5 / clip().fps)), clip())
  if (part?.more) reverseWindow(item().source, e, elapsed, false, true)
  if (force || switched || !playing) {
    if (Math.abs(v.currentTime - target) > 0.0007)
      try {
        v.currentTime = target
      } catch {}
    needsTexture = true
  }
  if (playing && v.paused) playNode(v)
  if (!playing && !v.paused) v.pause()
  syncVoices(force || switched)
  if (playing || switched) warmNext()
  requestDraw()
}
let reviewClip = null
function paintReview() {
  for (const node of document.querySelectorAll('[data-reviewclip]')) {
    const on = reviewClip && Number(node.dataset.reviewclip) === reviewClip.i
    node.innerHTML = icon(on ? 'player-pause' : 'player-play') + (on ? tx('停止') : tx('回看'))
  }
}
function finishMarker() {
  if (!reviewClip) return
  const r = reviewClip
  pause()
  go(r.cursor, false, r.index)
}
async function auditionMarker(i) {
  const m = P?.markers?.[i]
  if (!m) return
  if (reviewClip?.i === i) {
    finishMarker()
    return
  }
  const cursor = markerTime(m)
  if (cursor < 0) return
  const index = m.clipId ? P.clips.findIndex((c) => c.id === m.clipId) : atClip(cursor)
  if (index < 0) return
  const start = offset(index),
    end = start + partLen(P.clips[index])
  const first = end - start > 8 ? Math.max(start, cursor - 3.5) : start
  const last = end - start > 8 ? Math.min(end, cursor + 3.5) : end
  if (last - first < 0.02) return
  go(first, false, index)
  reviewClip = { i, index, cursor, last }
  paintReview()
  await togglePlay()
}
function pause() {
  stopWaitingReverse()
  if (reviewClip) {
    reviewClip = null
    paintReview()
  }
  playing = false
  failedPrefetch.clear()
  playToken++
  cancelAnimationFrame(tickHandle)
  if (video) video.pause()
  for (const n of voices.values()) n.pause()
  trimWindows()
  el('play').innerHTML = icon('player-play')
}
async function togglePlay() {
  if (!P) return
  if (playing) return pause()
  if (tool) {
    tool = ''
    drawing = null
    paintPanel()
  }
  try {
    if (!audioCtx) audioCtx = new AudioContext()
    if (audioCtx.state === 'suspended') await audioCtx.resume()
  } catch {}
  if (current >= total() - 0.01) go(0, true)
  playing = true
  playWarning = false
  playToken++
  el('play').innerHTML = icon('player-pause')
  syncMedia(true)
  tickHandle = requestAnimationFrame(tick)
}
function advance() {
  if (!playing || !P) return
  if (reviewClip) return finishMarker()
  if (P.active + 1 < P.clips.length) go(offset(P.active + 1), true, P.active + 1)
  else if (looping) go(0, true, 0)
  else {
    pause()
    go(total(), true, P.clips.length - 1)
  }
}
function tick() {
  if (!P || !playing) return
  if (!video) {
    tickHandle = requestAnimationFrame(tick)
    return
  }
  if (video.readyState >= 2 && !video.seeking) {
    const w = video.jjWindow
    if (video.ended || video.currentTime >= (w?.seconds ?? edit().end) - 0.001) finishVideoWindow(video)
    else {
      const position = w ? w.skipped + video.currentTime : video.currentTime - edit().start
      current = offset() + clamp(position / edit().speed, 0, partLen(item()))
      if (reviewClip && current >= reviewClip.last) {
        finishMarker()
        return
      }
      syncVoices()
      updateCursor()
      draw()
      if (el('regionTime')) el('regionTime').textContent = tc(sourceTime())
      if (el('posSource')) el('posSource').textContent = tc(sourceTime())
      if (P.active < P.clips.length - 1 && offset(P.active + 1) - current < 0.5) {
        const next = P.clips[P.active + 1]
        if (next.state.edit.reverse) warmNext()
        else player(next.source) || warmNext()
      }
    }
  }
  if (playing) tickHandle = requestAnimationFrame(tick)
}
function atClip(t) {
  if (!P) return 0
  let pos = 0
  for (let [i, part] of P.clips.entries()) {
    pos += partLen(part)
    if (t < pos - 0.000001) return i
  }
  return P.clips.length - 1
}
function go(t, keepPlaying = false, idx = null) {
  if (!P) return
  if (!keepPlaying) pause()
  t = clamp(t, 0, total())
  const before = P.active
  P.active = idx ?? atClip(t)
  current = clamp(t, offset(), offset() + partLen(item()))
  if (before !== P.active) {
    activeRegion = -1
    poseKey = edit().reverse ? 'last' : 'first'
    drawing = null
    tool = ''
    if (tab === 'area') regionView = 'outline'
    syncP()
    updateLook()
    stageSize()
    paintPanel()
    paintTracks()
  }
  syncMedia(true)
  updateCursor()
  updateControls()
  requestDraw()
  if (el('regionTime')) el('regionTime').textContent = tc(sourceTime())
  if (el('posSource')) el('posSource').textContent = tc(sourceTime())
}
function nextFrame(k) {
  if (!P) return
  let t = current + k / clip().fps / edit().speed
  if (k < 0 && Math.abs(current - offset()) < 0.00001 && P.active > 0) {
    const prev = P.clips[P.active - 1]
    t = offset() - 1 / prev.fps / prev.state.edit.speed
  }
  go(t)
}
function updateCursor() {
  el('clock').textContent = tc(current)
  el('total').textContent = tc(total())
  const t = total() > 0 ? current / total() : 0
  el('playhead').style.left = t * 100 + '%'
  if (playing) {
    let c = el('trackScroll'),
      x = 12 + t * el('trackInner').clientWidth
    if (x > c.scrollLeft + c.clientWidth - 12 || x < c.scrollLeft) c.scrollLeft = Math.max(0, x - 110)
  }
}
function updateControls() {
  const c = clip()
  el('play').disabled = !P
  el('loop').disabled = !P
  markSelected('#loop', looping)
  markSelected('#gridBtn', showGuides)
  el('thirds').hidden = !showGuides
  el('mute').innerHTML = icon(monitorMuted ? 'volume-off' : 'volume')
  if (!P) return
  el('sourceName').textContent = c.name
  el('sourceInfo').textContent = `${c.width}×${c.height}  ·  ${rnd(c.fps, 2)}p`
  // A monitor can complete in a different language from the active view.
  const warning = ['smpte2084', 'arib-std-b67'].includes(c.transfer)
    ? tx('检测到 HDR 标记。当前按码值调色，导出 SDR，建议先导入匹配的转换 LUT。')
    : c.primaries === 'bt2020'
      ? tx('检测到 BT.2020 标记。请核对拍摄色域或手工选择转换 LUT。')
      : c.warning || ''
  el('sourceWarning').hidden = !warning
  el('sourceWarning').textContent = warning
  el('sourceLabel').title =
    `${c.name}   ${c.width} × ${c.height}   ${rnd(c.fps, 3)} fps   ${c.bitDepth} bit   ${c.codec}`
  const rate = sound() || edit()
  el('rate').textContent = (rate.reverse ? '◀ ' : '') + num(rate.speed, 2) + '×'
  el('rate').classList.toggle('backwards', !!rate.reverse)
  const d = $('[data-cmd="detach"]')
  d.disabled = !c.audio || !!sound()
  d.title = item().linked
    ? tx('将原声复制到独立音轨，同时停用视频原声')
    : tx('重新启用视频原声，独立音轨会保留')
  el('detachText').textContent = item().linked ? tx('分离原声') : tx('启用原声')
  $('[data-cmd="remove"]').disabled = false
  const label = sound()
    ? tx`声音  ${activeSound + 1}  ·  ${sound().sourceName}    ${tc(sound().at)} → ${tc(sound().at + dur(sound()))}`
    : tx`片段  ${P.active + 1} / ${P.clips.length}     ${tc(edit().start)} → ${tc(edit().end)}      ${num(edit().speed, 2)}×`
  el('selection').textContent = (rate.reverse ? tx('倒放') + ' · ' : '') + label
  updateCursor()
}
