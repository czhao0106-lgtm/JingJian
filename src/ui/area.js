'use strict'
function localCoords(ev, geo = geometry()) {
  const box = surface.getBoundingClientRect()
  return geo.uv((ev.clientX - box.left) / box.width, (ev.clientY - box.top) / box.height)
}
function regionPoints(r) {
  if (keyed(r)) return maskAt(r).points
  const z = sourceProgress()
  return r.points.map(([x, y]) => [x + (r.dx * z) / 100, y + (r.dy * z) / 100])
}
function outlinePoints(points) {
  const { xy } = geometry()
  return points.map((p) => {
    let [x, y] = xy(...p)
    return [x * surface.clientWidth, y * surface.clientHeight]
  })
}
function paintOverlay() {
  if (tool === 'crop') return paintCrop()
  if (!P) return
  const r = region()
  let html = ''
  const canPaint = tab === 'area' && (r || tool) && regionView !== 'matte' && regionView !== 'off'
  surface.classList.toggle('draw', !!tool)
  surface.classList.toggle('pan', !tool && ((tab === 'cut' && !sound()) || canPaint))
  if (canPaint) {
    let points = drawing?.points || (r ? regionPoints(r) : [])
    if (points.length) {
      const path = outlinePoints(points)
      const lines = path.map((p) => p.join(',')).join(' ')
      const tag = drawing && ['polygon', 'free'].includes(tool) ? 'polyline' : 'polygon'
      html = `<${tag} points="${lines}" fill="none" stroke="#081513c0" stroke-width="3.6"/><${tag} points="${lines}" fill="none" stroke="${r?.enabled === false ? '#999' : '#8af7d0'}" stroke-width="1.6"/>`
      const every = r?.kind === 'ellipse' && !drawing ? Math.max(1, Math.floor(path.length / 4)) : 1
      if (tool !== 'free')
        path.forEach(([x, y], i) => {
          if (i % every === 0)
            html += `<circle cx="${x}" cy="${y}" r="${drawing && i === 0 ? 5 : path.length > 35 ? 2.5 : 4}" stroke="#10211e" stroke-width="1.4" fill="${i === 0 ? '#83f6ce' : 'white'}"/>`
        })
    }
  }
  overlay.innerHTML = html
  let hint =
    tool === 'polygon'
      ? tx('逐点点击，双击或按 Enter 闭合，Esc 取消')
      : tool === 'free'
        ? tx('按住鼠标自由圈选，松开闭合')
        : tool === 'wb'
          ? tx('点选原片中应呈中性的白色或灰色')
          : tool
            ? tx('在画面上拖出选区，Esc 取消')
            : ''
  el('drawHint').hidden = !hint
  el('drawHint').textContent = hint
}
function bounds(points) {
  let x = points.map((p) => p[0]),
    y = points.map((p) => p[1])
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]
}
function shapePoints(a, b, kind) {
  const [x, y, r, t] = bounds([a, b])
  if (kind === 'rect')
    return [
      [x, y],
      [r, y],
      [r, t],
      [x, t],
    ]
  return Array.from({ length: 56 }, (_, i) => [
    (x + r) / 2 + ((r - x) / 2) * Math.cos((i * Math.PI) / 28),
    (y + t) / 2 + ((t - y) / 2) * Math.sin((i * Math.PI) / 28),
  ])
}
function simplifyPath(points, tol) {
  if (points.length < 3) return points
  const [x, y] = points[0],
    [u, v] = points.at(-1)
  let d = 0,
    index = -1
  for (let i = 1; i < points.length - 1; i++) {
    let [a, b] = points[i],
      k = clamp(((a - x) * (u - x) + (b - y) * (v - y)) / Math.max(1e-12, (u - x) ** 2 + (v - y) ** 2))
    let z = (x + (u - x) * k - a) ** 2 + (y + (v - y) * k - b) ** 2
    if (z > d) {
      d = z
      index = i
    }
  }
  if (d <= tol * tol || index < 1) return [points[0], points.at(-1)]
  return [
    ...simplifyPath(points.slice(0, index + 1), tol).slice(0, -1),
    ...simplifyPath(points.slice(index), tol),
  ]
}
function startShape(kind) {
  if (!P) return
  if (state().regions.length >= 6 && kind !== 'wb') return toast(tx('每段画面最多可以叠加 6 个选区'))
  pause()
  drawing = null
  tool = tool === kind ? '' : kind
  regionView = 'outline'
  setMode('graded')
  paintPanel()
  paintOverlay()
}
function endShape() {
  if (!drawing) return
  let points = drawing.points
  let type = tool
  drawing = null
  tool = ''
  if (type === 'free') {
    let t = 0.003
    points = simplifyPath(points, t)
    while (points.length > 160) {
      t *= 1.5
      points = simplifyPath(points, t)
    }
  }
  const [x, y, r, b] = bounds(points)
  if (points.length < 3 || r - x < 0.003 || b - y < 0.003) {
    paintOverlay()
    paintPanel()
    toast(tx('请圈出一个有面积的区域'))
    return
  }
  if (points.length > 256) points = points.filter((p, i) => !(i % Math.ceil(points.length / 256)))
  let name =
    { rect: tx('矩形'), ellipse: tx('椭圆'), free: tx('自由选区'), polygon: tx('多边形') }[type] +
    ' ' +
    (state().regions.length + 1)
  change(tx('新建选区 · ') + name, () => {
    activeRegion = state().regions.length
    state().regions.push({
      name,
      kind: type,
      points: points.map((p) => p.map((x) => rnd(x, 6))),
      enabled: true,
      invert: false,
      feather: 5,
      opacity: 100,
      dx: 0,
      dy: 0,
      grade: clone(defaults.grade),
    })
    regionView = 'tint'
  })
  toast(tx('已显示选区覆盖范围，可点「调色」单独调整这里'))
}
function shiftRegion(ev) {
  let r = region()
  if (!r || regionView === 'off' || regionView === 'matte') return
  pause()
  let rc = surface.getBoundingClientRect(),
    x = ev.clientX - rc.left,
    y = ev.clientY - rc.top
  let points = regionPoints(r),
    path = outlinePoints(points),
    index = -1,
    dist = 10
  path.forEach(([u, v], i) => {
    if (r.kind === 'ellipse' && i % Math.max(1, Math.floor(path.length / 4))) return
    const d = Math.hypot(u - x, v - y)
    if (d <= dist) {
      index = i
      dist = d
    }
  })
  const before = clone(maskAt(r).points),
    start = localCoords(ev),
    f = keyed(r) ? 0 : sourceProgress(),
    delta = [(r.dx * f) / 100, (r.dy * f) / 100]
  let pose = r
  let moving = false
  pointerSession(
    ev,
    (e) => {
      const now = localCoords(e),
        dx = now[0] - start[0],
        dy = now[1] - start[1]
      if (!moving && Math.hypot(dx, dy) < 0.0005) return
      if (!moving) {
        begin()
        moving = true
        if (keyed(r)) pose = writeKey(r)
      }
      if (index < 0) pose.points = before.map((p) => [clamp(p[0] + dx, -1, 2), clamp(p[1] + dy, -1, 2)])
      else if (r.kind === 'ellipse') {
        let [a, b, c, d] = bounds(before)
        if (index === 0) c += dx
        else if (index === before.length / 2) a += dx
        else if (index < before.length / 2) d += dy
        else b += dy
        pose.points = shapePoints([a, b], [c, d], 'ellipse')
      } else if (r.kind === 'rect') {
        pose.points = shapePoints(before[(index + 2) % 4], [now[0] - delta[0], now[1] - delta[1]], 'rect')
      } else pose.points[index] = [now[0] - delta[0], now[1] - delta[1]]
      paintOverlay()
      if (keyed(r)) requestDraw()
      else updateLook()
    },
    () => {
      if (!moving) return
      pose.points = pose.points.map((p) => p.map((x) => rnd(clamp(x, -2, 3), 6)))
      commit(index < 0 ? tx('平移选区 · ') + r.name : tx('修改轮廓 · ') + r.name)
      paintPanel()
      updateLook()
    }
  )
}
function whitePoint(ev) {
  tool = ''
  paintPanel()
  paintOverlay()
  const [u, v] = localCoords(ev)
  if (u < 0 || u > 1 || v < 0 || v > 1 || !video?.videoWidth) return
  const t = document.createElement('canvas')
  t.width = t.height = 9
  const d = t.getContext('2d')
  d.drawImage(video, u * video.videoWidth - 4, v * video.videoHeight - 4, 9, 9, 0, 0, 9, 9)
  let pixels = d.getImageData(0, 0, 9, 9).data,
    r = 0,
    g = 0,
    b = 0
  for (let i = 0; i < pixels.length; i += 4) {
    r += pixels[i]
    g += pixels[i + 1]
    b += pixels[i + 2]
  }
  if (Math.min(r, g, b) < 900 || Math.max(r, g, b) > 20500)
    return toast(tx('采样点过暗或过亮，请选择中性灰色'))
  let tmp = clamp(Math.round(Math.log2(b / r) / 0.008), -100, 100)
  let tint = clamp(Math.round(Math.log2(g / Math.sqrt(b * r)) / 0.00425), -100, 100)
  change(tx('吸取白平衡'), () => {
    grade().temperature = tmp
    grade().tint = tint
  })
  toast(tx('已按取样区域调整色温和色调'))
}
surface.addEventListener('pointerdown', (ev) => {
  if (!P || ev.target.closest('#wipe') || ev.button !== 0) return
  ev.preventDefault()
  if (tool === 'wb') return whitePoint(ev)
  if (tool === 'crop') return beginCrop(ev)
  if (tool) {
    let p = localCoords(ev)
    if (p.some((v) => v < 0 || v > 1)) return toast(tx('请从原片画面内开始圈选'))
    if (tool === 'polygon') {
      if (!drawing) drawing = { points: [] }
      let prev = drawing.points.at(-1)
      const first = drawing.points[0]
      if (first && drawing.points.length >= 3 && Math.hypot(first[0] - p[0], first[1] - p[1]) < 0.012)
        return endShape()
      if (!prev || Math.hypot(prev[0] - p[0], prev[1] - p[1]) > 0.001) drawing.points.push(p)
      paintOverlay()
      return
    }
    drawing = { points: [p] }
    pointerSession(
      ev,
      (e) => {
        if (!drawing) return
        const next = localCoords(e).map((z) => clamp(z, -0.4, 1.4))
        if (tool === 'free') {
          let old = drawing.points.at(-1)
          if (Math.hypot(next[0] - old[0], next[1] - old[1]) > 0.002 && drawing.points.length < 2500)
            drawing.points.push(next)
        } else drawing.points = shapePoints(p, next, tool)
        paintOverlay()
      },
      () => endShape()
    )
    return
  }
  if (tab === 'area') return shiftRegion(ev)
  if (tab === 'cut' && !sound()) {
    pause()
    focusPose()
    let p = pose(),
      x = p.x,
      y = p.y,
      moving = false
    pointerSession(
      ev,
      (e) => {
        const dx = (100 * (e.clientX - ev.clientX)) / surface.clientWidth,
          dy = (100 * (e.clientY - ev.clientY)) / surface.clientHeight
        if (!moving && Math.abs(dx) + Math.abs(dy) < 0.08) return
        if (!moving) {
          begin()
          moving = true
        }
        p.x = rnd(clamp(x + dx, -150, 150), 1)
        p.y = rnd(clamp(y + dy, -150, 150), 1)
        syncSliders()
        requestDraw()
      },
      () => {
        if (moving) commit(tx('移动画面'))
      }
    )
  }
})
surface.addEventListener('dblclick', (e) => {
  if (tool === 'polygon' && drawing?.points?.length >= 3) {
    endShape()
    return
  }
  if (!tool && tab !== 'cut' && tab !== 'area' && !e.target.closest('#wipe')) toggleFocus()
})
surface.addEventListener(
  'wheel',
  (e) => {
    if (tab !== 'cut' || !P || sound()) return
    e.preventDefault()
    pause()
    focusPose()
    begin()
    pose().zoom = clamp(Math.round(pose().zoom + (e.deltaY < 0 ? 3 : -3)), 10, 500)
    syncSliders()
    draw()
    commit(tx('缩放画面'))
  },
  { passive: false }
)

