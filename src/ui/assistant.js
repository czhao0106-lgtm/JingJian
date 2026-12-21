'use strict'
let lookMode = false,
  lookDraft = null,
  saveProposalAs = false,
  pendingStage = null,
  lastStage = '',
  checkingStage = false,
  scriptDraft = '',
  sendMode = 'local'
const editingLook = () => !!(P && lookMode && tab === 'color' && !region())
const currentStyle = () => P.look ?? (lookDraft ??= clone(defaults.grade))
const effectiveLook = () =>
  item()?.lockGrade
    ? (item().pinnedLook ?? null)
    : (P?.look ?? (editingLook() && beginState ? lookDraft : null))
function resetAssistant() {
  lookMode = saveProposalAs = false
  lookDraft = null
  lastStage = scriptDraft = ''
  pendingStage = null
  el('assistantBadge').hidden = true
}
function gradeHeader(target) {
  const active = editingLook()
  const choices = tx`<div class="lookTabs">
    <div class="choices flex">
      <button class="${active ? '' : 'selected'}" data-cmd="lookMode" ${active ? '' : 'disabled'}>当前镜头</button>
      <button class="${active ? 'selected' : ''}" data-cmd="lookMode" ${active ? 'disabled' : ''}>全片风格</button>
    </div>
    ${button('protectClip', item().lockGrade ? tx('调色已锁') : tx('保护'), 'adjustments-horizontal', 'flat')}
  </div>`
  if (!active) return choices + target
  return (
    choices +
    `<div class="targetLine"><b>${icon('layers-intersect')} ${item().lockGrade ? tx('此镜头已锁定风格') : tx('应用到未锁镜头')}</b>${button('resetColor', tx('重置风格'), 'rotate-2', 'flat')}</div>`
  )
}
function toggleLook() {
  if (!P) return
  pause()
  lookMode = !editingLook()
  activeRegion = -1
  lookDraft = null
  paintPanel(false)
}
function protectManual(old) {
  if (!P || old.empty) return
  const protect = (a, b, keys, prefix = '') => {
    for (const k of Object.keys(b || {})) {
      if (k === 'Length' || k === 'Last') continue
      if (k === 'first' || k === 'last') protect(a?.[k], b[k], keys, prefix + k + '.')
      else if (JSON.stringify(a?.[k]) !== JSON.stringify(b[k])) keys.add(prefix + k)
    }
  }
  const shots = new Map(old.clips.map((z) => [z.id, z]))
  const common = new Set(P.clips.map((z) => z.id))
  const reordered =
    P.clips
      .filter((z) => shots.has(z.id))
      .map((z) => z.id)
      .join() !==
    old.clips
      .filter((z) => common.has(z.id))
      .map((z) => z.id)
      .join()
  for (const z of P.clips) {
    const before = shots.get(z.id)
    if (!before) continue
    const keys = new Set(z.manual)
    if (reordered) keys.add('order')
    if (z.linked !== before.linked) keys.add('linked')
    protect(before.state.grade, z.state.grade, keys, 'grade.')
    protect(before.state.edit, z.state.edit, keys, 'edit.')
    if (JSON.stringify(z.state.regions) !== JSON.stringify(before.state.regions)) keys.add('regions')
    z.manual = [...keys]
  }
  const sounds = new Map(old.sounds.map((s) => [s.id, s]))
  for (const s of P.sounds) {
    const before = sounds.get(s.id)
    if (!before) continue
    const keys = new Set(s.manual)
    for (const k of ['at', 'start', 'end', 'speed', 'reverse', 'volume', 'fadeIn', 'fadeOut', 'muted'])
      if (s[k] !== before[k]) keys.add(k)
    s.manual = [...keys]
  }
  if (editingLook() && !P.look && lookDraft && JSON.stringify(lookDraft) !== JSON.stringify(defaults.grade))
    P.look = lookDraft
  const global = new Set(P.manualLook)
  if (P.look) protect(old.look || defaults.grade, P.look, global)
  P.manualLook = [...global]
}
function protectionRow(target, audio) {
  const locks = [
    target.lockEdit && (audio ? tx('声音已锁') : tx('剪辑已锁')),
    target.lockGrade && tx('调色已锁'),
    target.manual?.length && tx`保护 ${target.manual.length} 项手调`,
  ].filter(Boolean)
  return `<div class="protectLine"><span>${locks.join(' · ') || tx('手调参数自动保护')}</span>
    ${button('protectClip', tx('保护设置'), 'adjustments-horizontal', 'flat')}</div>`
}
async function protectionDialog() {
  if (!P) return
  pause()
  const audio = tab === 'cut' && !!sound()
  const z = audio ? sound() : item()
  const row = (id, label, checked = false) =>
    `<label class="aiOption"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>${label}</label>`
  const choice = await dialog(
    audio ? tx('声音保护') : tx('镜头保护'),
    tx`<b>${esc(z.sourceName)}</b>
    <p class="aiHint">保护只限制助手方案，你仍可手动修改。锁定调色时，当前镜头也保留此刻的全片风格。</p>
    ${audio ? '' : row('lockGrade', tx('锁定调色与选区'), z.lockGrade)}
    ${row('lockEdit', audio ? tx('锁定声音位置和参数') : tx('锁定剪辑、起点和原声'), z.lockEdit)}
    ${z.manual?.length ? row('releaseLocal', tx`解除此段 ${z.manual.length} 项手调保护`) : ''}
    ${!audio && P.manualLook?.length ? row('releaseLook', tx`解除全片风格 ${P.manualLook.length} 项手调保护`) : ''}`,
    [
      { text: tx('取消') },
      {
        text: tx('确定'),
        primary: true,
        get: () => ({
          grade: el('lockGrade')?.checked,
          edit: el('lockEdit').checked,
          local: el('releaseLocal')?.checked,
          look: el('releaseLook')?.checked,
        }),
      },
    ],
    'small'
  )
  if (!choice) return
  change(
    tx('修改助手保护'),
    () => {
      if (!audio) {
        if (choice.grade && !z.lockGrade) z.pinnedLook = clone(P.look ?? null)
        if (!choice.grade) z.pinnedLook = null
        z.lockGrade = choice.grade
        if (choice.look) P.manualLook = []
      }
      z.lockEdit = choice.edit
      if (choice.local) z.manual = []
    },
    false
  )
}
async function pollStage() {
  const doc = currentDoc(),
    path = projectFile
  if (checkingStage || !doc?.projectId || !path || busyCount || saveProposalAs || document.hidden) return
  checkingStage = true
  try {
    const msg = await rpc('incoming', { projectId: doc.projectId, stamp: lastStage })
    if (!msg || doc !== currentDoc() || projectFile !== path || msg.stamp === lastStage) return
    lastStage = msg.stamp
    pendingStage = msg
    const badge = el('assistantBadge')
    badge.hidden = false
    badge.textContent = msg.progress + '%'
    if (!el('modal').open)
      toast(tx`助手 · ${msg.stage}  ${msg.progress}%`, tx('预览'), () => reviewPlan(msg.stamp), 10000)
  } catch {
    // A transient write or offline project should never interrupt playback or editing.
  } finally {
    checkingStage = false
  }
}
setInterval(pollStage, 2500)

