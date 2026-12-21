'use strict'
function regionSummary() {
  if (!el('coords') || !region()) return
  let [x, y, r, b] = bounds(regionPoints(region()))
  el('coords').textContent =
    `X  ${num(x * 100)} – ${num(r * 100)} %     Y  ${num(y * 100)} – ${num(b * 100)} %`
}
function areaPanel() {
  let z = state().regions,
    r = region()
  let s = section(
    tx('创建选区'),
    tx`<div class="shapeTools">${[
      ['free', tx('自由画'), 'lasso'],
      ['polygon', tx('多边形'), 'polygon'],
      ['rect', tx('矩形'), 'rectangle'],
      ['ellipse', tx('椭圆'), 'oval-vertical'],
    ]
      .map(([k, l, i]) => button('shape-' + k, l, i, tool === k ? 'selected' : 'subtle'))
      .join(
        ''
      )}</div><p class="hint">选择一种画法，直接在画面上圈选。选区固定在原片坐标上，跟随构图变换。</p>`,
    { tools: `<small>${z.length} / 6</small>` }
  )
  if (!z.length)
    return (
      s +
      tx`<div class="emptyText">${icon('lasso')}<b>局部调整</b><p>比如单独提亮一张脸，或压低天空的高光。每个区域都有独立的调色参数和羽化范围。</p></div>`
    )
  s += section(
    tx('区域列表'),
    z
      .map(
        (
          p,
          i
        ) => tx`<div class="rowItem areaRow ${activeRegion === i ? 'on' : ''}"><button class="flat ib" data-eye="${i}" title="${p.enabled ? tx('关闭') : tx('启用')}选区">${icon(p.enabled ? 'eye' : 'eye-off')}</button>
 <button data-region="${i}" class="flat"><span>${esc(p.name)}</span><small>${p.invert ? tx('反选 · ') : ''}${num(p.opacity)}%</small></button>
 <button data-area-name="${i}" class="flat ib" title="修改选区名">${icon('pencil')}</button></div>`
      )
      .join(''),
    { tools: button('global', tx('全局调色'), '', 'flat') }
  )
  if (!r) return s + tx('<div class="inset hint">点选一个区域，查看轮廓和参数。</div>')
  const live = maskParameters(r)
  s += maskPanel(r)
  s += section(
    tx('检查范围'),
    segmentButtons(
      { outline: tx('轮廓'), tint: tx('覆盖'), matte: tx('黑白'), off: tx('隐藏') },
      regionView,
      'view'
    ) +
      tx`<div class="areaInfo"><div><span>${r.points.length} 个点</span><span class="numeric" id="regionTime">${tc(sourceTime())}</span>${button('points', tx('坐标'), '', 'flat action')}</div><span class="numeric" id="coords"></span></div><p class="hint">拖动轮廓点改变形状，拖动其他位置移动选区。黑白模式下，白色受影响，灰色是羽化过渡。</p>`
  )
  s += section(
    escName(r.name),
    tx`<button class="primary fill" data-cmd="gradeArea">${icon('adjustments-horizontal')} 调整此区域的颜色</button>` +
      slider(live, 'feather', tx('羽化'), 0, 50, 0.1, 0, '%') +
      slider(live, 'opacity', tx('不透明度'), 0, 100, 1, 100, '%') +
      `<div class="two">${button('invert', tx('反选范围'), 'switch-horizontal', r.invert ? 'selected' : 'subtle')}${button('regionEnable', r.enabled ? tx('暂时关闭') : tx('启用选区'), r.enabled ? 'eye-off' : 'eye', 'subtle')}</div>`,
    { tools: button('deleteArea', '', 'trash', 'flat', tx('删除选区')) }
  )
  s += section(
    tx('位置与大小'),
    slider(live, 'centerX', tx('中心 X'), -100, 200, 0.1, 50, '%') +
      slider(live, 'centerY', tx('中心 Y'), -100, 200, 0.1, 50, '%') +
      slider(live, 'width', tx('宽度'), 0.1, 300, 0.1, 100, '%') +
      slider(live, 'height', tx('高度'), 0.1, 300, 0.1, 100, '%')
  )
  if (!keyed(r))
    s += section(
      tx('终点位移'),
      slider(r, 'dx', tx('水平'), -150, 150, 0.1, 0, '%') +
        slider(r, 'dy', tx('垂直'), -150, 150, 0.1, 0, '%') +
        tx`<div class="two">${button('toStart', tx('查看起点'), 'player-skip-back', 'flat')}${button('toEnd', tx('查看终点'), 'player-skip-forward', 'flat')}</div><p class="hint">按原片的宽高百分比平移，片段起点到终点之间匀速过渡。</p>`,
      { tools: button('resetOffset', '', 'rotate-2', 'flat', tx('清空位移')) }
    )
  return s
}
const escName = (s) => (s.length > 20 ? s.slice(0, 19) + '…' : s)
function frameLabel(q) {
  return `${q.width} × ${q.height}  ·  ${num(q.fps, 3)} fps`
}
function rateControls(e, audio = false) {
  const key = e.reverse ? 'back' : 'forward'
  const speed = String(rnd(e.speed, 2))
  const presets = [0.25, 0.5, 0.75, 1]
    .map((n) => {
      const value = String(n)
      return `<button data-speed="${value}" class="${value === speed ? 'selected' : ''}" aria-pressed="${value === speed}">${n === 1 ? tx('原速') : value + '×'}</button>`
    })
    .join('')
  return (
    `<div class="directionRow"><span>${tx('播放方向')}</span>
      ${segmentButtons({ forward: tx('正放'), back: tx('倒放') }, key, 'direction')}</div>
      <div class="directionRow slowRow"><span>${tx('慢放')}</span><div class="choices flex">${presets}</div></div>` +
    slider(e, 'speed', tx('速度'), 0.25, 4, 0.01, 1, '×') +
    `<div class="line"><span>${tx('片段时长')}</span><b class="numeric" id="cutDuration">${tc(dur(e))}</b></div>` +
    (!audio && e.reverse && item().linked && clip().audio
      ? `<p class="hint">${tx('原声随画面倒放，独立音轨不变。')}</p>`
      : '')
  )
}
function editPanel() {
  const z = item(),
    e = edit(),
    c = clip(),
    s = sound()
  let head = `<div class="targetLine"><b>${icon(s ? 'music' : 'movie')}${s ? tx('声音 ') + (activeSound + 1) : tx('片段 ') + (P.active + 1) + ' / ' + P.clips.length}</b><div class="tools">${button('duplicate', '', 'copy', 'flat', tx('复制片段'))}${button('remove', '', 'trash', 'flat', tx('移除片段'))}</div></div><div class="clipMeta"><b title="${esc(s ? s.source : z.source)}">${esc(s ? s.sourceName : c.name)}</b><span class="numeric">${s ? tc(dur(s)) + '  ·  ' + num(s.speed, 2) + '×' : frameLabel(c) + '  ·  ' + c.bitDepth + ' bit'}</span></div>`
  head += protectionRow(s || z, !!s)
  if (s) {
    let len = dur(s)
    return (
      head +
      section(
        tx('声音片段'),
        `<div class="two">${button('replaceSound', tx('替换声音'), 'replace', 'subtle')}${button('mutePart', s.muted ? tx('恢复声音') : tx('静音'), s.muted ? 'volume-off' : 'volume', s.muted ? 'selected' : 'subtle')}</div>` +
          slider(s, 'volume', tx('音量'), 0, 200, 1, 100, '%') +
          rateControls(s, true) +
          slider(s, 'fadeIn', tx('淡入'), 0, len, 0.01, 0, 's') +
          slider(s, 'fadeOut', tx('淡出'), 0, len, 0.01, 0, 's')
      ) +
      section(
        tx('声音裁切'),
        slider(s, 'at', tx('放置时间'), 0, Math.max(0.01, total() - 0.01), 0.001, 0, 's') +
          slider(s, 'start', tx('素材入点'), 0, s.duration, 0.001, 0, 's') +
          slider(s, 'end', tx('素材出点'), 0, s.duration, 0.001, s.duration, 's') +
          tx`<div class="two">${button('in', tx('设入点'), 'player-track-prev', 'subtle')}${button('out', tx('设出点'), 'player-track-next', 'subtle')}</div><p class="hint">拖动音轨调整时间，两端可以裁切。超出视频长度的声音不导出。</p>`
      ) +
      `<div class="inset">${button('returnVideo', tx('回到视频片段'), 'arrow-back-up', 'flat fill')}</div>` +
      audioList()
    )
  }
  head += section(tx('速度与方向'), rateControls(e), {
    tools: button('resetRate', '', 'rotate-2', 'flat', tx('恢复正放和原速')),
  })
  const values = ['source', '16:9', '9:16', '4:3', '3:4', '1:1', '4:5', '2.39:1']
  let frame = P.clips[0].state.edit
  if (frame.canvas.startsWith('custom:')) values.push(frame.canvas)
  let s1 = section(
    tx('画幅和构图'),
    tx`<div class="line"><label for="ratio">成片画幅</label><select id="ratio">${values.map((r) => `<option value="${r}" ${r === frame.canvas ? 'selected' : ''}>${r === 'source' ? tx('跟随首段') : r.startsWith('custom:') ? tx('自定义裁切') : r}</option>`).join('')}</select><small class="numeric">${outputSize().join(' × ')}</small></div>
 ${button('cropFrame', tool === 'crop' ? tx('取消框选') : tx('框选裁切画面'), 'crop', tool === 'crop' ? 'selected fill' : 'subtle fill')}
 ${segmentButtons({ fill: tx('填满画面'), fit: tx('完整显示') }, e.fit ? 'fit' : 'fill', 'fit')}
 <div class="four">${button('turnLeft', tx('左转'), 'rotate', 'flat', tx('逆时针旋转 90°'))}${button('turnRight', tx('右转'), 'rotate-clockwise', 'flat', tx('顺时针旋转 90°'))}${button('flipX', tx('水平'), 'flip-horizontal', e.flipX ? 'selected' : 'flat', tx('水平镜像'))}${button('flipY', tx('垂直'), 'flip-vertical', e.flipY ? 'selected' : 'flat', tx('垂直镜像'))}</div>
 <div class="line motionLine"><label><input id="motion" type="checkbox" ${e.motion ? 'checked' : ''}> 起止运镜</label>${e.motion ? segmentButtons(e.reverse ? { last: tx('起点'), first: tx('终点') } : { first: tx('起点'), last: tx('终点') }, poseKey, 'pose') : tx('<span class="muted">可拖动画面，滚轮缩放</span>')}</div>
 ${e.motion ? segmentButtons({ smooth: tx('缓入缓出'), linear: tx('匀速') }, e.ease, 'ease') : ''}` +
      slider(pose(), 'zoom', tx('缩放'), 10, 500, 0.1, 100, '%') +
      slider(pose(), 'x', tx('水平移动'), -150, 150, 0.1, 0, '%') +
      slider(pose(), 'y', tx('垂直移动'), -150, 150, 0.1, 0, '%') +
      slider(pose(), 'angle', tx('旋转'), -180, 180, 0.1, 0, '°'),
    { tools: button('resetPose', '', 'rotate-2', 'flat', tx('重置构图与运镜')) }
  )
  s1 += section(
    tx('画面降噪'),
    slider(e, 'denoise', tx('导出降噪'), 0, 100, 1, 0, '%') +
      tx('<p class="hint">只作用于当前镜头，导出时使用原片计算。</p>')
  )
  s1 += section(
    tx('片段裁切'),
    slider(e, 'start', tx('原片入点'), 0, c.duration, 0.001, 0, 's') +
      slider(e, 'end', tx('原片出点'), 0, c.duration, 0.001, c.duration, 's') +
      tx`<div class="two">${button('in', tx('设入点'), 'player-track-prev', 'subtle')}${button('out', tx('设出点'), 'player-track-next', 'subtle')}</div><div class="line"><span>原片位置</span><b id="posSource" class="numeric">${tc(sourceTime())}</b></div>`,
    { tools: button('resetTrim', '', 'rotate-2', 'flat', tx('恢复原长与原速')) }
  )
  s1 += section(
    tx('声音'),
    `${c.audio && z.linked ? slider(e, 'volume', tx('原声音量'), 0, 200, 1, 100, '%') : `<p class="hint">${c.audio ? tx('视频原声已停用') : tx('本段无原声')}</p>`}<div class="two">${c.audio ? button('detach', z.linked ? tx('分离原声') : tx('启用原声'), 'unlink', 'subtle') : button('sound', tx('添加声音'), 'music-plus', 'subtle')}${button('replaceSound', tx('替换声音'), 'replace', 'subtle')}</div>`
  )
  s1 += section(
    tx('片段顺序'),
    tx`<div class="two">${button('prevClip', tx('前移'), 'arrow-left', 'subtle')}${button('nextClip', tx('后移'), 'arrow-right', 'subtle')}</div><p class="hint">也可以在时间线上拖动视频换序。</p>`
  )
  return head + s1 + audioList()
}

