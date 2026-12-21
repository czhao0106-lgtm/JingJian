'use strict'
function filesMenu() {
  const files = [
    { text: tx('新建工程…'), icon: 'plus', hot: 'Ctrl+N', fn: createDocument },
    { text: tx('打开工程…'), icon: 'folder-open', hot: 'Ctrl+O', fn: () => loadMedia('project') },
    { text: tx('导入素材…'), icon: 'video-plus', hot: 'Ctrl+I', fn: () => loadMedia('bin') },
    {
      text: tx('工程另存为…'),
      icon: 'device-floppy',
      hot: 'Ctrl+Shift+S',
      disabled: !currentDoc(),
      fn: () => saveProject(true),
    },
    { text: tx('交给助手继续调整'), icon: 'copy', disabled: !currentDoc(), fn: handoff },
    null,
    { text: tx('存储设置'), icon: 'settings', fn: storageDialog },
    { text: tx('返回首页'), icon: 'arrow-left', fn: toStartPage },
  ]
  if (recoverable) files.push({ text: tx('恢复上次的草稿'), icon: 'history', fn: () => loadMedia('recover') })
  if (recent.length)
    files.push(
      null,
      tx('最近工程'),
      ...recent.map((text, index) => ({ text: prettyFile(text), fn: () => loadMedia('recent', null, index) }))
    )
  menu(el('fileMenu'), files)
}
function toggleFocus() {
  document.body.classList.toggle('focus')
  el('focusBtn').innerHTML = icon(document.body.classList.contains('focus') ? 'minimize' : 'maximize')
  requestAnimationFrame(stageSize)
}
function shortInfo() {
  const c = clip()
  return dialog(
    tx('素材信息'),
    tx`<div class="infoRows">${Object.entries({
      [tx('文件')]: c.name,
      [tx('原始路径')]: c.path,
      [tx('显示尺寸')]: c.width + ' × ' + c.height,
      [tx('时长')]: tc(c.duration),
      [tx('帧率')]: num(c.fps, 3) + ' fps',
      [tx('视频编码')]: `${c.codec} · ${c.pixelFormat} · ${c.bitDepth} bit`,
      [tx('色彩标记')]: `${c.matrix} / ${c.primaries} / ${c.transfer}`,
      [tx('输入范围')]: c.range === 'pc' ? tx('全范围') : c.range === 'tv' ? tx('视频范围') : tx('未标记'),
      [tx('原声')]: c.audio ? tx('有') : tx('无'),
      [tx('工程文件')]: projectFile || tx('尚未另存'),
    })
      .map(([k, v]) => `<div><span>${k}</span><b class="selectable">${esc(v)}</b></div>`)
      .join(
        ''
      )}</div><p class="hint">相机元数据不一定能确定拍摄曲线。灰片起调使用明暗分布，未自动指定 Log 类型。</p>`,
    [{ text: tx('关闭'), primary: true }],
    'medium'
  )
}
function helpDialog() {
  const steps = [
    [
      tx('导入和存放'),
      tx(
        '将视频和一份脚本一起拖到首页，或在素材箱里导入。双击预览，按 I / O 标记范围。齿轮可设置工程、成片、缓存、草稿的位置。.jjp 文件引用原片。'
      ),
    ],
    [
      tx('AI 助手'),
      tx(
        '写下想要的颜色，复制说明给本机 AI，或导出 ZIP 给聊天助手。收到阶段方案或导入 plan.json 后先对比原片，再载入方案。在「调色 → 全片风格」微调强度。'
      ),
    ],
    [
      tx('灰片调色'),
      tx(
        '先设输入黑白场，再调曝光、色温和饱和度。也可点「灰片起调」查看建议值。双击参数名复位。点「划像」看原色与当前调色。'
      ),
    ],
    [
      tx('自由选区'),
      tx(
        '选区里可画多边形、自由轮廓、矩形和椭圆。红色覆盖和黑白遮罩能查验范围。羽化按画面短边的百分比计算，点「调整此区域的颜色」单独修改。'
      ),
    ],
    [
      tx('遮罩动画'),
      tx(
        '选中区域，按 K 添加关键帧，移动播放头后拖动遮罩或调整羽化与不透明度。拖动菱形可改时间，按 [ 或 ] 跳转。'
      ),
    ],
    [
      tx('剪辑和声音'),
      tx(
        '拖动片段换序，拖边缘裁切。在剪辑页拖动画面平移，滚轮缩放。勾选起止运镜后可分别设置两个位置。原声可以分离或替换，独立音轨可移动和淡入淡出。'
      ),
    ],
    [
      tx('版本和交付'),
      tx(
        '记录页可留存版本、回看过程、添加定点意见。默认保留 8 版，含原版和当前版，可设 5～10 版。原版不会被轮换。点「成片目录」打开导出文件夹。对比图在「导出」右侧的菜单里。选区和辅助线不会写进成片。'
      ),
    ],
  ]
  const keys = [
    ['Ctrl + N', tx('新建工程')],
    ['Ctrl + O', tx('打开工程')],
    ['Ctrl + I', tx('导入素材')],
    ['B', tx('素材箱')],
    ['K', tx('遮罩关键帧')],
    [tx('空格'), tx('播放 / 暂停')],
    ['←  →', tx('前后逐帧')],
    ['I   O', tx('设置入点 / 出点')],
    ['S', tx('分割片段')],
    ['M', tx('时间点意见')],
    ['C', tx('切换划像')],
    ['G', tx('构图线')],
    ['F', tx('放大监看')],
    ['Ctrl + S', tx('保存工程')],
    ['Ctrl + Z / Y', tx('撤销 / 重做')],
    ['Ctrl + D', tx('复制片段')],
    ['Delete', tx('移除片段')],
    ['Ctrl + E', tx('导出视频或纯音频')],
    ['Esc', tx('退出工具或放大')],
  ]
  return dialog(
    tx('使用镜笺'),
    `<div class="helpGrid"><div>${steps.map(([t, x]) => `<div class="helpPart"><b>${t}</b><p>${x}</p></div>`).join('')}</div><div class="keyGrid">${keys.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div></div>`,
    [{ text: tx('知道了'), primary: true }],
    'help'
  )
}
async function autoGrade() {
  if (region()) return
  pause()
  const e = edit()
  const result = await busy(tx('分析片段明暗'), () =>
    rpc('analyze', { path: item().source, start: e.start, end: e.end })
  )
  if (!result) return
  const q = result.grade
  const yes = await dialog(
    tx('灰片起调'),
    tx`<p>取样 ${result.samples} 帧。亮度分布来自源片，只建议基础参数，不判断相机型号。</p>
 <div class="readouts"><div>暗部<b>${result.shadows}%</b></div><div>中值<b>${result.mid}%</b></div><div>亮部<b>${result.highlights}%</b></div></div>
 <div class="infoRows">${Object.entries({
   inputBlack: tx('输入黑场'),
   inputWhite: tx('输入白场'),
   contrast: tx('对比度'),
   midtones: tx('中间调'),
   saturation: tx('饱和度'),
   vibrance: tx('自然饱和度'),
   rolloff: tx('高光柔化'),
 })
   .map(
     ([k, label]) =>
       `<div><span>${label}</span><b class="numeric">${num(grade()[k])}　→　${num(q[k])}</b></div>`
   )
   .join(
     ''
   )}</div><p class="hint">只替换以上项目。已有 LUT、局部调色和其他参数会保留。可按 Ctrl+Z 撤销。</p>`,
    [{ text: tx('取消') }, { text: tx('应用建议值'), value: true, primary: true }],
    'medium'
  )
  if (yes) {
    change(tx('灰片起调 · ') + result.samples + tx(' 帧分析'), () => Object.assign(grade(), q))
    setMode('split')
  }
}
async function pointsDialog() {
  const r = region(),
    c = clip()
  if (!r) return
  const pts = regionPoints(r)
  const html = pts
    .map(
      ([x, y], i) =>
        `<tr><td>${i + 1}</td><td>${num(x * 100, 3)}%</td><td>${num(y * 100, 3)}%</td><td>${Math.round(x * c.width)} , ${Math.round(y * c.height)}</td></tr>`
    )
    .join('')
  const ok = await dialog(
    tx('选区范围 · ') + r.name,
    tx`<p>原片左上角为坐标原点。以下是 ${tc(sourceTime())} 的实际位置，含当前时刻的位移。</p>
 <div class="detailBox">${c.width} × ${c.height}　·　羽化 ${num(maskAt(r).feather)}%　·　不透明度 ${num(maskAt(r).opacity)}%${r.invert ? tx('　·　已反选') : ''}</div>
 <div class="tableScroll"><table><thead><tr><th>点</th><th>水平</th><th>垂直</th><th>原片像素</th></tr></thead><tbody>${html}</tbody></table></div>`,
    [{ text: tx('关闭') }, { text: tx('复制选区参数'), primary: true, value: true }],
    'medium'
  )
  if (ok) {
    await rpc('copy', { text: JSON.stringify(r) })
    toast(tx('已复制选区和调色参数'))
  }
}
function resetKeys(list, label) {
  change(label, () => {
    for (const k of list.split(' ')) grade()[k] = clone(defaults.grade[k])
  })
}
async function command(k, b) {
  if (k === 'language') return switchLanguage()
  if (k === 'versionCap') return manageVersions()
  if (k === 'recoverVersion') return recoverFromEmpty()
  if (k === 'handoff') return handoff()
  if (k === 'protectClip') return protectionDialog()
  if (k === 'lookMode') return toggleLook()
  if (k === 'cancelMonitor') return cancelMonitors()
  if (k === 'startPage') return toStartPage()
  if (k === 'create') return createDocument()
  if (k === 'save') return saveProject()
  if (k === 'recover') return loadMedia('recover')
  if (k === 'importStart' || k === 'importBin' || k === 'append') return loadMedia('bin')
  if (k === 'importFolder') return loadMedia('folder')
  if (
    k === 'binToggle' ||
    k === 'binView' ||
    k === 'previewBin' ||
    k === 'appendBin' ||
    k === 'sourceClose' ||
    k.startsWith('src')
  )
    return libraryCommand(k)
  if (k === 'rename' && blankDoc) {
    let name = await promptText(tx('修改工程名'), tx('工程名称'), blankDoc.title, false, 80)
    if (name) {
      blankDoc.title = name
      markDirty()
    }
    return
  }
  if (k === 'project') return loadMedia('project')
  if (['sound', 'replaceSound'].includes(k)) return loadMedia(k)
  if (k === 'fileMenu') return filesMenu()
  if (k === 'help') {
    pause()
    return helpDialog()
  }
  if (k === 'deliveryFolder') return rpc('folders', { action: 'show', field: 'output' })
  if (k === 'folders') return storageDialog()
  if (k === 'undo' || k === 'redo') return undo(k === 'redo')
  if (!P) return
  if (['addKey', 'nextKey', 'prevKey', 'freezeKeys'].includes(k)) return maskCommand(k)
  if (k.startsWith('shape-')) return startShape(k.slice(6))
  switch (k) {
    case 'rename':
      return rename()
    case 'info':
      return shortInfo()
    case 'sheet':
      return sheetDialog()
    case 'video':
      return exportVideo()
    case 'exportMenu':
      return menu(
        el('exportMenu'),
        [
          { text: tx('当前静帧…'), icon: 'camera', fn: () => deliver('still') },
          { text: tx('纯音频…'), icon: 'music', fn: () => exportVideo(true) },
          { text: tx('全局调色 LUT…'), icon: 'cube', fn: () => deliver('cube') },
          { text: tx('同帧对比图…'), icon: 'photo-scan', fn: sheetDialog },
        ],
        true
      )
    case 'cube':
      return deliver('cube')
    case 'grid':
      showGuides = !showGuides
      updateControls()
      break
    case 'focus':
      toggleFocus()
      break
    case 'proof':
      return proof()
    case 'play':
      return togglePlay()
    case 'prev':
      return nextFrame(-1)
    case 'next':
      return nextFrame(1)
    case 'home':
      return go(0)
    case 'end':
      return go(total())
    case 'toStart':
      return go(offset(), false, P.active)
    case 'toEnd':
      return go(offset() + partLen(item()), false, P.active)
    case 'loop':
      looping = !looping
      updateControls()
      break
    case 'mute':
      monitorMuted = !monitorMuted
      syncMedia()
      updateControls()
      break
    case 'seek': {
      pause()
      let s = await promptText(tx('跳到时间'), tx('输入分:秒.毫秒，也可以直接输入秒数'), tc(current))
      if (s) {
        let x = parseT(s)
        if (!Number.isFinite(x)) throw Error(tx('时间格式示例 01:24.500'))
        go(x)
      }
      break
    }
    case 'rate':
      return menu(b, [
        directionAction(),
        null,
        ...[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((n) => ({
          text: (n < 1 ? tx('慢放') + '  ' : '') + n + '×',
          hot: (sound() || edit()).speed === n ? '✓' : '',
          fn: () => changeRate(n),
        })),
      ])
    case 'resetRate':
      return change(tx('恢复正放和原速'), () => {
        const t = edit().reverse ? 0 : sourceTime() - edit().start
        edit().reverse = false
        edit().speed = 1
        current = offset() + t
        poseKey = 'first'
      })
    case 'auto':
      return autoGrade()
    case 'wb':
      return startShape('wb')
    case 'scopeFold':
      scopeOpen = !scopeOpen
      el('scope').hidden = !scopeOpen
      b.innerHTML = icon(scopeOpen ? 'chevron-up' : 'chevron-down')
      paintScope()
      break
    case 'resetTone':
      return resetKeys(
        'inputBlack inputWhite exposure contrast midtones highlights shadows blacks whites rolloff',
        tx('重置明暗层次')
      )
    case 'resetBalance':
      return resetKeys('temperature tint vibrance saturation fade', tx('重置色彩平衡'))
    case 'resetWheels':
      return resetKeys('wheels', tx('重置三段色轮'))
    case 'resetCurve':
      return change(
        tx('重置曲线'),
        () =>
          (grade().curves[curveChannel] = [
            [0, 0],
            [1, 1],
          ])
      )
    case 'resetHsl':
      return change(tx('重置选中色相'), () => (grade().hsl[pickedTone] = [0, 0, 0]))
    case 'resetColor':
      return change(tx('重置调色'), () => {
        if (editingLook()) P.look = clone(defaults.grade)
        else if (region()) region().grade = clone(defaults.grade)
        else state().grade = clone(defaults.grade)
      })
    case 'chooseLut': {
      pause()
      const v = await busy(tx('读取 LUT'), () => rpc('lut'), false)
      if (v) {
        lutNames = v.luts
        change(tx('导入 LUT'), () => {
          grade().lut = v.id
          grade().lutMix = 100
        })
        setMode('graded')
      }
      break
    }
    case 'clearLut':
      return change(tx('移除 LUT'), () => (grade().lut = ''))
    case 'copyGrade':
      copiedGrade = clone(grade())
      return toast(tx('已复制全局调色，选中其他片段即可粘贴'))
    case 'pasteGrade': {
      if (!copiedGrade) return toast(tx('请先从其他片段复制全局调色'))
      if (copiedGrade.lut && !lutNames[copiedGrade.lut])
        return toast(tx('请从原工程读取调色，以同时带入 LUT'))
      return change(tx('粘贴全局调色'), () => {
        if (editingLook()) P.look = clone(copiedGrade)
        else state().grade = clone(copiedGrade)
      })
    }
    case 'preset': {
      const data = await busy(tx('读取工程调色'), () => rpc('preset'), false)
      if (!data) break
      if (data.regions?.length > 6) throw Error(tx('工程的选区数量异常。'))
      lutNames = data.luts
      let both = false
      if (data.regions?.length && !editingLook()) {
        let v = await dialog(
          tx('复用工程调色'),
          tx('<p>是否一起替换当前片段的选区？位置会按原片宽高比例对齐。</p>'),
          [
            { text: tx('取消') },
            { text: tx('仅全局调色'), value: 'grade' },
            { text: tx('包含选区'), primary: true, value: 'both' },
          ],
          'small'
        )
        if (!v) return
        both = v === 'both'
      }
      change(tx('从工程复用调色'), () => {
        if (editingLook()) P.look = clone(data.grade)
        else state().grade = clone(data.grade)
        if (both) state().regions = clone(data.regions)
      })
      setMode('graded')
      break
    }
    case 'gradeArea':
      tab = 'color'
      sub = 'base'
      tool = ''
      setMode('graded')
      paintPanel(false)
      break
    case 'returnArea':
      tab = 'area'
      regionView = 'outline'
      paintPanel(false)
      draw()
      break
    case 'global':
      activeRegion = -1
      tab = 'color'
      tool = ''
      drawing = null
      paintPanel(false)
      draw()
      break
    case 'points':
      return pointsDialog()
    case 'regionEnable':
      return change(tx('切换选区'), () => (region().enabled = !region().enabled))
    case 'invert':
      return change(tx('反选范围'), () => (region().invert = !region().invert))
    case 'deleteArea':
      return change(tx('删除选区'), () => {
        state().regions.splice(activeRegion, 1)
        activeRegion = state().regions.length - 1
      })
    case 'resetOffset':
      return change(tx('清空选区位移'), () => {
        region().dx = region().dy = 0
      })
    case 'cropFrame':
      pause()
      drawing = null
      tool = tool === 'crop' ? '' : 'crop'
      setMode('graded')
      paintPanel()
      paintOverlay()
      break
    case 'turnLeft':
    case 'turnRight':
      return change(tx('旋转 90°'), () => (edit().turn = (edit().turn + (k === 'turnRight' ? 1 : 3)) % 4))
    case 'flipX':
    case 'flipY':
      return change(tx('镜像翻转'), () => (edit()[k] = !edit()[k]))
    case 'resetPose':
      return change(tx('重置构图'), () => {
        let e = edit()
        e.first = clone(defaults.edit.first)
        e.last = clone(e.first)
        e.flipX = e.flipY = e.motion = false
        e.turn = 0
      })
    case 'resetTrim':
      return change(tx('恢复原长与速度'), () => {
        let t = sourceTime()
        edit().start = 0
        edit().end = clip().duration
        edit().speed = 1
        edit().reverse = false
        poseKey = 'first'
        current = offset() + t
      })
    case 'duplicate':
      return duplicate()
    case 'prevClip':
      return reorder(-1)
    case 'nextClip':
      return reorder(1)
    case 'in':
    case 'out':
      return setTrim(k === 'in')
    case 'split':
      return splitClip()
    case 'detach':
      return detach()
    case 'mutePart':
      return mutePart()
    case 'remove':
      return removeSelected()
    case 'returnVideo':
      activeSound = -1
      paintPanel(false)
      paintTracks()
      break
    case 'zoomLess':
      setZoom(zoom - 0.5)
      break
    case 'zoomMore':
      setZoom(zoom + 0.5)
      break
    case 'fitTime':
      setZoom(1)
      break
    case 'mark':
      return editMarker()
    case 'snapshot':
      return snapshot()
    case 'replay':
      return reviewHistory()
  }
}
document.addEventListener('click', (e) => {
  let b = e.target.closest('button')
  if (!b || b.disabled) return
  if (b.dataset.cmd) guarded(() => command(b.dataset.cmd, b))
  if (b.dataset.tab && P) switchTab(b.dataset.tab)
  if (b.dataset.mode && P) setMode(b.dataset.mode)
  if (b.dataset.scope) {
    scopeMode = b.dataset.scope
    $$('[data-scope]').forEach((z) => markSelected(z, z === b))
    el('scopeTitle').textContent = { hist: tx('直方图'), wave: tx('亮度波形'), vector: tx('矢量示波器') }[
      scopeMode
    ]
    scopeOpen = true
    el('scope').hidden = false
    $('[data-cmd="scopeFold"]').innerHTML = icon('chevron-up')
    paintScope()
  }
})
document.addEventListener('keydown', (e) => {
  if (e.isComposing || el('modal').open || el('busy').open || busyCount) return
  let k = e.key.toLowerCase()
  if (e.target.matches?.('input[type=text],input[type=number],textarea,select')) {
    if (k === 'escape') e.target.blur()
    return
  }
  if (libraryKey(e, k)) return
  if (e.target.matches?.('input[type=range]') && k.startsWith('arrow')) return
  if (k === 'escape') {
    closeMenu()
    if (drawing || tool) {
      drawing = null
      tool = ''
      paintOverlay()
      paintPanel()
    } else if (document.body.classList.contains('focus')) toggleFocus()
    return
  }
  if (tab === 'area' && region() && !tool && !e.ctrlKey && !e.metaKey && ['k', '[', ']'].includes(k)) {
    e.preventDefault()
    if (!e.repeat) guarded(() => maskCommand(k === 'k' ? 'addKey' : k === ']' ? 'nextKey' : 'prevKey'))
    return
  }
  if (k === 'enter' && drawing?.points && tool === 'polygon') {
    e.preventDefault()
    endShape()
    return
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 's') {
    e.preventDefault()
    guarded(() => saveProject(true))
    return
  }
  const action =
    e.ctrlKey || e.metaKey
      ? {
          o: 'project',
          n: 'create',
          i: 'importBin',
          s: 'save',
          z: e.shiftKey ? 'redo' : 'undo',
          y: 'redo',
          d: 'duplicate',
          e: 'video',
        }[k]
      : {
          b: 'binToggle',
          ' ': 'play',
          arrowleft: 'prev',
          arrowright: 'next',
          home: 'home',
          end: 'end',
          g: 'grid',
          f: 'focus',
          c: 'compare',
          i: 'in',
          o: 'out',
          s: 'split',
          delete: 'remove',
          m: 'mark',
          f1: 'help',
        }[k]
  if (!action) return
  e.preventDefault()
  if (action === 'compare' && P) setMode(monitorMode === 'split' ? 'graded' : 'split')
  else if (!e.repeat || ['prev', 'next'].includes(action)) guarded(() => command(action))
})
let dragDepth = 0
document.addEventListener('dragenter', (e) => {
  if (e.dataTransfer.types.includes('Files')) {
    e.preventDefault()
    dragDepth++
    el('dropzone').hidden = false
  }
})
document.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) el('dropzone').hidden = true
})
document.addEventListener('dragover', (e) => {
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  dragDepth = 0
  el('dropzone').hidden = true
  const files = Array.from(e.dataTransfer.files)
  if (files.length && !busyCount) guarded(() => acceptDrop(files))
})
async function start() {
  svgIcons()
  el('empty').hidden = false
  surface.hidden = true
  $$('.needs').forEach((b) => (b.disabled = true))
  paintPanel()
  updateTitle()
  try {
    initRenderer()
    const init = await busy(tx('准备本地工作台'), () => rpc('init'))
    if (!init) return
    defaults = init.defaults
    cliPath = init.cliPath
    exportFormats = init.formats || []
    recoverable = init.draft
    recent = init.recent
    if (init.language === 'en') showLanguage('en')
    if (init.opened) applyLoad(init.opened)
    else renderHome()
    if (init.initialError) fail(new Error(init.initialError))
    if (recoverable) toast(tx('找到之前自动保留的工程草稿'), tx('打开草稿'), () => loadMedia('recover'), 9000)
  } finally {
    appReady = true
  }
}
guarded(start)