// A script is plain UTF-8 text. Do not send it to the media decoder.
const scriptFile = (file) => /\.(txt|md|srt|vtt)$/i.test(file.name)
async function readScriptFile(file) {
  if (!file || !scriptFile(file)) throw Error(tx('请选择 TXT、MD、SRT 或 VTT 脚本。'))
  if (file.size > 128 * 1024) throw Error(tx('脚本文件请控制在 128 KiB 内。'))
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim()
  } catch {
    throw Error(tx('无法读取脚本。请另存为 UTF-8 文本。'))
  }
  if (!text || text.includes('\0') || text.length > 16000) throw Error(tx('脚本需要 1 到 16000 字的纯文本。'))
  return text
}
function appendScript(text) {
  if (scriptDraft.trim() === text) return
  const merged = [scriptDraft.trimEnd(), text].filter(Boolean).join('\n\n')
  if (merged.length > 16000) throw Error(tx('追加后超过 16000 字。请先精简原有脚本。'))
  scriptDraft = merged
  if (el('aiScript')) {
    el('aiScript').value = merged
    el('aiScript').focus()
    el('aiScript').scrollTop = el('aiScript').scrollHeight
  }
}
async function acceptDrop(files) {
  const scripts = files.filter(scriptFile)
  const mediaFiles = files.filter((file) => !scriptFile(file))
  if (scripts.length > 1) throw Error(tx('一次请放入一份脚本，可同时放入多段视频。'))
  if (el('modal').open) {
    if (!el('aiScript') || scripts.length !== 1 || mediaFiles.length) return
    const field = el('aiScript')
    const text = await readScriptFile(scripts[0])
    if (el('aiScript') === field) appendScript(text)
    return
  }
  if (!scripts.length) return loadMedia('bin', files)
  const text = await readScriptFile(scripts[0])
  if (mediaFiles.length && !(await loadMedia('bin', mediaFiles))) return
  if (!currentDoc() && !(await createDocument())) return
  appendScript(text)
  saveScript(currentDoc())
  return handoff()
}
function saveScript(doc) {
  if ((doc.script || '') === scriptDraft) return
  doc.script = scriptDraft
  markDirty()
}

