'use strict'
let copiedGrade = null,
  appReady = false,
  previewSeq = 0,
  cliPath = ''
function applyLoad(data) {
  if (!data) return
  const { assets, project } = data
  if (project) {
    clearTimeout(draftTimer)
    draftSerial++
    closeSource()
    clearPlayers()
    clearMediaCache()
    resetAssistant()
    saveProposalAs = !!data.trimmed || !!data.relinked || data.mode === 'recover'
    media.clear()
    undos = []
    redos = []
    beginState = null
    blankDoc = null
    P = project
    trimVersions(P)
    projectFile = data.projectFile || null
    dirty = !!data.dirty
    clearTimeout(toastTimer)
    el('toast').hidden = true
    activeRegion = -1
    activeSound = -1
    poseKey = 'first'
    tab = 'color'
    sub = 'base'
    tool = ''
    drawing = null
    logSub = P.markers?.length ? 'marks' : 'versions'
    zoom = 1
    el('timelineZoom').value = 1
    el('trackScroll').scrollLeft = 0
    for (const a of assets) media.set(a.meta.path, a)
    openWorkspace(data)
    if (data.trimmed)
      toast('旧工程超过保留上限，已保留原版和最近版本。保存时另存，原文件不变。', '', null, 10000)
    if (!P.clips.length) {
      blankDoc = P
      P = null
      current = 0
      setBlank(true)
      if (dirty) markDirty()
      return
    }
    setBlank(false)
    P.clips[P.active].state = P.state
    current = offset() + clamp((P.time - edit().start) / edit().speed, 0, partLen(item()))
    lutNames = data.luts || {}
    recent = data.recent || []
    cubeCache.clear()
    maskCache.clear()
    loadedKeys = []
    $$('.needs').forEach((el) => (el.disabled = false))
    el('empty').hidden = true
    surface.hidden = false
    setMode('graded')
    refresh(false)
    if (data.relinked || data.mode === 'recover') markDirty()
    if (data.relinked) toast('已重新关联素材，请另存工程')
    if (data.mode === 'recover') toast('已打开自动草稿，请另存为正式工程')
    return
  }
  assertCapacity(assets)
  for (const a of assets) media.set(a.meta.path, a)
  if (currentDoc() && assets.length) libraryAdd(assets, data.mode === 'bin')
  if (data.mode === 'bin' || !P || !assets.length) return
  let soundMode = ['sound', 'replaceSound'].includes(data.mode)
  let clips = assets.filter((x) => !soundMode && !x.meta.audioOnly),
    audio = assets.filter((x) => soundMode || x.meta.audioOnly)
  if (clips.length + P.clips.length > 200 || audio.length + P.sounds.length > 200)
    throw Error('片段过多，请先整理时间线。')
  change(data.mode === 'replaceSound' ? '替换声音' : clips.length ? '添加视频素材' : '添加独立声音', () => {
    if (clips.length) {
      const first = P.clips.length
      P.clips.push(
        ...clips.map((a) => {
          let p = freshPart(a.meta)
          p.state.edit.canvas = P.clips[0].state.edit.canvas
          return p
        })
      )
      P.active = first
      activeSound = -1
      activeRegion = -1
      current = offset()
      poseKey = 'first'
    }
    let start = current
    for (const a of audio) {
      let s = freshSound(a.meta, start)
      if (data.mode === 'replaceSound') {
        if (sound()) {
          let old = sound()
          s.at = old.at
          s.end = Math.min(s.duration, dur(old))
          s.volume = old.volume
          s.fadeIn = Math.min(old.fadeIn, s.end)
          s.fadeOut = Math.min(old.fadeOut, s.end)
          P.sounds[activeSound] = s
        } else {
          item().linked = false
          s.at = offset()
          s.end = Math.min(s.duration, partLen(item()))
          P.sounds.push(s)
          activeSound = P.sounds.length - 1
        }
      } else {
        if (start >= total() - 0.005) {
          start = 0
          s.at = 0
        }
        P.sounds.push(s)
        activeSound = P.sounds.length - 1
        start += dur(s)
      }
    }
    if (audio.length) {
      tab = 'cut'
      activeRegion = -1
    }
  })
  if (audio.length && sound().at + dur(sound()) > total() + 0.02)
    toast('声音已加入，导出长度以画面结束时间为准')
}
async function confirmReplace() {
  if (!dirty || !currentDoc()) return true
  const choice = await dialog(
    '保存当前改动吗？',
    `<div class="message">「${esc(currentDoc().title)}」有未保存的修改。</div>`,
    [
      { text: '取消' },
      { text: '放弃修改', value: 'drop' },
      { text: '保存工程', value: 'save', primary: true },
    ],
    'small'
  )
  if (choice === 'save') return !!(await saveProject())
  return choice === 'drop'
}
async function loadMedia(mode = 'new', files = null, index = 0) {
  if (busyCount) return
  pause()
  if (srcEntry) el('srcVideo').pause()
  if (files?.length && files.some((f) => /\.(jjp|json)$/i.test(f.name))) mode = 'project'
  if (!P && ['sound', 'replaceSound'].includes(mode)) return toast('请先打开一个视频，再添加声音')
  if (mode === 'bin' && !currentDoc()) {
    if (!(await createDocument())) return
  }
  if (['new', 'project', 'recent', 'recover', 'reload'].includes(mode) && !(await confirmReplace())) return
  const refs = ['bin', 'folder', 'sound', 'replaceSound', 'append'].includes(mode)
    ? [...referencedPaths()]
    : []
  const data = await busy('正在读取素材', () => rpc(files ? 'drop' : 'choose', { mode, index, refs }, files))
  applyLoad(data)
  if (data?.skipped?.length)
    toast(
      '跳过 ' + data.skipped.length + ' 项不可用素材',
      '查看',
      () =>
        dialog(
          '未能读取的素材',
          '<div class="message selectable">' + esc(data.skipped.join('\n')) + '</div>',
          [{ text: '关闭' }],
          'medium'
        ),
      7500
    )
}
async function saveProject(asNew = false) {
  if (!currentDoc()) return null
  pause()
  const seq = changedAt
  try {
    const res = await busy(
      '正在保存工程',
      () =>
        rpc('output', {
          kind: 'project',
          asNew: asNew || saveProposalAs,
          newCopy: saveProposalAs,
          project: payload(),
        }),
      false
    )
    if (!res) {
      fire('closeCancelled')
      return null
    }
    projectFile = res.path
    saveProposalAs = false
    recent = res.recent
    if (changedAt === seq) {
      dirty = false
      clearTimeout(draftTimer)
      draftSerial++
      fire('dirty', { value: false })
    }
    updateTitle()
    showSaved('工程已保存', res.path)
    return res
  } catch (e) {
    fire('closeCancelled')
    throw e
  }
}
function showSaved(msg, path) {
  toast(msg + '  ·  ' + prettyFile(path), '打开位置', () => rpc('show', { path }), 6500)
}
async function deliver(kind, options = {}, project = null) {
  if (!P || busyCount) return
  pause()
  if (kind === 'cube' && state().regions.length) {
    if (
      !(await ask(
        '只导出全局调色',
        'LUT 只能保存全局颜色变化。局部选区、构图和声音会留在工程里。',
        '继续导出'
      ))
    )
      return
  }
  let result = await busy(
    {
      video: '正在导出视频',
      audio: '正在导出独立混音',
      report: '生成完整对比图',
      still: '从原片提取静帧',
      cube: '正在生成 65 阶 LUT',
    }[kind],
    () => rpc('output', { kind, options, project: project || payload() })
  )
  if (result) showSaved('已导出', result.path)
}
async function exportVideo() {
  if (!P) return
  pause()
  const [w, h] = outputSize()
  const opts = await dialog(
    '导出视频',
    `<div class="exportMeta"><b>${esc(P.title)}　${esc(P.version)}</b><span>${P.clips.length} 个片段 · ${P.sounds.length} 段独立声音 · ${tc(total())}</span></div>
 <label class="field">编码<select id="codec"><option value="h264">MP4 · H.264 交付版</option><option value="nvenc">MP4 · H.264 NVIDIA 加速</option><option value="prores">MOV · ProRes 422 HQ 10 位</option><option value="prores4444">MOV · ProRes 4444  4:4:4</option></select></label>
 <div class="two"><label class="field">输出尺寸<select id="edge"><option value="0">工程尺寸</option>${[
   3840, 1920, 1280,
 ]
   .filter((x) => x < Math.max(w, h))
   .map((x) => `<option value="${x}">长边 ${x} px</option>`)
   .join('')}</select></label>
 <label class="field">帧率<select id="fps"><option value="source">跟随首段 · ${num(Math.min(P.clips[0].fps, 120), 3)}</option>${[24, 25, 30, 50, 60].map((x) => `<option value="${x}">${x} fps</option>`).join('')}</select></label></div>
 <div class="detailBox" id="renderInfo"></div>
 <p class="muted">使用原始素材渲染。选区轮廓、划像分界和构图辅助线不会写进成片。</p>`,
    [
      { text: '取消' },
      {
        text: '选择位置并导出',
        primary: true,
        get: () => ({ codec: el('codec').value, edge: +el('edge').value, fps: el('fps').value }),
      },
    ],
    'medium',
    () => {
      el('fps').value = P.fps || 'source'
      function info() {
        const isPro = el('codec').value.startsWith('prores'),
          k = Math.min(1, (+el('edge').value || 8192) / Math.max(w, h))
        el('renderInfo').textContent =
          `${Math.round((w * k) / 2) * 2} × ${Math.round((h * k) / 2) * 2}   ·   SDR  Rec.709   ·   ${isPro ? '10 bit / PCM' : '8 bit / AAC'}`
      }
      el('codec').onchange = el('edge').onchange = info
      info()
    }
  )
  if (opts) await deliver('video', opts)
}
function projectFields(note = true) {
  return (
    `<div class="titleFields"><label class="field">工程名<input type="text" id="newTitle" maxlength="96" value="${esc(P.title)}"></label><label class="field">版本<input type="text" id="newVersion" maxlength="32" value="${esc(P.version)}"></label></div>` +
    (note
      ? `<label class="field">修改说明<textarea id="newNote" rows="5" placeholder="留空可按本次调色和剪辑自动列出改动" maxlength="480">${esc(P.note)}</textarea></label>`
      : '')
  )
}
function inputFields() {
  return {
    title: el('newTitle').value.trim() || P.title,
    version: el('newVersion').value.trim() || P.version,
    note: el('newNote').value.trim(),
  }
}
function updateFields(fields) {
  if (fields.title === P.title && fields.note === P.note && fields.version === P.version) return
  change('更新修改说明', () => Object.assign(P, fields), false)
}
async function rename() {
  if (!P) return
  pause()
  const v = await dialog(
    '工程信息',
    projectFields(),
    [{ text: '取消' }, { text: '保存信息', primary: true, get: inputFields }],
    'medium'
  )
  if (v) updateFields(v)
}
async function sheetDialog() {
  if (!P) return
  pause()
  const start = payload(),
    id = ++previewSeq
  let running = false,
    again = false,
    timer = 0
  async function preview() {
    if (!el('mockSheet') || id !== previewSeq) return
    if (running) {
      again = true
      return
    }
    running = true
    el('sheetStatus').textContent = '正在从原片取帧…'
    try {
      let data = await rpc('sheetPreview', {
        project: { ...start, ...inputFields() },
        options: { detail: el('detail').checked },
      })
      if (id !== previewSeq || !el('mockSheet')) return
      el('mockSheet').src = 'data:image/png;base64,' + data
      el('mockSheet').hidden = false
      el('sheetStatus').textContent = ''
      el('sheetStatus').hidden = true
    } catch (e) {
      if (id === previewSeq && el('sheetStatus')) {
        el('sheetStatus').hidden = false
        el('sheetStatus').textContent = e.message
      }
    } finally {
      running = false
      if (again) {
        again = false
        setTimeout(preview, 80)
      }
    }
  }
  const result = await dialog(
    '同帧对比图',
    `<div class="reviewGrid"><div class="sheetPaper"><img hidden id="mockSheet" alt="对比图预览"><span id="sheetStatus">正在取帧…</span></div><div class="reviewForm">
  <div class="detailBox">片段 ${P.active + 1}　·　原片 ${tc(P.time)}</div>
  ${projectFields()}<label class="toggle"><input type="checkbox" id="detail"> 附上主要调色参数</label>
  <p class="hint">两张完整画面取自同一帧。只显示此处的说明，不含内部意见、本地路径或选区辅助线。</p>
  <p class="hint">导出为 JPG 或 PNG，可直接发给甲方。</p></div></div>`,
    [
      { text: '取消' },
      { text: '保存说明', value: 'save', get: () => ({ fields: inputFields() }) },
      {
        text: '导出对比图',
        primary: true,
        get: () => ({ fields: inputFields(), detail: el('detail').checked, export: true }),
      },
    ],
    'review',
    () => {
      const delayed = () => {
        clearTimeout(timer)
        timer = setTimeout(preview, 420)
      }
      $$('.reviewForm input,.reviewForm textarea').forEach((b) => b.addEventListener('input', delayed))
      preview()
    }
  )
  ++previewSeq
  clearTimeout(timer)
  if (!result) return
  for (let i = 0; running && i < 300; i++) await new Promise((r) => setTimeout(r, 40))
  updateFields(result.fields)
  if (result.export) await deliver('report', { detail: result.detail })
}
async function proof() {
  if (!P) return
  pause()
  const data = await busy('正在按原始画质渲染', () => rpc('proof', { project: payload() }))
  if (!data) return
  await dialog(
    '原片渲染检查',
    `<div class="proof"><img src="data:image/png;base64,${data}" alt="当前帧的成片效果" id="proofImage"></div>`,
    [{ text: '返回编辑' }, { text: '导出静帧', primary: true, value: true }],
    'large',
    () => {
      el('proofImage').onclick = () => el('proofImage').classList.toggle('actual')
    }
  ).then((v) => (v ? deliver('still') : null))
}
async function storageDialog() {
  pause()
  const info = await rpc('folders', { action: 'get' })
  let paths = clone(info.folders)
  const titles = { projects: '工程', output: '成片和对比图', cache: '预览与运行缓存', drafts: '自动草稿' }
  const rows = Object.keys(titles)
    .map(
      (k) =>
        `<div class="folderRow"><div class="line"><b>${titles[k]}</b><span class="muted" data-free="${k}">${esc(info.free[k])}</span></div><div class="pathEdit"><input aria-label="${titles[k]}目录" data-folder="${k}" type="text" value="${esc(paths[k])}"><button data-pick="${k}" class="subtle">选择</button><button class="ib flat" data-reveal="${k}" title="打开已保存的位置">${icon('folder-open')}</button></div></div>`
    )
    .join('')
  const result = await dialog(
    '存储设置',
    `<div class="line"><p class="muted">可以一次设置四个目录，也可以分别选择。</p><button class="subtle" id="allFolders">${icon('folders')} 选择总目录</button></div>
 <div class="folderList">${rows}</div><label class="field">代理缓存上限（GiB，0 表示不自动清理）<input type="number" min="0" max="512" step="1" id="cacheGiB" value="${Number(paths.cacheGiB ?? 8)}"></label><p class="hint">工程记录引用原文件，不复制整段素材。改位置后，已有工程和成片留在原处。缓存目录在下次启动时生效。</p>${info.restart ? '<div class="notice">已更改缓存位置，重启后生效。</div>' : ''}`,
    [
      { text: '取消' },
      {
        text: '保存位置',
        primary: true,
        get: async () => {
          paths.cacheGiB = clamp(Math.round(+el('cacheGiB').value), 0, 512)
          for (let k of Object.keys(titles)) paths[k] = $(`[data-folder="${k}"]`).value.trim()
          return await rpc('folders', { action: 'save', folders: paths })
        },
      },
    ],
    'folderDialog',
    () => {
      function show(key, path) {
        paths[key] = path
        $(`[data-folder="${key}"]`).value = path
        $(`[data-free="${key}"]`).textContent = '保存时检查目录'
      }
      el('allFolders').onclick = () =>
        guarded(async () => {
          let data = await rpc('folders', { action: 'pick', field: 'all', path: paths.projects })
          if (data) for (let k of Object.keys(titles)) show(k, data[k])
        })
      $$('[data-pick]').forEach(
        (b) =>
          (b.onclick = () =>
            guarded(async () => {
              let k = b.dataset.pick,
                value = await rpc('folders', { action: 'pick', field: k, path: paths[k] })
              if (value) show(k, value)
            }))
      )
      $$('[data-reveal]').forEach(
        (b) => (b.onclick = () => guarded(() => rpc('folders', { action: 'show', field: b.dataset.reveal })))
      )
    }
  )
  if (result) toast(result.restart ? '已保存位置，缓存目录将在重启后切换' : '已保存存储位置')
}
async function snapshot() {
  if (!P) return
  pause()
  let name = await promptText('留存一个版本', '给这一版起名', P.version || '初稿', false, 72)
  if (!name) return
  change(
    '留存版本',
    () => {
      archiveVersion(versionRecord(name))
      logSub = 'versions'
    },
    false
  )
  toast('已留存「' + name + '」，当前修改进入 ' + P.version)
}
function restoreStep(a) {
  if (!a) return
  if (a.empty) return restoreEmptyVersion(a)
  change(
    '恢复 · ' + a.name,
    () => {
      archiveVersion(versionRecord(P.version))
      if (a.originalBin?.length) {
        beginState.bin = clone(P.bin)
        restoreOriginalBin(a)
      }
      if (a.clips?.length) {
        P.clips = clone(a.clips)
        P.sounds = clone(a.sounds || [])
        P.active = clamp(a.active || 0, 0, P.clips.length - 1)
        if (a.markers) P.markers = clone(a.markers)
      }
      P.look = clone(a.look ?? null)
      P.manualLook = clone(a.manualLook ?? [])
      lookMode = false
      item().state = clone(a.state)
      activeSound = -1
      activeRegion = -1
      poseKey = 'first'
      P.note = a.note || ''
      current = offset() + clamp((a.time - edit().start) / edit().speed, 0, partLen(item()))
    },
    false
  )
  setMode('graded')
  toast('已恢复「' + a.name + '」，可撤销')
}
async function editMarker(i = -1) {
  if (!P) return
  pause()
  let m = P.markers[i],
    t = m ? markerTime(m) : current
  let value = await promptText(
    m ? '修改时间点意见' : '添加时间点意见',
    t < 0 ? '已被裁切' : tc(t),
    m?.text || '',
    true,
    240
  )
  if (!value) return
  if (!m && P.markers.length >= 500) return toast('该工程已有 500 条意见，请先整理')
  change(
    '记录修改意见',
    () => {
      if (m) m.text = value
      else P.markers.push({ clipId: item().id, time: sourceTime(), text: value, done: false })
      logSub = 'marks'
    },
    false
  )
  switchTab('log')
}
function inspectStep(a) {
  const b = a.clips?.[a.active || 0]
  const currentPart = b || item()
  return {
    format: P.format,
    title: P.title,
    source: currentPart.source,
    sourceName: currentPart.sourceName,
    sourceBytes: currentPart.sourceBytes,
    time: a.time,
    state: a.state,
    look: a.look ?? null,
    version: a.version || P.version,
    note: a.note || '',
    clips: a.clips?.length ? a.clips : [currentPart],
    active: a.clips?.length ? a.active : 0,
    sounds: [],
    markers: [],
    versions: [],
    history: [],
    luts: {},
  }
}
function diffWords(a) {
  const q = a.state.grade,
    e = a.state.edit,
    rows = []
  const labels = {
    inputBlack: '输入黑场',
    inputWhite: '输入白场',
    exposure: '曝光',
    contrast: '对比度',
    midtones: '中间调',
    highlights: '高光',
    shadows: '阴影',
    whites: '白色',
    blacks: '黑色',
    temperature: '色温',
    tint: '色调',
    saturation: '饱和度',
    vibrance: '自然饱和',
    rolloff: '高光柔化',
    fade: '褪色',
    intensity: '调色强度',
  }
  for (let [key, label] of Object.entries(labels))
    if (q[key] !== defaults.grade[key]) rows.push([label, num(q[key], 2)])
  if (q.lut) rows.push(['LUT', lutNames[q.lut]?.name || '已启用'])
  if (q.hsl.some((l) => l.some(Boolean))) rows.push(['HSL 分色', '已调整'])
  if (q.wheels.some((l) => l.some(Boolean))) rows.push(['色轮', '已调整'])
  if (q.curves.some((l) => l.some((v) => v[0] !== v[1]))) rows.push(['曲线', '已调整'])
  if (e.start > 0 || e.end < (a.clips?.[a.active]?.duration || 0) - 0.001)
    rows.push(['素材范围', tc(e.start) + ' – ' + tc(e.end)])
  if (e.speed !== 1) rows.push(['速度', num(e.speed, 2) + '×'])
  if (e.volume !== 100 || a.clips?.[a.active]?.linked === false)
    rows.push(['原声', a.clips?.[a.active]?.linked === false ? '已停用' : num(e.volume) + '%'])
  if (a.sounds?.length) rows.push(['独立声音', a.sounds.length + ' 段'])
  if (e.turn || e.first.angle) rows.push(['旋转', num(e.turn * 90 + e.first.angle) + '°'])
  if (e.first.zoom !== 100) rows.push(['缩放', num(e.first.zoom, 1) + '%'])
  for (const r of a.state.regions || []) {
    rows.push([r.name, r.enabled ? '羽化 ' + num(r.feather) + '%' : '已关闭'])
    if (!r.enabled) continue
    for (let [key, label] of Object.entries(labels))
      if (r.grade[key] !== defaults.grade[key]) rows.push(['局部' + label, num(r.grade[key], 2)])
  }
  return rows.length
    ? rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')
    : '<p class="hint">保留原始色彩</p>'
}
async function reviewHistory(index = 0, run = true, group = 'history') {
  if (!P) return
  pause()
  const list = group === 'versions' ? P.versions : P.history
  if (!list.length) return toast('完成一次修改后，就能回看过程')
  const cache = new Map()
  let timer = 0,
    open = true,
    seq = 0,
    active = clamp(index, 0, list.length - 1),
    data = null,
    showBefore = false
  function frames() {
    if (!open || !el('stepImg')) return
    if (data) {
      el('stepImg').src = 'data:image/png;base64,' + (showBefore ? data.raw : data.graded)
      el('stepImg').hidden = false
      el('stepMessage').hidden = true
    }
    el('stepBefore').textContent = showBefore ? '看调整后' : '看原片'
    markSelected('#stepBefore', showBefore)
  }
  function advanceStep() {
    clearTimeout(timer)
    if (!open) return
    el('stepAuto').innerHTML = icon(run ? 'player-pause' : 'player-play') + (run ? ' 暂停' : ' 回放')
    if (run)
      timer = setTimeout(() => {
        if (active >= list.length - 1) {
          run = false
          advanceStep()
        } else show(active + 1)
      }, 2300)
  }
  async function show(i) {
    clearTimeout(timer)
    active = clamp(i, 0, list.length - 1)
    const token = ++seq
    let a = list[active]
    data = null
    showBefore = false
    el('stepCount').textContent = String(active + 1).padStart(2, '0') + ' / ' + list.length
    el('stepRange').value = active
    el('stepTitle').textContent = a.name
    el('stepMeta').textContent =
      `片段 ${(a.active || 0) + 1}  ·  ${tc(a.clips?.length ? a.clips.slice(0, a.active).reduce((v, b) => v + partLen(b), 0) + (a.time - a.state.edit.start) / a.state.edit.speed : a.time)}  ·  ${a.version || P.version}`
    el('stepNote').textContent = a.note || ''
    el('stepValues').innerHTML =
      diffWords(a) + (a.details || []).map((v) => '<p class="hint">' + esc(v) + '</p>').join('')
    el('stepValues').parentNode.scrollTop = 0
    el('stepPrev').disabled = active === 0
    el('stepNext').disabled = active === list.length - 1
    el('stepImg').hidden = true
    el('stepMessage').hidden = false
    if (a.empty) {
      el('stepMessage').textContent = '开剪前 · 空时间线，素材箱保留'
      el('stepMeta').textContent = a.version
      el('stepValues').replaceChildren()
      advanceStep()
      return
    }
    el('stepMessage').textContent = '正在读取当时的画面…'
    try {
      let value = cache.get(active)
      if (!value) {
        value = await rpc('stepPreview', { project: inspectStep(a) })
        if (token !== seq || !open) return
        if (cache.size > 7) cache.delete(cache.keys().next().value)
        cache.set(active, value)
      }
      data = value
      frames()
      advanceStep()
    } catch (e) {
      if (open && token === seq) {
        run = false
        el('stepMessage').textContent = e.message
        advanceStep()
      }
    }
  }
  const result = await dialog(
    group === 'versions' ? '版本预览' : '调整过程回放',
    `<div class="replayGrid"><div class="reel">
 <div class="reelMedia"><span id="stepMessage"></span><img id="stepImg" alt="当前记录的画面" hidden></div>
 <div class="reelControls"><button class="flat ib" id="stepPrev" title="上一步">${icon('player-track-prev')}</button><button id="stepAuto" class="subtle">回放</button><button class="flat ib" id="stepNext" title="下一步">${icon('player-track-next')}</button><input type="range" min="0" max="${list.length - 1}" step="1" value="${active}" id="stepRange" aria-label="调整步骤"><b class="numeric" id="stepCount"></b></div>
 </div><div class="reelInfo"><h3 id="stepTitle"></h3><p id="stepMeta" class="hint"></p><p id="stepNote"></p><div class="infoRows" id="stepValues"></div></div></div>
 <div class="line"><span class="hint">回看不会修改当前工程，点击「恢复这一步」才会应用。</span><button class="flat" id="stepBefore">看原片</button></div>`,
    [{ text: '返回编辑' }, { text: '恢复这一步', primary: true, value: 'restore' }],
    'review',
    () => {
      el('stepAuto').onclick = () => {
        run = !run
        if (run && active === list.length - 1) show(0)
        else advanceStep()
      }
      el('stepNext').onclick = () => {
        run = false
        show(active + 1)
      }
      el('stepPrev').onclick = () => {
        run = false
        show(active - 1)
      }
      el('stepRange').onchange = (e) => {
        run = false
        show(+e.target.value)
      }
      el('stepBefore').onclick = () => {
        run = false
        showBefore = !showBefore
        frames()
        advanceStep()
      }
      show(active)
    }
  )
  open = false
  seq++
  clearTimeout(timer)
  cache.clear()
  if (result) restoreStep(list[active])
}