function audioList() {
  if (!P.sounds.length) return ''
  const list = P.sounds
    .map((s, i) => {
      const out = s.at >= total(),
        label = out ? tx('画面外') : tc(s.at)
      return tx`<div class="rowItem areaRow ${activeSound === i ? 'on' : ''}"><button class="ib flat" title="切换静音" data-audiomute="${i}">${icon(s.muted ? 'volume-off' : 'volume')}</button><button class="flat audioPick" data-audio="${i}" title="${esc(s.sourceName)}"><span>${i + 1}　${esc(s.sourceName)}</span><small>${label}</small></button><button class="flat ib" data-audiodel="${i}" title="移除这段声音">${icon('trash')}</button></div>`
    })
    .join('')
  return section(tx('独立声音 · ') + P.sounds.length, list, {
    tools: button('sound', '', 'plus', 'flat', tx('添加声音')),
  })
}

function stepSubtitle(a) {
  const parts = [a.version]
  // An empty version has no active clip. Only quote a bin size when it was archived.
  if (!a.empty) parts.push(tx('片段') + ' ' + (1 + (a.active || 0)), tc(a.time))
  else if (a.originalBin) parts.push(tx`素材箱共 ${a.originalBin.length} 项`)
  parts.push((a.at || '').slice(-8))
  return esc(parts.filter(Boolean).join('  ·  '))
}