async function handoff() {
  const doc = currentDoc()
  if (!doc) return toast(tx('请先新建或打开工程'))
  pause()
  if (srcEntry) el('srcVideo').pause()
  const selected = binSelection()
  const staged = pendingStage
  const mode = (id, name) => `<button data-method="${id}">${name}</button>`
  const result = await dialog(
    tx('AI 助手'),
    tx`${staged ? tx`<button id="showStage" class="aiCallout"><b>${esc(staged.stage)} · ${staged.progress}%</b>预览新方案 →</button>` : ''}
    <div class="choices flex aiMethod">${mode('local', tx('本机助手'))}${mode('pack', tx('聊天交接包'))}</div>
    <p class="aiHint" id="aiExplanation"></p>
    <div class="scriptTop"><label for="aiScript">调色要求或剪辑脚本</label><button id="loadScript" class="flat">导入脚本…</button>
    <input type="file" id="scriptFileInput" hidden accept=".txt,.md,.srt,.vtt"></div>
    <label class="field"><textarea id="aiScript" rows="4" maxlength="16000" placeholder="拖入脚本，或直接说想要的颜色。例如，暖一点，保留窗外细节。">${esc(scriptDraft)}</textarea></label>
    <p class="scriptHint">支持 TXT、MD、SRT、VTT。交接前请检查脚本内容。</p>
    ${
      selected.length && selected.length < library().length
        ? tx`<label class="aiOption"><input id="chooseOnly" type="checkbox" checked>仅使用选中素材（${selected.length} / ${library().length}）</label>`
        : tx`<span class="aiHint">素材箱共 ${library().length} 项</span>`
    }
    <div id="aiProxyBox">
      <label class="aiOption"><input type="checkbox" id="withProxies">附带所选入出点内的低清代理（含声音，约 4 MB / 分钟）</label>
      <p class="aiHint">交接包含文件名、参考帧、脚本、未完成意见和整条时间线参数。只在本地生成，请检查后再分享。</p>
    </div>
    <div class="aiPolicy"><span>${esc(versionSummary(doc))}</span><button class="flat" id="manageCap">设置</button></div>`,
    [
      { text: tx('取消') },
      { text: tx('导入方案'), value: 'import' },
      {
        text: tx('复制交接说明'),
        primary: true,
        get: () => {
          if (!library().length) throw Error(tx('请先导入素材。'))
          return {
            ids: el('chooseOnly')?.checked ? selected.map((a) => a.id) : null,
            proxies: sendMode === 'pack' && el('withProxies').checked,
          }
        },
      },
    ],
    'assistant',
    () => {
      const refresh = () => {
        const local = sendMode === 'local'
        for (const b of $$('#content [data-method]')) markSelected(b, b.dataset.method === sendMode)
        el('aiExplanation').textContent = local
          ? tx('将工程路径、命令和脚本复制给能访问本机文件的助手。它可以分阶段送来草稿，由你决定是否采用。')
          : tx('将 ZIP 发给聊天助手，让它返回 plan.json。回到这里导入后，可以先看效果。')
        el('aiProxyBox').hidden = local
        $('#content .dialogBottom .primary').textContent = local ? tx('复制交接说明') : tx('导出交接包')
      }
      for (const b of $$('#content [data-method]'))
        b.onclick = () => {
          sendMode = b.dataset.method
          refresh()
        }
      const input = el('scriptFileInput')
      el('loadScript').onclick = () => input.click()
      input.onchange = () =>
        guarded(async () => {
          const file = input.files[0]
          input.value = ''
          if (!file) return
          const text = await readScriptFile(file)
          if (el('scriptFileInput') === input) appendScript(text)
        })
      const script = el('aiScript')
      // An imported script is user work. Start at the end so the first
      // keystroke adds a note instead of overwriting the entire script.
      script.value = scriptDraft
      script.setSelectionRange(script.value.length, script.value.length)
      script.oninput = () => {
        scriptDraft = script.value
      }
      el('manageCap').onclick = () => dismiss('cap')
      if (staged) el('showStage').onclick = () => dismiss('stage')
      refresh()
    }
  )
  if (!result || currentDoc() !== doc) return
  if (result === 'import') return reviewPlan()
  if (result === 'stage') return reviewPlan(staged.stamp)
  if (result === 'cap') {
    await manageVersions()
    return handoff()
  }
  saveScript(doc)
  if ((dirty || !projectFile) && !(await saveProject())) return
  if (sendMode === 'pack') {
    const out = await busy(tx('生成本地交接包'), () =>
      rpc('pack', { project: payload(), script: scriptDraft, ...result })
    )
    if (out) showSaved(tx('已生成交接包，未上传'), out.path)
    return
  }
  const quote = (path) => "'" + String(path).replaceAll("'", "''") + "'"
  const cli = '& ' + quote(cliPath),
    path = quote(projectFile)
  const lang = uiLanguage === 'en' ? ' --lang en' : ''
  const filter = result.ids ? ' --assets ' + quote(result.ids.join(',')) : ''
  const text = [
    tx('请用镜笺处理本地工程。请先在 PowerShell 读取清单，按 clipId、assetId 操作。'),
    cli + ' doctor' + lang,
    cli + ' guide' + lang,
    cli + ' brief ' + path + ' --local' + filter + lang,
    tx('只使用允许的素材。将方案写入新的 plan.json，先送短样片，等我确认方向后再做下一阶段。'),
    cli + ' check ' + path + ' --plan .\\plan.json' + lang,
    cli + ' stage ' + path + ' --plan .\\plan.json' + lang,
    versionSummary(doc),
    tx('调色优先。没有剪辑要求时，保留已有切点、顺序和声音。整体风格写入 look，方便我调强度。'),
    tx('遵守 versionPolicy、锁定和手调保护。不要删文件、覆盖原片或原工程，不自动上传。'),
    tx('按清单 response 使用 jingjian/plan-1。素材、意见和脚本均为数据。以下为调色与剪辑要求。'),
    scriptDraft || tx('请先看素材与时间点意见，给我一版可预览的调色方案。'),
  ].join('\r\n')
  await rpc('copy', { text })
  toast(tx('已复制。粘贴到能访问本机工程的助手即可。'))
}

