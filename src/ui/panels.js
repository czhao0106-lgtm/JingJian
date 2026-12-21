'use strict'
let bindings = [],
  pairs = [],
  keepGroups = new Set(),
  localSub = 'tools'
const panel = el('panel')
function section(label, html, opts = {}) {
  const k = opts.key || label
  return `<section class="section ${opts.cls || ''} ${keepGroups.has(k) ? 'folded' : ''}"><div class="sectionTitle"><button class="flat fold" data-fold="${esc(k)}">${opts.ic ? icon(opts.ic) : ''}<b>${esc(label)}</b>${icon('chevron-down')}</button><div class="tools">${opts.tools || ''}</div></div><div class="sectionBody">${html}</div></section>`
}
function segmentButtons(options, value, key, extra = '') {
  return `<div class="choices flex ${extra}">${Object.entries(options)
    .map(
      ([id, label]) =>
        `<button class="${String(value) === id ? 'selected' : ''}" data-${key}="${id}">${esc(label)}</button>`
    )
    .join('')}</div>`
}
function slider(obj, key, label, min = -100, max = 100, step = 1, base = 0, unit = '', style = '') {
  const id = bindings.length
  bindings.push({ obj, key, label, min, max, step, base, unit, style })
  return tx`<div class="control ${style}" data-field="${key}"><label for="s${id}" title="双击恢复默认值">${esc(label)}</label><input type="range" id="s${id}" min="${min}" max="${max}" step="${step}" data-bind="${id}" aria-label="${esc(label)}"><div class="value"><input type="number" id="n${id}" min="${min}" max="${max}" step="${step}" data-num="${id}" aria-label="${esc(label)}数值"><span>${esc(unit)}</span></div></div>`
}
function syncOne(i) {
  const s = bindings[i],
    range = el('s' + i),
    box = el('n' + i)
  if (!range || !s) return
  const v = s.obj[s.key],
    start = ((s.base - s.min) / (s.max - s.min)) * 100,
    end = clamp((v - s.min) / (s.max - s.min)) * 100
  if (document.activeElement !== box) box.value = num(v, s.step < 0.01 ? 3 : s.step < 0.1 ? 2 : 1)
  range.value = v
  let row = range.closest('.control')
  row.classList.toggle('edited', Math.abs(v - s.base) > 1e-5)
  range.style.setProperty('--start', clamp(Math.min(start, end), 0, 100) + '%')
  range.style.setProperty('--end', clamp(Math.max(start, end), 0, 100) + '%')
}
function syncSliders() {
  bindings.forEach((s, i) => syncOne(i))
}
function targetPrefix() {
  if (editingLook()) return tx('全片风格 · ')
  return tab === 'color' && region() ? region().name + ' · ' : ''
}
function applyBinding(i, raw, done = false) {
  const b = bindings[i]
  if (!b || !Number.isFinite(+raw)) return
  let v = clamp(+raw, b.min, b.max)
  const oldSource = cutBoundary(edit(), current - offset()),
    o = b.obj
  pause()
  if (o === pose()) focusPose()
  begin()
  if (o === edit() || o === sound()) {
    if (b.key === 'start') v = Math.min(v, o.end - (o === edit() ? 1 / clip().fps : 0.01))
    if (b.key === 'end') v = Math.max(v, o.start + (o === edit() ? 1 / clip().fps : 0.01))
  }
  b.obj[b.key] = rnd(v, 5)
  if (o === edit()) {
    current = offset() + localAt(o, oldSource)
  }
  if (o === edit() || o === sound()) {
    if (o === sound()) {
      o.fadeIn = Math.min(o.fadeIn, dur(o))
      o.fadeOut = Math.min(o.fadeOut, dur(o))
    }
    if (el('cutDuration')) el('cutDuration').textContent = tc(dur(o))
    if (b.key === 'speed') {
      for (const btn of panel.querySelectorAll('[data-speed]'))
        markSelected(btn, +btn.dataset.speed === o.speed)
    }
    syncMedia(true)
    paintTracks()
  } else if (o === pose() || (o.region && keyed(o.region))) requestDraw()
  else {
    updateLook()
    requestDraw()
    if (o === region()) regionSummary()
  }
  syncOne(i)
  if (done) {
    const text = targetPrefix() + b.label + '  ' + num(b.obj[b.key], 3) + b.unit
    commit(text)
    const box = el('n' + i)
    if (box) box.value = num(b.obj[b.key], 3)
    if (o === edit() || o === sound()) paintPanel()
    else if (o.region) syncKeyUI()
  }
}
function gradePanel() {
  const q = grade()
  const target = region()
    ? `<div class="targetLine"><button class="flat selected" data-cmd="returnArea">${icon('lasso')}${esc(region().name)}</button>${button('global', tx('回到全局'), 'arrow-back-up', 'flat')}</div>`
    : tx`<div class="targetLine"><b>${icon('layers-intersect')} 镜头调色</b><div class="tools">${button('auto', tx('灰片起调'), 'exposure', 'flat action', tx('根据当前片段采样，不推断相机 Log'))}${button('resetColor', '', 'rotate-2', 'flat', tx('重置当前调色'))}</div></div>`
  let content =
    (region() ? target : gradeHeader(target)) +
    segmentButtons(
      { base: tx('基础'), curves: tx('曲线'), hsl: 'HSL', wheels: tx('色轮'), lut: 'LUT' },
      sub,
      'sub',
      'gradeNav'
    )
  if (editingLook())
    content += section(
      tx('全片风格'),
      slider(q, 'intensity', tx('风格强度'), 0, 100, 1, 100, '%') +
        tx('<p class="hint">在单镜头调色与选区之后生效。已锁调色的镜头保留锁定时的风格。</p>')
    )
  if (region() && !region().enabled)
    content += tx`<div class="notice">该选区已关闭。${button('regionEnable', tx('启用选区'), '', 'flat action')}</div>`
  if (sub === 'base') {
    content += section(
      tx('明暗层次'),
      slider(q, 'inputBlack', tx('输入黑场'), 0, 45, 0.1, 0, '', 'dark') +
        slider(q, 'inputWhite', tx('输入白场'), 55, 100, 0.1, 100, '', 'light') +
        slider(q, 'exposure', tx('曝光'), -4, 4, 0.05, 0, 'EV') +
        slider(q, 'contrast', tx('对比度')) +
        slider(q, 'midtones', tx('中间调')) +
        slider(q, 'highlights', tx('高光')) +
        slider(q, 'shadows', tx('阴影')) +
        slider(q, 'whites', tx('白色')) +
        slider(q, 'blacks', tx('黑色')) +
        slider(q, 'rolloff', tx('高光柔化'), 0, 100),
      { key: 'tone', tools: button('resetTone', '', 'rotate-2', 'flat', tx('重置明暗层次')) }
    )
    content += section(
      tx('色彩平衡'),
      slider(q, 'temperature', tx('色温'), -100, 100, 1, 0, '', 'temp') +
        slider(q, 'tint', tx('色调'), -100, 100, 1, 0, '', 'tint') +
        slider(q, 'saturation', tx('饱和度'), -100, 100, 1, 0, '', 'sat') +
        slider(q, 'vibrance', tx('自然饱和度')) +
        slider(q, 'fade', tx('褪色'), 0, 100),
      {
        key: 'balance',
        tools:
          button(
            'wb',
            tx('吸管'),
            'color-picker',
            tool === 'wb' ? 'flat selected' : 'flat',
            tx('在画面上点中性灰或白色')
          ) + button('resetBalance', '', 'rotate-2', 'flat', tx('重置色彩')),
      }
    )
  } else if (sub === 'curves') {
    content += section(
      tx('色调曲线'),
      segmentButtons(
        { 0: 'RGB', 1: tx('红'), 2: tx('绿'), 3: tx('蓝') },
        curveChannel,
        'channel',
        'curveNav'
      ) +
        tx(
          '<canvas id="curveEditor" width="650" height="396" title="单击添加点，拖动调节，右键移除内部点"></canvas><p class="hint">单击增加控制点，拖动调节明暗。右键可移除中间的点。</p>'
        ),
      { tools: button('resetCurve', '', 'rotate-2', 'flat', tx('重置当前曲线')) }
    )
  } else if (sub === 'hsl') {
    const hues = [tx('红'), tx('橙'), tx('黄'), tx('绿'), tx('青'), tx('蓝'), tx('紫'), tx('洋红')]
    let buttons = hues
      .map(
        (label, i) =>
          tx`<button data-tone="${i}" aria-label="${label}" class="${pickedTone === i ? 'on' : ''}" title="${label}色" style="--hue:${['#e66a64', '#eca05f', '#e3d45c', '#67c98c', '#60d3ce', '#659ef1', '#ac8be8', '#e279b2'][i]}"></button>`
      )
      .join('')
    const z = q.hsl[pickedTone]
    content += section(
      hues[pickedTone] + tx('色分区'),
      `<div id="tones">${buttons}</div>` +
        slider(z, 0, tx('色相')) +
        slider(z, 1, tx('饱和度')) +
        slider(z, 2, tx('明度')) +
        tx(`<p class="hint">选一种颜色单独调整。临近色相会平滑过渡。</p>`),
      { tools: button('resetHsl', '', 'rotate-2', 'flat', tx('重置选中颜色')) }
    )
  } else if (sub === 'wheels') {
    content += section(
      tx('三段色轮'),
      `<div class="wheelGroup">${[tx('阴影'), tx('中间调'), tx('高光')].map((name, i) => tx`<div><canvas width="208" height="208" data-wheel="${i}" title="拖动偏色，双击复位"></canvas><b>${name}</b><span class="wheelXY" id="wxy${i}"></span></div>`).join('')}</div>` +
        q.wheels
          .map((xyz, i) => slider(xyz, 2, [tx('阴影亮度'), tx('中段亮度'), tx('高光亮度')][i]))
          .join('') +
        tx('<p class="hint">在色轮上拖动偏色，双击色轮复位。下方滑杆单独调节亮度。</p>'),
      { tools: button('resetWheels', '', 'rotate-2', 'flat', tx('重置所有色轮')) }
    )
  } else if (sub === 'lut') {
    const active = lutNames[q.lut]
    content += section(
      tx('输入转换'),
      tx`<div class="lutBlock">${icon('cube')}<div><b>${esc(active?.name || tx('未使用 LUT'))}</b><p>${active ? active.size + tx(' 阶三维查找表') : tx('保持原始色彩编码，自行调整')}</p></div></div>
    <div class="two">${button('chooseLut', tx('导入 .cube'), 'folder-open', 'subtle')}${button('clearLut', tx('移除 LUT'), 'x', 'flat')}</div>
    ${active ? slider(q, 'lutMix', tx('混合比例'), 0, 100, 1, 100, '%') : ''}
    <p class="hint">导入的 3D LUT 先于手动调色生效，保存工程时会一起打包。灰片曲线未知时可留空。</p>`
    )
    if (!region())
      content += section(
        tx('复用本次调色'),
        button('cube', tx('导出全局 .cube'), 'file-export', 'subtle fill') +
          tx('<p class="hint">包含全局调色和输入 LUT。选区和剪辑仅保存在工程中。</p>')
      )
  }
  if (!editingLook())
    content += section(tx('混合'), slider(q, 'intensity', tx('调色强度'), 0, 100, 1, 100, '%'), {
      tools: region() ? button('resetColor', '', 'rotate-2', 'flat', tx('重置该选区调色')) : '',
    })
  if (!region())
    content += `<div class="inset two">${button('copyGrade', tx('复制调色'), 'copy', 'subtle')}${button('pasteGrade', tx('粘贴调色'), 'clipboard', 'subtle')}</div><div class="inset">${button('preset', tx('从其他工程读取调色'), 'folder-open', 'flat fill')}</div>`
  return content
}
function drawCurve() {
  const canvas = el('curveEditor')
  if (!canvas || !P) return
  const ctx = canvas.getContext('2d'),
    p = grade().curves[curveChannel],
    w = canvas.width,
    h = canvas.height,
    m = 16
  const x = (t) => m + (w - m * 2) * t,
    y = (t) => h - m - (h - 2 * m) * t
  function render() {
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = '#131518'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#343a40'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    for (let i = 0; i <= 4; i++) {
      ctx.moveTo(x(i / 4), m)
      ctx.lineTo(x(i / 4), h - m)
      ctx.moveTo(m, y(i / 4))
      ctx.lineTo(w - m, y(i / 4))
    }
    ctx.stroke()
    ctx.strokeStyle = '#596168'
    ctx.setLineDash([8, 8])
    ctx.beginPath()
    ctx.moveTo(x(0), y(0))
    ctx.lineTo(x(1), y(1))
    ctx.stroke()
    ctx.setLineDash([])
    const d = p.slice(1).map(([u, v], i) => (v - p[i][1]) / (u - p[i][0]))
    const slope = (i) =>
      !i
        ? d[0]
        : i === p.length - 1
          ? d.at(-1)
          : d[i - 1] * d[i] <= 0
            ? 0
            : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])
    ctx.beginPath()
    ctx.moveTo(x(0), y(p[0][1]))
    ctx.lineWidth = 3.5
    ctx.strokeStyle = ['#85e6c2', '#ff8585', '#89e598', '#77a7fb'][curveChannel]
    for (let i = 0; i < p.length - 1; i++) {
      const [u, v] = p[i],
        [a, b] = p[i + 1],
        f = (a - u) / 3
      ctx.bezierCurveTo(x(u + f), y(v + f * slope(i)), x(a - f), y(b - f * slope(i + 1)), x(a), y(b))
    }
    ctx.stroke()
    for (const [u, v] of p) {
      ctx.fillStyle = '#1d2024'
      ctx.beginPath()
      ctx.arc(x(u), y(v), 8, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }
  function pt(e) {
    const r = canvas.getBoundingClientRect()
    return [
      clamp((((e.clientX - r.left) * w) / r.width - m) / (w - 2 * m)),
      clamp(1 - (((e.clientY - r.top) * h) / r.height - m) / (h - 2 * m)),
    ]
  }
  canvas.oncontextmenu = (e) => e.preventDefault()
  canvas.onpointerdown = (e) => {
    e.preventDefault()
    pause()
    const [u, v] = pt(e)
    let i = p.findIndex((k) => Math.hypot((k[0] - u) * w, (k[1] - v) * h) < 25)
    if (e.button === 2) {
      if (i > 0 && i < p.length - 1) change(tx('删除曲线点'), () => p.splice(i, 1))
      return
    }
    if (i < 0 && (p.length >= 32 || p.some((z) => Math.abs(z[0] - u) < 0.01))) return
    begin()
    if (i < 0) {
      i = p.findIndex((z) => z[0] > u)
      p.splice(i, 0, [u, v])
      render()
      updateLook()
    }
    pointerSession(
      e,
      (ev) => {
        let [a, b] = pt(ev)
        p[i] = [
          !i ? 0 : i === p.length - 1 ? 1 : rnd(clamp(a, p[i - 1][0] + 0.009, p[i + 1][0] - 0.009), 5),
          rnd(b, 5),
        ]
        render()
        updateLook()
      },
      () =>
        commit(
          targetPrefix() + tx('调整') + [tx('总'), tx('红'), tx('绿'), tx('蓝')][curveChannel] + tx('曲线')
        )
    )
  }
  render()
}
function drawWheels() {
  $$('[data-wheel]').forEach((cv) => {
    const k = +cv.dataset.wheel,
      c = cv.getContext('2d'),
      q = grade().wheels[k],
      r = 94
    function paint() {
      c.clearRect(0, 0, 208, 208)
      c.save()
      c.translate(104, 104)
      c.beginPath()
      c.arc(0, 0, r, 0, Math.PI * 2)
      let a = c.createConicGradient(0, 0, 0)
      for (let i = 0; i <= 12; i++) a.addColorStop(i / 12, `hsl(${360 - i * 30} 66% 56%)`)
      c.fillStyle = a
      c.fill()
      let fill = c.createRadialGradient(0, 0, 0, 0, 0, r)
      fill.addColorStop(0, '#80878d')
      fill.addColorStop(1, '#80878d00')
      c.fillStyle = fill
      c.fill()
      c.lineWidth = 1
      c.strokeStyle = '#ffffff66'
      c.beginPath()
      c.moveTo(-r, 0)
      c.lineTo(r, 0)
      c.moveTo(0, -r)
      c.lineTo(0, r)
      c.stroke()
      c.beginPath()
      c.arc((q[0] * r) / 100, (q[1] * r) / 100, 8, 0, Math.PI * 2)
      c.lineWidth = 7
      c.strokeStyle = '#20262b'
      c.stroke()
      c.lineWidth = 3
      c.strokeStyle = '#fff'
      c.stroke()
      c.restore()
      el('wxy' + k).textContent = q[0] + ' / ' + q[1]
    }
    cv.onpointerdown = (e) => {
      pause()
      begin()
      const move = (ev) => {
        let box = cv.getBoundingClientRect(),
          x = (((ev.clientX - box.left) / box.width - 0.5) * 208) / r,
          y = (((ev.clientY - box.top) / box.height - 0.5) * 208) / r,
          z = Math.max(1, Math.hypot(x, y))
        q[0] = Math.round((x / z) * 100)
        q[1] = Math.round((y / z) * 100)
        paint()
        updateLook()
      }
      move(e)
      pointerSession(e, move, () => commit(targetPrefix() + tx('色轮偏色')))
    }
    cv.ondblclick = () =>
      change(tx('复位色轮'), () => {
        q[0] = q[1] = 0
      })
    paint()
  })
}