function paintCrop() {
  const d = drawing,
    w = surface.clientWidth,
    h = surface.clientHeight
  el('drawHint').hidden = false
  el('drawHint').textContent = tx('拖出要保留的画面范围，Esc 取消')
  surface.classList.add('draw')
  if (!d) {
    overlay.innerHTML = ''
    return
  }
  const [a, b, r, t] = bounds(d.points),
    x = a * w,
    y = b * h,
    c = r * w,
    k = t * h
  let label =
    Math.max(2, Math.round(((r - a) * outputSize()[0]) / 2) * 2) +
    ' × ' +
    Math.max(2, Math.round(((t - b) * outputSize()[1]) / 2) * 2)
  overlay.innerHTML = `<path fill="#03060999" fill-rule="evenodd" d="M0 0H${w}V${h}H0Z M${x} ${y}H${c}V${k}H${x}Z"/><rect x="${x}" y="${y}" width="${c - x}" height="${k - y}" fill="none" stroke="#e8fff7" stroke-width="1.8"/>`
  el('drawHint').textContent = tx('保留 ') + label + tx(' 像素，松开鼠标应用裁切')
}
function beginCrop(e) {
  const box = surface.getBoundingClientRect()
  const xy = (ev) => [clamp((ev.clientX - box.left) / box.width), clamp((ev.clientY - box.top) / box.height)]
  const a = xy(e)
  drawing = { points: [a, a] }
  pointerSession(
    e,
    (ev) => {
      if (drawing && tool === 'crop') {
        drawing.points[1] = xy(ev)
        paintCrop()
      }
    },
    () => {
      if (drawing && tool === 'crop') guarded(() => finishCrop(drawing.points))
    }
  )
}
async function finishCrop(points) {
  const [w, h] = outputSize(),
    [a, b, r, t] = bounds(points),
    e = edit(),
    c = clip()
  tool = ''
  drawing = null
  paintOverlay()
  paintPanel()
  const nw = Math.round(((r - a) * w) / 2) * 2,
    nh = Math.round(((t - b) * h) / 2) * 2
  if (nw < 16 || nh < 16) return toast(tx('请拖出更大的裁切范围'))
  const side = e.turn % 2,
    ww = side ? c.height : c.width,
    hh = side ? c.width : c.height
  const scale = (x, y) => (e.fit ? Math.min : Math.max)(x / ww, y / hh)
  const ratio = scale(w, h) / scale(nw, nh)
  const transform = (p) => ({
    x: rnd(100 * (((0.5 + p.x / 100 - a) * w) / nw - 0.5), 5),
    y: rnd(100 * (((0.5 + p.y / 100 - b) * h) / nh - 0.5), 5),
    angle: p.angle,
    zoom: rnd(p.zoom * ratio, 5),
  })
  const first = transform(e.first),
    last = e.motion ? transform(e.last) : clone(first)
  if ([first, last].some((p) => p.zoom > 500 || p.zoom < 10 || Math.abs(p.x) > 150 || Math.abs(p.y) > 150))
    return toast(tx('范围过小，超过允许的缩放或位移，请扩大选框'))
  if (
    P.clips.length > 1 &&
    !(await ask(
      tx('裁切整个工程的画幅'),
      tx`成片尺寸将变为 ${nw} × ${nh}。当前镜头会保留框内画面，其他镜头按各自的构图设置适配新尺寸。`,
      tx('裁切')
    ))
  )
    return
  change(tx('画面裁切 ') + nw + ' × ' + nh, () => {
    for (const part of P.clips) part.state.edit.canvas = 'custom:' + nw + ':' + nh
    e.first = first
    e.last = last
  })
  toast(tx('已按选框裁切，可按 Ctrl+Z 撤销'))
}