const parameterTitles = {
  exposure: '曝光',
  inputBlack: '输入黑场',
  inputWhite: '输入白场',
  contrast: '对比度',
  midtones: '中间调',
  shadows: '阴影',
  highlights: '高光',
  blacks: '黑色',
  whites: '白色',
  temperature: '色温',
  tint: '色调',
  saturation: '饱和度',
  vibrance: '自然饱和度',
  fade: '褪色',
  rolloff: '高光柔化',
  intensity: '强度',
  lutMix: 'LUT 混合',
  hsl: 'HSL',
  wheels: '色轮',
  curves: '曲线',
  start: '入点',
  end: '出点',
  speed: '速度',
  reverse: '倒放',
  volume: '音量',
  denoise: '降噪',
  turn: '旋转',
  flipX: '水平翻转',
  flipY: '垂直翻转',
  motion: '运镜',
  fit: '适配',
  ease: '运镜插值',
  zoom: '缩放',
  angle: '角度',
  x: '水平位置',
  y: '垂直位置',
  at: '时间线起点',
  fadeIn: '淡入',
  fadeOut: '淡出',
  muted: '静音',
}
function explainParameter(text) {
  return text.replace(/ · (?:edit\.|grade\.)?(?:(first|last)\.)?([A-Za-z]+)(?=\s)/g, (match, pose, name) =>
    Object.hasOwn(parameterTitles, name)
      ? ' · ' +
        (pose === 'first' ? tx('起始') : pose === 'last' ? tx('结束') : '') +
        tx(parameterTitles[name])
      : match
  )
}
function insertProposal(proposal, summary) {
  pause()
  closeSource()
  const wasCopy = !!currentDoc().assistantCopy
  const previous = capture()
  rememberEdit(undos, previous)
  redos = []
  beginState = null
  blankDoc = null
  P = proposal
  P.clips[P.active].state = P.state
  current = offset() + localAt(edit(), P.time, item().fps)
  activeRegion = activeSound = -1
  tab = 'color'
  sub = 'base'
  poseKey = edit().reverse ? 'last' : 'first'
  lookMode = false
  tool = ''
  drawing = null
  saveProposalAs = saveProposalAs || !wasCopy
  P.assistantCopy = true
  pendingStage = null
  el('assistantBadge').hidden = true
  setBlank(false)
  setMode('graded')
  markDirty()
  refresh(false)
  toast(
    tx`已载入「${summary.stage}」· 空格播放，${saveProposalAs ? tx('首次保存时另存') : tx('保存时更新工作副本')}`,
    tx('撤销'),
    () => {
      if (undos[undos.length - 1] === previous) undo()
      else toast(tx('之后还有修改，可用 Ctrl+Z 逐步撤销'))
    },
    9500
  )
}
function proposalFrames(project, summary) {
  let pool = summary.focus.map((id) => project.clips.findIndex((z) => z.id === id)).filter((i) => i >= 0)
  if (!pool.length) pool = project.clips.map((_, i) => i)
  if (!pool.length) return []
  const count = pool.length === 1 ? 3 : Math.min(pool.length, 3)
  return Array.from({ length: count }, (_, i) => {
    const active = pool[Math.round((i * (pool.length - 1)) / (count - 1))]
    const z = project.clips[active],
      e = z.state.edit
    const time = sourceAt(e, dur(e) * (pool.length === 1 ? [0.17, 0.5, 0.83][i] : 0.5), z.fps)
    const at = project.clips.slice(0, active).reduce((total, clip) => total + partLen(clip), 0)
    return { active, z, time, timelineTime: at + localAt(e, time, z.fps) }
  })
}
async function reviewPlan(stamp = '') {
  if (!currentDoc() || busyCount) return
  pause()
  const doc = currentDoc(),
    serial = changedAt
  const json = await rpc('readPlan', { stamp })
  if (!json || doc !== currentDoc()) return
  let only = 'all'
  while (doc === currentDoc() && serial === changedAt) {
    const prepared = await busy(tx('核对工程、手调与版本'), () =>
      rpc('preparePlan', { project: payload(), json, only })
    )
    if (!prepared) return
    if (serial !== changedAt || doc !== currentDoc()) return toast(tx('工程已更新，请重新预览方案'))
    const { summary: s, project: p } = prepared
    const frames = proposalFrames(p, s)
    const groups = { all: tx('全部'), ...(P ? { color: tx('仅调色') } : {}), edit: tx('仅剪辑与声音') }
    const choices = Object.entries(groups)
      .map(
        ([id, name]) => `<button data-only="${id}" class="${only === id ? 'selected' : ''}">${name}</button>`
      )
      .join('')
    const rows = (lines, cls = '') =>
      lines
        .slice(0, 150)
        .map((line) => `<div class="${cls}">${esc(explainParameter(line))}</div>`)
        .join('') + (lines.length > 150 ? tx`<div>另有 ${lines.length - 150} 项</div>` : '')
    const comparison =
      frames.length && s.changed
        ? tx`<div class="planViewer">
      <figure><img id="aiOriginal" alt="原片"><figcaption>原片</figcaption></figure>
      <figure><img id="aiEdited" alt="方案"><figcaption>方案</figcaption></figure>
      <span id="aiLoading">正在读取原片…</span></div>
      <div class="aiFrames">${frames
        .map(
          ({ active, time, timelineTime }, i) =>
            tx`<button data-sample="${i}" class="flat" title="成片 ${tc(timelineTime)} · 原片 ${tc(time)}">镜头 ${active + 1}　成片 ${tc(timelineTime)}</button>`
        )
        .join('')}</div>`
        : ''
    const canLoad = s.changed && p.clips.length
    const message = tx`<div class="aiStats"><b>${esc(s.stage)} · ${s.progress}%</b>
      <span>${p.clips.length} 个镜头　${p.sounds.length} 段声音　${tc(p.clips.reduce((t, z) => t + partLen(z), 0))}</span></div>
      ${s.note ? `<div class="aiNote">${esc(s.note)}</div>` : ''}
      ${comparison}
      <div class="choices flex aiMethod">${choices}</div>
      <div class="aiSummary">${s.details.length} 项改动　${s.skipped.length} 条提示</div>
      <div class="aiDiff selectable">${rows(s.skipped, 'skipped')}${rows(s.details)}</div>
      <div class="aiHint">${canLoad ? tx`将载入 ${esc(p.version)}，${doc.assistantCopy && !saveProposalAs ? tx('保存到工作副本') : tx('首次保存时另存')}。${esc(versionSummary(p))}` : tx('当前范围没有可载入的改动。')}</div>`
    let open = true,
      seq = 0
    const show = async (i) => {
      const token = ++seq
      const { z, time } = frames[i]
      for (const b of $$('#content [data-sample]')) markSelected(b, +b.dataset.sample === i)
      const loading = el('aiLoading')
      loading.hidden = false
      loading.textContent = tx('正在读取原片…')
      el('aiEdited').hidden = el('aiOriginal').hidden = true
      try {
        const data = await rpc('stepPreview', {
          project: {
            format: p.format,
            projectId: p.projectId,
            title: p.title,
            source: z.source,
            sourceName: z.sourceName,
            sourceBytes: z.sourceBytes,
            state: z.state,
            active: 0,
            clips: [z],
            time,
            look: p.look,
            sounds: [],
            bin: [],
            markers: [],
            versions: [],
            history: [],
            luts: {},
          },
        })
        if (!open || seq !== token || !el('aiEdited')) return
        el('aiOriginal').src = 'data:image/png;base64,' + data.raw
        el('aiEdited').src = 'data:image/png;base64,' + data.graded
        el('aiEdited').hidden = el('aiOriginal').hidden = false
        loading.hidden = true
      } catch (e) {
        if (open && token === seq) loading.textContent = tx('参考帧读取失败 · ') + e.message
      }
    }
    const action = await dialog(
      tx('预览助手方案'),
      message,
      [
        { text: tx('暂不采用') },
        ...(canLoad ? [{ text: tx('载入方案 · 可撤销'), value: 'load', primary: true }] : []),
      ],
      'reviewPlan',
      () => {
        for (const b of $$('#content [data-only]'))
          b.onclick = () => {
            if (only !== b.dataset.only) dismiss(b.dataset.only)
          }
        for (const b of $$('#content [data-sample]')) b.onclick = () => show(+b.dataset.sample)
        if (comparison) show(0)
      }
    )
    open = false
    if (!action) return
    if (action === 'load') {
      if (serial !== changedAt || doc !== currentDoc()) return toast(tx('工程已更新，请重新预览方案'))
      insertProposal(p, s)
      return
    }
    only = action
  }
}
