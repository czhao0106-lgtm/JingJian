'use strict'
let timelineDragging = false
const trackWidth = () => el('trackInner').clientWidth || 800
function drawRuler() {
  const cv = el('ruler'),
    k = Math.min(2, devicePixelRatio)
  cv.width = Math.max(1, Math.round(trackWidth() * k))
  cv.height = 26 * k
  let ctx = cv.getContext('2d')
  ctx.scale(k, k)
  const len = total()
  if (!len) return
  const space = trackWidth() / len,
    step =
      [
        0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3600, 7200,
        14400,
      ].find((v) => space * v >= 83) || 21600
  ctx.strokeStyle = '#51565c'
  ctx.fillStyle = '#aab1b8'
  ctx.font = '11px Consolas,monospace'
  ctx.beginPath()
  for (let i = 0; i <= (len * 5) / step; i++) {
    let t = (step * i) / 5,
      x = Math.floor(t * space) + 0.5,
      main = i % 5 === 0
    ctx.moveTo(x, main ? 16 : 21)
    ctx.lineTo(x, 25)
    if (main && x < trackWidth() - 30) ctx.fillText(tc(t).slice(0, step < 1 ? 8 : 5), x + 3, 13)
  }
  ctx.stroke()
}
function waveform(cv, src, range) {
  if (!cv || !src?.timeline?.wave) return
  const bins = src.timeline.wave,
    t = src.meta.duration
  let w = Math.min(12000, Math.max(1, cv.clientWidth)),
    h = cv.clientHeight
  if (!h) return
  cv.width = w * 2
  cv.height = h * 2
  let g = cv.getContext('2d')
  g.scale(2, 2)
  const max = Math.max(...bins, 700)
  g.fillStyle = '#83d7bc'
  for (let x = 0; x < w; x++) {
    const f = range.reverse ? 1 - x / w : x / w
    let p = ((range.start + f * (range.end - range.start)) / t) * (bins.length - 1)
    let v = (bins[Math.floor(p)] || 0) / max
    let size = Math.max(0.65, Math.pow(v, 0.65) * h * 0.86)
    g.fillRect(x, (h - size) / 2, 0.85, size)
  }
}
function segment(part, i, audio = false) {
  const source = asset(part.source),
    cfg = audio ? part : part.state.edit
  let left = audio ? part.at : offset(i),
    length = dur(cfg)
  const t = total() || 1,
    x = (left / t) * 100,
    w = (Math.min(length, t - left) / t) * 100
  if (w <= 0) return ''
  let pixels = (trackWidth() * w) / 100,
    active = audio ? activeSound === i : activeSound < 0 && P.active === i
  let silent = audio ? part.muted || cfg.volume === 0 : !part.linked || !source.meta.audio || cfg.volume === 0
  let film = ''
  if (!audio && source?.timeline?.strip) {
    let m = source.timeline.count,
      tiles = clamp(Math.round(pixels / 102), 1, 135)
    let spans = ''
    for (let j = 0; j < tiles; j++) {
      const f = (j + 0.5) / tiles
      let frame = Math.min(
        m - 1,
        Math.floor(
          ((cfg.start + (cfg.reverse ? 1 - f : f) * (cfg.end - cfg.start)) / source.meta.duration) * m
        )
      )
      spans += `<span style="width:${100 / tiles}%;background-position:${(100 * frame) / Math.max(1, m - 1)}% 50%"></span>`
    }
    film = `<div class="film" data-src="${i}">${spans}</div>`
  }
  const name = (part.lockGrade || part.lockEdit ? '● ' : '') + (part.sourceName || source.meta.name)
  return `<div class="seg ${audio ? 'sound' : 'picture'} ${active ? 'active' : ''} ${silent ? 'silent' : ''} ${pixels < 40 ? 'narrow' : ''}" data-i="${i}" style="left:${x}%;width:calc(${w}% - ${w < 2 ? 0 : 1}px)" title="${esc(name)}  ${tc(length)}&#10;${audio ? tx('拖动改变起始位置，拖两端裁切') : tx('拖动调整顺序，拖两端裁切')}">
 ${film}${audio || (source.meta.audio && part.linked) ? '<canvas class="audioWave"></canvas>' : ''}
 <div class="cap">${silent ? icon('volume-off') : ''}${cfg.reverse ? `<b>${tx('倒放')}</b>` : ''}<span>${esc(name)}</span>${cfg.speed !== 1 ? `<b>${num(cfg.speed, 2)}×</b>` : ''}</div>
 <div class="left trim"></div><div class="right trim"></div></div>`
}
function markerTime(m) {
  if (!m.clipId) return clamp(m.time, 0, total())
  const idx = P.clips.findIndex((c) => c.id === m.clipId)
  if (idx < 0) return -1
  const e = P.clips[idx].state.edit
  return m.time < e.start - 0.001 || m.time > e.end + 0.001
    ? -1
    : offset(idx) + localAt(e, m.time, P.clips[idx].fps)
}
function paintTracks() {
  if (!P) return
  if (timelineDragging) return dragTrackLayout()
  const key = tracksKey()
  if (tracksSignature === key && el('lanes').childElementCount) return syncTrackSelection()
  tracksSignature = key
  const inner = el('trackInner')
  inner.style.width = `calc(${100 * zoom}% - ${27 * zoom}px)`
  drawRuler()
  const rows = []
  const sorted = P.sounds.map((s, i) => ({ s, i })).sort((a, b) => a.s.at - b.s.at)
  sorted.forEach(({ s, i }) => {
    let row = rows.find((r) => r.end <= s.at + 0.0001)
    if (!row) {
      row = { end: 0, indexes: [] }
      rows.push(row)
    }
    row.indexes.push(i)
    row.end = s.at + dur(s)
  })
  const avail = el('trackWrap').clientHeight - 26 - 11 - (zoom > 1 ? 10 : 0)
  const soundHeight = clamp(Math.floor(avail * 0.34), 28, 48)
  const pictureHeight = clamp(avail - soundHeight, 47, 116)
  const sizes = [pictureHeight, ...Array(Math.max(1, rows.length)).fill(soundHeight)]
  el('trackLabels').innerHTML = sizes
    .map(
      (h, i) =>
        `<div style="height:${h}px;margin-bottom:5px" title="${i ? tx('独立音轨 ') + i : tx('视频轨')}">${i ? 'A' + i : 'V1'}</div>`
    )
    .join('')
  let content = `<div class="lane" style="height:${pictureHeight}px">${P.clips.map((p, i) => segment(p, i)).join('')}</div>`
  if (rows.length)
    for (const row of rows)
      content += `<div class="lane" style="height:${soundHeight}px">${row.indexes.map((i) => segment(P.sounds[i], i, true)).join('')}</div>`
  else
    content += `<div class="lane empty" style="height:${soundHeight}px">${button('sound', tx('添加声音，或将视频原声分离到这里'), 'music-plus', 'flat')}</div>`
  el('lanes').innerHTML = content
  $$('.film').forEach((film) => {
    const src = asset(P.clips[+film.dataset.src].source)
    const bg = `url("${posterURL(src)}")`
    film.style.setProperty('--strip', bg)
    film.style.setProperty('--stripWidth', Math.max(1, src.timeline.count || 1) * 100 + '%')
  })
  $$('.seg').forEach((seg) => {
    let aud = seg.classList.contains('sound'),
      i = +seg.dataset.i,
      p = aud ? P.sounds[i] : P.clips[i],
      e = aud ? p : p.state.edit
    const visible = aud ? Math.min(e.end - e.start, Math.max(0, total() - p.at) * p.speed) : e.end - e.start
    const range = e.reverse
      ? { start: e.end - visible, end: e.end, reverse: true }
      : { start: e.start, end: e.start + visible }
    waveform(seg.querySelector('canvas'), asset(p.source), range)
  })
  el('markers').innerHTML = P.markers
    .map((m, i) => {
      let t = markerTime(m)
      return t < 0
        ? ''
        : `<button data-marker="${i}" class="${m.done ? 'done' : ''}" style="left:${(t / Math.max(0.001, total())) * 100}%" title="${esc(tc(t) + '  ' + m.text)}"></button>`
    })
    .join('')
  updateCursor()
  updateControls()
}
function posTime(e) {
  const r = el('trackInner').getBoundingClientRect()
  return clamp((e.clientX - r.left) / r.width) * total()
}
function choosePart(i, t = offset(i)) {
  activeSound = -1
  go(t, false, i)
  if (tab === 'cut' || tab === 'area' || tab === 'log') paintPanel()
  paintTracks()
}
function chooseSound(i, t) {
  activeSound = i
  if (t != null) go(t)
  else pause()
  switchTab('cut')
  paintTracks()
}
function setZoom(next) {
  const box = el('trackScroll'),
    fraction = current / Math.max(0.001, total())
  zoom = clamp(next, 1, 12)
  el('timelineZoom').value = zoom
  paintTracks()
  box.scrollLeft = Math.max(0, fraction * trackWidth() - box.clientWidth * 0.5)
}
el('timelineZoom').oninput = (e) => setZoom(+e.target.value)
el('ruler').onpointerdown = (e) => {
  if (!P) return
  e.preventDefault()
  pause()
  const seek = (ev) => go(posTime(ev))
  seek(e)
  pointerSession(e, seek)
}
el('lanes').onpointerdown = (e) => {
  if (!P || e.button !== 0 || e.target.closest('button')) return
  const seg = e.target.closest('.seg')
  if (!seg) {
    go(posTime(e))
    return
  }
  e.preventDefault()
  pause()
  const i = +seg.dataset.i,
    isAudio = seg.classList.contains('sound'),
    trim = e.target.closest('.trim'),
    left = trim?.classList.contains('left')
  let pos = posTime(e),
    originalLength = total(),
    pixelW = trackWidth(),
    anchor = e.clientX
  if (isAudio)
    chooseSound(i, clamp(pos, P.sounds[i].at, Math.min(total(), P.sounds[i].at + dur(P.sounds[i]))))
  else choosePart(i, clamp(pos, offset(i), Math.max(offset(i), offset(i) + partLen(P.clips[i]) - 0.0001)))
  const target = isAudio ? P.sounds[i] : P.clips[i].state.edit,
    base = clone(target),
    head = current,
    where = isAudio ? base.at : offset(i)
  let moved = false,
    to = i
  const node = () => document.querySelector(`.seg.${isAudio ? 'sound' : 'picture'}[data-i="${i}"]`)
  pointerSession(
    e,
    (ev) => {
      const diff = ev.clientX - anchor
      if (!moved && Math.abs(diff) < 3) return
      if (!moved) {
        begin()
        moved = true
        timelineDragging = true
      }
      const dt = (diff / pixelW) * originalLength
      if (trim) {
        let min = isAudio ? 0.02 : 1 / asset(item().source).meta.fps,
          max = isAudio ? base.duration : item().duration
        const move = left && isAudio ? Math.max(-base.at, dt) : dt
        const delta = move * base.speed * (base.reverse ? -1 : 1)
        if (left !== !!base.reverse) target.start = clamp(rnd(base.start + delta, 6), 0, base.end - min)
        else target.end = clamp(rnd(base.end + delta, 6), base.start + min, max)
        if (left && isAudio)
          target.at = clamp(base.at + dur(base) - dur(target), 0, Math.max(0, total() - 0.01))
        if (el('cutDuration')) el('cutDuration').textContent = tc(dur(target))
        if (!isAudio) {
          current = left ? where : where + Math.max(0, dur(target) - 0.55 / clip().fps / target.speed)
          syncMedia(true)
          requestDraw()
        }
        paintTracks()
        syncSliders()
        updateControls()
      } else if (isAudio) {
        target.at = rnd(clamp(base.at + dt, 0, Math.max(0, total() - 0.01)), 4)
        paintTracks()
        syncSliders()
      } else {
        to = atClip(posTime(ev))
        let n = node()
        if (n) {
          n.style.transform = `translateX(${diff}px)`
          n.style.opacity = 0.78
          n.style.zIndex = '5'
        }
        $$('.picture').forEach((z) => z.classList.toggle('insert', +z.dataset.i === to && to !== i))
      }
    },
    () => {
      timelineDragging = false
      if (!moved) return
      if (!isAudio && !trim && to !== i) {
        const [q] = P.clips.splice(i, 1)
        P.clips.splice(to, 0, q)
        P.active = to
        current = offset(to) + clamp(head - where, 0, partLen(q))
      }
      if (isAudio) current = clamp(current, 0, total())
      if (trim || isAudio || i !== to)
        commit(
          trim ? (isAudio ? tx('裁切声音') : tx('裁切视频')) : isAudio ? tx('移动声音') : tx('调整片段顺序')
        )
      else beginState = null
      refresh()
    }
  )
}
el('lanes').oncontextmenu = (e) => {
  const s = e.target.closest('.seg')
  if (!s) return
  e.preventDefault()
  const i = +s.dataset.i,
    a = s.classList.contains('sound')
  if (a) chooseSound(i, posTime(e))
  else choosePart(i, posTime(e))
  menu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, [
    { text: tx('保护手调与锁定'), icon: 'adjustments-horizontal', fn: protectionDialog },
    directionAction(),
    { text: tx('从此处分割'), icon: 'scissors', hot: 'S', fn: splitClip },
    { text: tx('复制一段'), icon: 'copy', fn: duplicate },
    a
      ? { text: sound().muted ? tx('启用声音') : tx('静音'), icon: 'volume-off', fn: mutePart }
      : {
          text: item().linked ? tx('分离原声') : tx('启用原声'),
          icon: 'unlink',
          fn: detach,
          disabled: !clip().audio,
        },
    { text: tx('替换声音'), icon: 'music-plus', fn: () => loadMedia('replaceSound') },
    null,
    { text: tx('删除片段'), icon: 'trash', hot: 'Del', fn: removeSelected, disabled: false },
  ])
}
el('markers').onclick = (e) => {
  let i = e.target.closest('[data-marker]')?.dataset.marker
  if (i == null) return
  go(markerTime(P.markers[+i]))
  logSub = 'marks'
  switchTab('log')
}
function splitClip() {
  if (!P) return
  let a = sound(),
    q = a || edit(),
    time = cutBoundary(q, current - (a ? a.at : offset())),
    min = a ? 0.02 : 1 / clip().fps
  if ((a ? P.sounds : P.clips).length >= 200)
    return toast(a ? tx('声音片段已达 200 段') : tx('视频片段已达 200 段'))
  if (time < q.start + min - 0.0001 || time > q.end - min + 0.0001)
    return toast(tx('请把播放头放在选中片段的中间'))
  change(a ? tx('分割声音') : tx('分割视频'), () => {
    if (a) {
      let right = { ...a, id: iid(), at: current, fadeIn: 0, manual: [...(a.manual || [])] }
      if (a.reverse) {
        right.end = time
        a.start = time
      } else {
        right.start = time
        a.end = time
      }
      a.fadeOut = 0
      P.sounds.splice(++activeSound, 0, right)
    } else {
      const z = item(),
        copy = clone(z),
        fraction = clamp((time - q.start) / (q.end - q.start)),
        mid = atPose(fraction)
      copy.id = iid()
      // Split in source order, then leave the higher range on the left
      // of a reversed timeline. Keyed masks retain their source timestamps.
      const low = q.reverse ? copy : z
      const high = q.reverse ? z : copy
      low.state.edit.end = time
      high.state.edit.start = time
      if (q.motion) {
        low.state.edit.last = clone(mid)
        high.state.edit.first = clone(mid)
      }
      low.state.regions.forEach((r, i) => {
        let other = high.state.regions[i]
        other.points = other.points.map(([x, y]) => [x + r.dx * 0.01 * fraction, y + r.dy * 0.01 * fraction])
        other.dx *= 1 - fraction
        other.dy *= 1 - fraction
        r.dx *= fraction
        r.dy *= fraction
      })
      for (const m of P.markers)
        if (m.clipId === z.id && (q.reverse ? m.time < time : m.time >= time)) m.clipId = copy.id
      P.clips.splice(++P.active, 0, copy)
      poseKey = q.reverse ? 'last' : 'first'
      current = offset()
    }
  })
}
function duplicate() {
  if (!P) return
  if (sound()) {
    if (P.sounds.length >= 200) return toast(tx('声音片段已达 200 段'))
    change(tx('复制声音'), () => {
      let s = clone(sound())
      s.id = iid()
      s.at = Math.min(Math.max(0, total() - 0.02), s.at + dur(s))
      P.sounds.push(s)
      activeSound = P.sounds.length - 1
    })
  } else {
    if (P.clips.length >= 200) return toast(tx('视频片段已达 200 段'))
    change(tx('复制片段'), () => {
      let q = clone(item())
      q.id = iid()
      P.clips.splice(++P.active, 0, q)
      current = offset()
    })
  }
}
function removeSelected() {
  if (!P) return
  if (sound())
    return change(tx('移除声音'), () => {
      P.sounds.splice(activeSound, 1)
      activeSound = -1
    })
  if (P.clips.length <= 1) return emptyTimeline()
  change(tx('移除视频片段'), () => {
    let [q] = P.clips.splice(P.active, 1)
    P.markers = P.markers.filter((m) => m.clipId !== q.id)
    P.active = Math.min(P.active, P.clips.length - 1)
    activeRegion = -1
    current = offset()
  })
}
function reorder(by) {
  if (!P || sound()) return
  let i = P.active + by
  if (i < 0 || i >= P.clips.length) return
  change(tx('调整素材顺序'), () => {
    let local = current - offset(),
      [a] = P.clips.splice(P.active, 1)
    P.clips.splice(i, 0, a)
    P.active = i
    current = offset() + local
  })
}
function mutePart() {
  if (!P) return
  change(tx('切换片段静音'), () => {
    if (sound()) sound().muted = !sound().muted
    else edit().volume = edit().volume > 0 ? 0 : 100
  })
}
function detach() {
  if (!P || !clip().audio || sound()) return
  if (!item().linked) {
    change(tx('启用视频原声'), () => (item().linked = true))
    toast(tx('已启用原声，独立音轨仍会播放'))
    return
  }
  if (P.sounds.length >= 200) return toast(tx('声音片段已达 200 段'))
  change(tx('分离原声'), () => {
    let a = freshSound(clip(), offset()),
      q = edit()
    Object.assign(a, { start: q.start, end: q.end, volume: q.volume, speed: q.speed, reverse: !!q.reverse })
    P.sounds.push(a)
    item().linked = false
    activeSound = P.sounds.length - 1
    tab = 'cut'
    activeRegion = -1
  })
  toast(tx('原声已独立，可以移动、裁切或替换'))
}
function setTrim(left) {
  if (!P) return
  const a = sound(),
    e = a || edit(),
    time = cutBoundary(e, current - (a ? a.at : offset()))
  const min = a ? 0.01 : 1 / clip().fps
  const start = left !== !!e.reverse
  if (time < e.start || time > e.end || (start && time > e.end - min) || (!start && time < e.start + min))
    return toast(tx('请把播放头移到所选片段内'))
  change(left ? tx('设定入点') : tx('设定出点'), () => {
    e[start ? 'start' : 'end'] = rnd(time, 6)
    if (left && a) a.at = current
    if (!a) current = left ? offset() : offset() + Math.max(0, dur(e) - 0.5 / clip().fps / e.speed)
  })
}
function directionAction() {
  const backwards = !!(sound() || edit()).reverse
  return {
    text: backwards ? tx('恢复正放') : tx('倒放'),
    icon: backwards ? 'player-play' : 'player-skip-back',
    fn: () => changeDirection(!backwards),
  }
}
function changeDirection(reverse) {
  const s = sound(),
    target = s || edit()
  if (!!target.reverse === reverse) return
  change(reverse ? tx('倒放') : tx('恢复正放'), () => {
    target.reverse = reverse
    if (!s) {
      poseKey = reverse ? 'last' : 'first'
      current = offset()
    } else if (s.at < total()) {
      current = s.at
      P.active = atClip(current)
    }
  })
}
function changeRate(rate) {
  const s = sound(),
    target = s || edit()
  if (!Number.isFinite(rate) || rate < 0.25 || rate > 4 || rate === target.speed) return
  const position = (current - offset()) * edit().speed
  change(tx('播放速度 ') + num(rate, 2) + '×', () => {
    target.speed = rate
    if (s) {
      s.fadeIn = Math.min(s.fadeIn, dur(s))
      s.fadeOut = Math.min(s.fadeOut, dur(s))
    } else current = offset() + clamp(position / rate, 0, dur(target))
  })
}
function focusPose() {
  if (!P || !edit().motion) return
  const t = (poseKey === 'last') !== !!edit().reverse ? offset() + partLen(item()) : offset()
  if (Math.abs(current - t) > 0.0001) go(t, false, P.active)
}
