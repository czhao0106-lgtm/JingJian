'use strict'
// Times are in seconds on the original media, not the edited sequence.
const keyed = (r) => !!r?.keys?.length
function maskAt(r, time = sourceTime()) {
  if (!keyed(r)) return r
  let list = r.keys,
    a = list[0],
    b = list.at(-1)
  for (const k of list) {
    if (k.time <= time) a = k
    if (k.time >= time) {
      b = k
      break
    }
  }
  if (a === b || r.interpolation === 'hold') return a
  let u = clamp((time - a.time) / Math.max(0.0000001, b.time - a.time))
  if (r.interpolation === 'smooth') u = u * u * (3 - 2 * u)
  const lerp = (x, y) => x + (y - x) * u
  return {
    time,
    points: a.points.map(([x, y], i) => [lerp(x, b.points[i][0]), lerp(y, b.points[i][1])]),
    feather: lerp(a.feather, b.feather),
    opacity: lerp(a.opacity, b.opacity),
  }
}
function timeForKey() {
  return rnd(sourceTime(), 7)
}
function nearKey(r) {
  let i = -1,
    dist = 0.46 / Math.max(1, clip().fps)
  r.keys?.forEach((k, j) => {
    const d = Math.abs(k.time - timeForKey())
    if (d < dist) {
      dist = d
      i = j
    }
  })
  return i
}
function inCut(k) {
  return k.time >= edit().start - 0.000001 && k.time <= edit().end + 0.000001
}
function poseRecord(r, t) {
  const p = maskAt(r, t),
    progress = clamp((t - edit().start) / Math.max(0.00001, edit().end - edit().start))
  let points = keyed(r)
    ? clone(p.points)
    : p.points.map(([x, y]) => [x + ((r.dx || 0) * progress) / 100, y + ((r.dy || 0) * progress) / 100])
  return { time: rnd(t, 7), points, feather: p.feather, opacity: p.opacity }
}
function writeKey(r) {
  r.keys ??= []
  let found = nearKey(r)
  if (found >= 0) return r.keys[found]
  let v = poseRecord(r, timeForKey())
  if (!keyed(r) && (r.dx || r.dy)) {
    const ends = [poseRecord(r, edit().start), poseRecord(r, edit().end)]
    r.keys = ends.filter((k) => Math.abs(k.time - v.time) > 0.46 / Math.max(1, clip().fps))
  }
  if (r.keys.length >= 4096) throw Error(tx('当前选区已达 4096 个关键帧。'))
  r.dx = r.dy = 0
  r.keys.push(v)
  r.keys.sort((a, b) => a.time - b.time)
  return v
}
function freezeMask(r) {
  const { points, feather, opacity } = maskAt(r)
  Object.assign(r, { points: clone(points), feather, opacity, keys: [], dx: 0, dy: 0 })
}
function toggleMaskKey() {
  const r = region()
  if (!r || tab !== 'area' || tool) return
  pause()
  const i = nearKey(r)
  change((i < 0 ? tx('添加') : tx('移除')) + tx('遮罩关键帧 · ') + tc(current), () => {
    if (i < 0) writeKey(r)
    else if (r.keys.length === 1) freezeMask(r)
    else r.keys.splice(i, 1)
  })
}
function jumpMask(t) {
  if (!region() || !Number.isFinite(t)) return
  go(offset() + localAt(edit(), t, clip().fps), false, P.active)
  draw()
}
function navigateKey(dir) {
  const r = region()
  if (!keyed(r)) return
  const pos = nearKey(r),
    t = pos < 0 ? timeForKey() : r.keys[pos].time
  if (edit().reverse) dir *= -1
  let z = r.keys.filter(inCut).filter((k) => dir * (k.time - t) > 0.0000001)
  if (z.length) jumpMask((dir < 0 ? z.at(-1) : z[0]).time)
}
function maskPanel(r) {
  const keys = r.keys || [],
    on = keyed(r)
  const tools = tx`<button class="flat ib" id="keyPrev" title="上一个关键帧  [" data-cmd="prevKey">${icon('player-track-prev')}</button>
 <button class="flat ib" id="keySwitch" data-cmd="addKey" title="添加或移除关键帧  K"><span></span></button>
 <button class="flat ib" id="keyNext" title="下一个关键帧  ]" data-cmd="nextKey">${icon('player-track-next')}</button>`
  const html = tx`<div class="keyRead"><b id="keyCount"></b><span class="numeric" id="keyWhen"></span></div>
 <div id="keyRail" title="点击跳到片段内的时间，拖动菱形调整关键帧时间"><div id="keyTicks"></div><i id="keyCursor"></i></div>
 <div class="keyActions">${button('addKey', tx('添加关键帧'), '', 'subtle', tx('添加或删除当前位置的关键帧  K'))}
 ${
   on
     ? tx`<select id="keyEase" aria-label="关键帧插值">${Object.entries({
         linear: tx('线性'),
         smooth: tx('缓入缓出'),
         hold: tx('保持'),
       })
         .map(([v, t]) => `<option value="${v}" ${v === r.interpolation ? 'selected' : ''}>${t}</option>`)
         .join('')}</select>${button('freezeKeys', '', 'trash', 'flat', tx('清除动画，保留当前位置'))}`
     : ''
 }</div>
 <p class="hint">${on ? tx('移动播放头，再拖动遮罩、调整羽化或不透明度，会自动记录下一帧。') : tx('按 K 记录当前遮罩。移动播放头，再拖动轮廓，镜笺会补出中间变化。')}</p>`
  return section(tx('遮罩关键帧'), html, { tools, key: 'maskkeys', cls: 'keyGroup' })
}
function maskParameters(r) {
  // Slider bindings read the evaluated pose. A write creates a key only once.
  const data = { region: r }
  for (const name of ['opacity', 'feather', 'centerX', 'centerY', 'width', 'height']) {
    Object.defineProperty(data, name, {
      get() {
        const z = maskAt(r)
        if (name === 'opacity' || name === 'feather') return z[name]
        const [x, y, u, v] = bounds(regionPoints(r))
        return { centerX: 50 * (x + u), centerY: 50 * (y + v), width: 100 * (u - x), height: 100 * (v - y) }[
          name
        ]
      },
      set(value) {
        const pose = keyed(r) ? writeKey(r) : r
        if (name === 'opacity' || name === 'feather') {
          pose[name] = value
          return
        }
        const [x, y, u, v] = bounds(pose.points),
          ax = (u + x) / 2,
          ay = (y + v) / 2
        const sx = name === 'width' ? value / Math.max(0.0001, 100 * (u - x)) : 1,
          sy = name === 'height' ? value / Math.max(0.0001, 100 * (v - y)) : 1
        const dx = name === 'centerX' ? (value - data.centerX) / 100 : 0,
          dy = name === 'centerY' ? (value - data.centerY) / 100 : 0
        pose.points = pose.points.map(([a, b]) => [
          rnd(clamp(ax + (a - ax) * sx + dx, -2, 3), 7),
          rnd(clamp(ay + (b - ay) * sy + dy, -2, 3), 7),
        ])
      },
    })
  }
  return data
}
function syncKeyUI() {
  const r = region(),
    track = el('keyMarks')
  if (!r || tab !== 'area' || !el('keyRail')) {
    if (track && track.childElementCount) track.replaceChildren()
    return
  }
  const keys = r.keys || [],
    here = nearKey(r),
    t = timeForKey(),
    e = edit()
  const time = here < 0 ? t : keys[here].time,
    hit = here >= 0
  const local = (k) => localAt(e, k.time, clip().fps)
  const pos = (k) => 100 * clamp(local(k) / dur(e))
  const shown = keys.filter(inCut)
  el('keyWhen').textContent = tc(current)
  el('keyCount').textContent = hit
    ? tx`第 ${keys.findIndex((k) => k.time === time) + 1} / ${keys.length} 帧`
    : keys.length
      ? tx`已记录 ${keys.length} 帧`
      : tx('尚未打帧')
  el('keyCursor').style.left = clamp((current - offset()) / dur(e)) * 100 + '%'
  el('keyPrev').disabled = !shown.some((k) => (k.time - time) * (e.reverse ? -1 : 1) < -0.0000001)
  el('keyNext').disabled = !shown.some((k) => (k.time - time) * (e.reverse ? -1 : 1) > 0.0000001)
  markSelected('#keySwitch', hit)
  const action = $('.keyActions button')
  action.textContent = hit ? tx('删除当前帧') : tx('添加关键帧')
  const ticks = el('keyTicks')
  let stamp =
    keys.map((k) => k.time).join(',') +
    '|' +
    [here, e.start, e.end, offset(), total(), e.speed, e.reverse].join(',')
  if (ticks.dataset.key !== stamp || track.dataset.key !== stamp) {
    ticks.dataset.key = track.dataset.key = stamp
    function dot(k, p) {
      return tx`<button class="keyDot ${k === keys[here] ? 'here' : ''}" style="left:${p}%" title="跳至 ${tc(offset() + local(k))}" data-moment="${k.time}"></button>`
    }
    ticks.innerHTML = shown.map((k) => dot(k, pos(k))).join('')
    track.innerHTML = shown.map((k) => dot(k, (100 * (offset() + local(k))) / total())).join('')
  }
  bindings.forEach((a, i) => {
    if (a.obj.region === r) syncOne(i)
  })
  regionSummary()
  const info = $('[data-region="' + activeRegion + '"] small')
  if (info) info.textContent = (r.invert ? tx('反选 · ') : '') + num(maskAt(r).opacity) + '%'
}
document.addEventListener(
  'pointerdown',
  (ev) => {
    const rail = ev.target.closest('#keyRail,#keyMarks')
    if (!rail || !region() || ev.button !== 0) return
    ev.preventDefault()
    ev.stopPropagation()
    pause()
    const tick = ev.target.closest('[data-moment]'),
      rect = rail.getBoundingClientRect(),
      e = edit(),
      r = region()
    function read(event) {
      let f = clamp((event.clientX - rect.left) / rect.width)
      const local = rail.id === 'keyRail' ? f * dur(e) : f * total() - offset()
      return sourceAt(e, local, clip().fps)
    }
    if (!tick) {
      jumpMask(read(ev))
      pointerSession(ev, (a) => jumpMask(read(a)))
      return
    }
    let time = +tick.dataset.moment,
      k = r.keys.find((q) => q.time === time)
    if (!k) return
    jumpMask(time)
    let moved = false
    pointerSession(
      ev,
      (a) => {
        if (!moved && Math.abs(a.clientX - ev.clientX) < 4) return
        let v = rnd(read(a), 7)
        if (r.keys.some((q) => q !== k && Math.abs(q.time - v) < 0.5 / clip().fps)) return
        if (!moved) {
          begin()
          moved = true
        }
        k.time = v
        r.keys.sort((a, b) => a.time - b.time)
        jumpMask(v)
      },
      () => {
        if (moved) {
          commit(tx('移动遮罩关键帧'))
          paintPanel()
        }
      }
    )
  },
  true
)
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'keyEase' && region())
    change(tx('关键帧插值'), () => (region().interpolation = ev.target.value))
})
async function maskCommand(k) {
  if (k === 'addKey') return toggleMaskKey()
  if (k === 'prevKey' || k === 'nextKey') return navigateKey(k === 'nextKey' ? 1 : -1)
  if (
    k === 'freezeKeys' &&
    region() &&
    (await ask(
      tx('清除遮罩动画'),
      tx('会删除该遮罩的所有关键帧，并保留当前帧的形状、羽化和不透明度。'),
      tx('清除')
    ))
  )
    change(tx('清除遮罩动画'), () => freezeMask(region()))
}