function logPanel() {
  let list = logSub === 'history' ? P.history : logSub === 'marks' ? P.markers : P.versions
  let html = `<div class="targetLine"><b>${icon('versions')}${esc(P.version || tx('当前版本'))}</b>${button('rename', tx('编辑信息'), 'pencil', 'flat')}</div>`
  html += `<div class="inset"><p class="commentPreview">${esc(P.note || tx('还没有写修改说明，导出对比图时可自动列出改动。'))}</p>
 <div class="two">${button('snapshot', tx('留存版本'), 'versions', 'subtle')}${button('handoff', tx('交给助手'), 'copy', 'subtle')}</div></div>`
  html += `<div class="inset">${segmentButtons({ versions: tx('版本 ') + (P.versions.length + 1), history: tx('过程 ') + P.history.length, marks: tx('意见 ') + P.markers.length }, logSub, 'log')}</div>`
  if (logSub === 'versions')
    html +=
      '<div class="inset">' +
      button(
        'versionCap',
        tx('原版常驻 · 已用 ') + (P.versions.length + 1) + ' / ' + versionLimit() + tx(' 版'),
        'settings',
        'flat fill'
      ) +
      '</div>'
  if (P.history.length && logSub !== 'marks')
    html +=
      '<div class="inset">' + button('replay', tx('回放调整过程'), 'player-play', 'subtle fill') + '</div>'
  if (logSub === 'marks')
    html += `<div class="inset">${button('mark', tx('写下此处的意见'), 'flag-3', 'flat action')}</div>`
  if (!list.length)
    html += `<div class="emptyText">${icon('history')}<b>${logSub === 'versions' ? tx('留住下一次修改前的版本') : logSub === 'marks' ? tx('在指定画面上写意见') : tx('每次调整都会记在这里')}</b><p>${logSub === 'versions' ? tx('保存片段、声音和调色状态，方便回看每一版。') : logSub === 'marks' ? tx('移动播放头后按 M，可记录时间和改动要求。') : tx('点击历史中的任一步，即可回到当时的参数。')}</p></div>`
  else {
    html += '<div class="entries">'
    const rows = list.map((a, i) => ({ a, i }))
    if (logSub !== 'marks') rows.reverse()
    else rows.sort((x, y) => markerTime(x.a) - markerTime(y.a))
    for (let { a, i } of rows) {
      if (logSub === 'marks') {
        let t = markerTime(a)
        html += tx`<div class="entry ${a.done ? 'complete' : ''}"><div class="rowItem"><input type="checkbox" data-done="${i}" ${a.done ? 'checked' : ''} title="已处理"><button class="flat jump numeric" data-jump="${i}" ${t < 0 ? 'disabled' : ''}>${t >= 0 ? tc(t) : tx('已裁去')}</button><button class="flat action" data-reviewclip="${i}" ${t < 0 ? 'disabled' : ''} title="回看这个镜头，结束后停回意见时间">${icon('player-play')}回看</button><div class="tools"><button class="flat ib" data-markedit="${i}" title="编辑">${icon('pencil')}</button><button class="flat ib" data-markdel="${i}" title="删除意见">${icon('x')}</button></div></div><p>${esc(a.text)}</p></div>`
      } else
        html += tx`<div class="entry"><div class="rowItem"><b>${esc((a.original ? tx('原版 · ') : '') + (a.empty ? tx('空时间线') : a.name || a.version || tx('记录')))}</b><button data-inspect="${i}" class="flat ib" title="只预览，不修改工程">${icon('eye')}</button><button data-restore="${i}" class="flat action">${icon('arrow-back-up')}恢复</button>${logSub === 'versions' && !a.original && i > 0 ? tx`<button class="flat ib" data-versiondel="${i}" title="删除版本">${icon('x')}</button>` : ''}</div><div class="entrySub">${stepSubtitle(a)}</div>${a.note && (logSub === 'versions' || !i || a.note !== list[i - 1]?.note) ? `<p>${esc(a.note)}</p>` : ''}</div>`
    }
    html += '</div>'
  }
  return html
}
function switchTab(t) {
  if (t !== 'color') lookMode = false
  tool = ''
  drawing = null
  if (t === 'area') {
    if (activeRegion < 0 && state()?.regions.length) activeRegion = 0
    setMode('graded')
  } else if (t === 'color' && tab !== 'area') activeRegion = -1
  if (t !== 'area' && t !== 'color') activeRegion = -1
  tab = t
  if (t !== 'cut') activeSound = -1
  paintPanel(false)
  if (P) paintTracks()
  requestDraw()
}
function paintPanel(keepScroll = true) {
  const box = el('inspector'),
    top = keepScroll ? box.scrollTop : 0
  bindings = []
  $$('[data-tab]').forEach((b) => markSelected(b, b.dataset.tab === tab))
  el('scopes').hidden = tab !== 'color' || !P
  if (!P) {
    panel.innerHTML =
      tx('<div class="emptyText"><b>等待素材</b><p>导入镜头后即可调色或剪辑。</p></div>') +
      (blankDoc
        ? '<div class="inset">' +
          button('versionCap', tx('原版常驻 · 最多 ') + versionLimit() + tx(' 版'), 'settings', 'flat fill') +
          (blankDoc.versions.some((a) => a.clips?.length)
            ? button('recoverVersion', tx('从版本恢复时间线'), 'versions', 'subtle fill')
            : '') +
          '</div>'
        : '')
    return
  }
  panel.innerHTML =
    tab === 'color' ? gradePanel() : tab === 'area' ? areaPanel() : tab === 'cut' ? editPanel() : logPanel()
  syncSliders()
  drawCurve()
  drawWheels()
  regionSummary()
  syncKeyUI()
  box.scrollTop = top
  paintScope()
}
panel.addEventListener('input', (e) => {
  let t = e.target
  if (t.dataset.bind != null) applyBinding(+t.dataset.bind, t.value)
})
panel.addEventListener('change', (e) =>
  guarded(() => {
    let t = e.target,
      d = t.dataset
    if (d.bind != null) applyBinding(+d.bind, t.value, true)
    if (d.num != null) {
      if (t.value !== '') applyBinding(+d.num, t.value, true)
      else t.value = bindings[+d.num].obj[bindings[+d.num].key]
    }
    if (t.id === 'motion')
      change(tx('切换起止运镜'), () => {
        let q = edit()
        q.motion = t.checked
        if (q.motion) q.last = clone(q.first)
        poseKey = q.reverse ? 'last' : 'first'
        current = offset()
      })
    if (t.id === 'ratio')
      change(tx('成片画幅 ') + t.value, () => P.clips.forEach((z) => (z.state.edit.canvas = t.value)))
    if (d.done != null) change(tx('更新修改意见'), () => (P.markers[+d.done].done = t.checked), false)
  })
)
panel.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.type === 'number') e.target.blur()
})
panel.addEventListener('dblclick', (e) => {
  const row = e.target.closest('.control')
  if (!row || e.target.type === 'number') return
  let i = +row.querySelector('input').dataset.bind
  applyBinding(i, bindings[i].base, true)
})
panel.addEventListener('click', (e) =>
  guarded(async () => {
    const b = e.target.closest('button')
    if (!b || b.dataset.cmd != null) return
    const d = b.dataset
    if (d.fold != null) {
      keepGroups.has(d.fold) ? keepGroups.delete(d.fold) : keepGroups.add(d.fold)
      paintPanel()
    }
    if (d.sub != null) {
      sub = d.sub
      paintPanel(false)
    }
    if (d.channel != null) {
      curveChannel = +d.channel
      paintPanel()
    }
    if (d.tone != null) {
      pickedTone = +d.tone
      paintPanel()
    }
    if (d.region != null) {
      activeRegion = +d.region
      tool = ''
      drawing = null
      regionView = 'outline'
      paintPanel()
      draw()
    }
    if (d.eye != null)
      change(tx('切换选区'), () => {
        let r = state().regions[+d.eye]
        r.enabled = !r.enabled
      })
    if (d.areaName != null) {
      let r = state().regions[+d.areaName]
      let v = await promptText(tx('选区名称'), tx('方便下一次修改时定位'), r.name, false, 48)
      if (v) change(tx('修改选区名'), () => (r.name = v))
    }
    if (d.view != null) {
      regionView = d.view
      paintPanel()
      draw()
    }
    if (d.fit != null) change(tx('调整适配方式'), () => (edit().fit = d.fit === 'fit'))
    if (d.pose != null) {
      poseKey = d.pose
      focusPose()
      paintPanel()
      draw()
    }
    if (d.ease != null) change(tx('调整运镜节奏'), () => (edit().ease = d.ease))
    if (d.direction != null) changeDirection(d.direction === 'back')
    if (d.speed != null) changeRate(+d.speed)
    if (d.audio != null) {
      let s = P.sounds[+d.audio]
      chooseSound(+d.audio, s.at < total() ? s.at : current)
      el('inspector').scrollTop = 0
    }
    if (d.audiomute != null)
      change(tx('切换独立声音静音'), () => {
        let s = P.sounds[+d.audiomute]
        s.muted = !s.muted
      })
    if (d.audiodel != null)
      change(tx('移除独立声音'), () => {
        P.sounds.splice(+d.audiodel, 1)
        activeSound = -1
      })
    if (d.log != null) {
      logSub = d.log
      paintPanel(false)
    }
    if (d.jump != null) go(markerTime(P.markers[+d.jump]))
    if (d.reviewclip != null) await auditionMarker(+d.reviewclip)
    if (d.markdel != null) change(tx('删除意见'), () => P.markers.splice(+d.markdel, 1), false)
    if (d.markedit != null) await editMarker(+d.markedit)
    if (d.versiondel != null && +d.versiondel > 0 && !P.versions[+d.versiondel]?.original)
      change(tx('删除版本'), () => P.versions.splice(+d.versiondel, 1), false)
    if (d.inspect != null) await reviewHistory(+d.inspect, false, logSub)
    if (d.restore != null) restoreStep((logSub === 'versions' ? P.versions : P.history)[+d.restore])
  })
)
