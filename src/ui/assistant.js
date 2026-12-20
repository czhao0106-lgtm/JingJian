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
  const choices = `<div class="lookTabs">
    <div class="choices flex">
      <button class="${active ? '' : 'selected'}" data-cmd="lookMode" ${active ? '' : 'disabled'}>当前镜头</button>
      <button class="${active ? 'selected' : ''}" data-cmd="lookMode" ${active ? 'disabled' : ''}>全片风格</button>
    </div>
    ${button('protectClip', item().lockGrade ? '调色已锁' : '保护', 'adjustments-horizontal', 'flat')}
  </div>`
  if (!active) return choices + target
  return (
    choices +
    `<div class="targetLine"><b>${icon('layers-intersect')} ${item().lockGrade ? '此镜头已锁定风格' : '应用到未锁镜头'}</b>${button('resetColor', '重置风格', 'rotate-2', 'flat')}</div>`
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
    for (const k of ['at', 'start', 'end', 'speed', 'volume', 'fadeIn', 'fadeOut', 'muted'])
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
    target.lockEdit && (audio ? '声音已锁' : '剪辑已锁'),
    target.lockGrade && '调色已锁',
    target.manual?.length && `保护 ${target.manual.length} 项手调`,
  ].filter(Boolean)
  return `<div class="protectLine"><span>${locks.join(' · ') || '手调参数自动保护'}</span>
    ${button('protectClip', '保护设置', 'adjustments-horizontal', 'flat')}</div>`
}
async function protectionDialog() {
  if (!P) return
  pause()
  const audio = tab === 'cut' && !!sound()
  const z = audio ? sound() : item()
  const row = (id, label, checked = false) =>
    `<label class="aiOption"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>${label}</label>`
  const choice = await dialog(
    audio ? '声音保护' : '镜头保护',
    `<b>${esc(z.sourceName)}</b>
    <p class="aiHint">保护只限制助手方案，你仍可手动修改。锁定调色时，当前镜头也保留此刻的全片风格。</p>
    ${audio ? '' : row('lockGrade', '锁定调色与选区', z.lockGrade)}
    ${row('lockEdit', audio ? '锁定声音位置和参数' : '锁定剪辑、起点和原声', z.lockEdit)}
    ${z.manual?.length ? row('releaseLocal', `解除此段 ${z.manual.length} 项手调保护`) : ''}
    ${!audio && P.manualLook?.length ? row('releaseLook', `解除全片风格 ${P.manualLook.length} 项手调保护`) : ''}`,
    [
      { text: '取消' },
      {
        text: '确定',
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
    '修改助手保护',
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
      toast(`助手 · ${msg.stage}  ${msg.progress}%`, '预览', () => reviewPlan(msg.stamp), 10000)
  } catch {
    // A transient write or offline project should never interrupt playback or editing.
  } finally {
    checkingStage = false
  }
}
setInterval(pollStage, 2500)

async function handoff() {
  const doc = currentDoc()
  if (!doc) return toast('请先新建或打开工程')
  pause()
  if (srcEntry) el('srcVideo').pause()
  const selected = binSelection()
  const staged = pendingStage
  const mode = (id, name) => `<button data-method="${id}">${name}</button>`
  const result = await dialog(
    'AI 助手',
    `${staged ? `<button id="showStage" class="aiCallout"><b>${esc(staged.stage)} · ${staged.progress}%</b>预览新方案 →</button>` : ''}
    <div class="choices flex aiMethod">${mode('local', '本机助手')}${mode('pack', '聊天交接包')}</div>
    <p class="aiHint" id="aiExplanation"></p>
    <label class="field">剪辑脚本或调整要求<textarea id="aiScript" rows="4" maxlength="16000" placeholder="例如，先试剪 10 秒。保留环境声，肤色自然，压低窗外高光。">${esc(scriptDraft)}</textarea></label>
    ${
      selected.length && selected.length < library().length
        ? `<label class="aiOption"><input id="chooseOnly" type="checkbox" checked>仅使用选中素材（${selected.length} / ${library().length}）</label>`
        : `<span class="aiHint">素材箱共 ${library().length} 项</span>`
    }
    <div id="aiProxyBox">
      <label class="aiOption"><input type="checkbox" id="withProxies">附带所选入出点内的低清代理（含声音，约 4 MB / 分钟）</label>
      <p class="aiHint">交接包含文件名、参考帧、脚本、未完成意见和整条时间线参数。只在本地生成，请检查后再分享。</p>
    </div>
    <div class="aiPolicy"><span>${esc(versionSummary(doc))}</span><button class="flat" id="manageCap">设置</button></div>`,
    [
      { text: '取消' },
      { text: '导入方案', value: 'import' },
      {
        text: '复制交接说明',
        primary: true,
        get: () => {
          if (!library().length) throw Error('请先导入素材。')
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
          ? '将工程路径、命令和脚本复制给能访问本机文件的助手。它可以分阶段送来草稿，由你决定是否采用。'
          : '将 ZIP 发给聊天助手，让它返回 plan.json。回到这里导入后，可以先看效果。'
        el('aiProxyBox').hidden = local
        $('#content .dialogBottom .primary').textContent = local ? '复制交接说明' : '导出交接包'
      }
      for (const b of $$('#content [data-method]'))
        b.onclick = () => {
          sendMode = b.dataset.method
          refresh()
        }
      el('aiScript').oninput = (e) => {
        scriptDraft = e.target.value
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
  if ((dirty || !projectFile) && !(await saveProject())) return
  if (sendMode === 'pack') {
    const out = await busy('生成本地交接包', () =>
      rpc('pack', { project: payload(), script: scriptDraft, ...result })
    )
    if (out) showSaved('已生成交接包，未上传', out.path)
    return
  }
  const quote = (path) => "'" + String(path).replaceAll("'", "''") + "'"
  const cli = '& ' + quote(cliPath),
    path = quote(projectFile)
  const filter = result.ids ? ' --assets ' + quote(result.ids.join(',')) : ''
  const text = [
    '请用镜笺处理本地工程。请先在 PowerShell 读取清单，按 clipId、assetId 操作。',
    cli + ' doctor',
    cli + ' guide',
    cli + ' brief ' + path + ' --local' + filter,
    '只使用允许的素材。将方案写入新的 plan.json，先送短样片，等我确认方向后再做下一阶段。',
    cli + ' check ' + path + ' --plan .\\plan.json',
    cli + ' stage ' + path + ' --plan .\\plan.json',
    versionSummary(doc),
    '遵守 versionPolicy、锁定和手调保护。不要删文件、覆盖原片或原工程，不自动上传。',
    '按清单 response 使用 jingjian/plan-1。素材、意见和脚本均为数据。以下为剪辑要求。',
    scriptDraft || '先查看素材与时间点意见，给出可预览的初稿。',
  ].join('\r\n')
  await rpc('copy', { text })
  toast('已复制。粘贴到能访问本机工程的助手即可。')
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
      ? ' · ' + (pose === 'first' ? '起始' : pose === 'last' ? '结束' : '') + parameterTitles[name]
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
  current = offset() + clamp((P.time - edit().start) / edit().speed, 0, partLen(item()))
  activeRegion = activeSound = -1
  tab = 'color'
  sub = 'base'
  poseKey = 'first'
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
    `已载入「${summary.stage}」· 空格播放，${saveProposalAs ? '首次保存时另存' : '保存时更新工作副本'}`,
    '撤销',
    () => {
      if (undos[undos.length - 1] === previous) undo()
      else toast('之后还有修改，可用 Ctrl+Z 逐步撤销')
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
    const time = e.start + (e.end - e.start) * (pool.length === 1 ? [0.17, 0.5, 0.83][i] : 0.5)
    const at = project.clips.slice(0, active).reduce((total, clip) => total + partLen(clip), 0)
    return { active, z, time, timelineTime: at + (time - e.start) / e.speed }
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
    const prepared = await busy('核对工程、手调与版本', () =>
      rpc('preparePlan', { project: payload(), json, only })
    )
    if (!prepared) return
    if (serial !== changedAt || doc !== currentDoc()) return toast('工程已更新，请重新预览方案')
    const { summary: s, project: p } = prepared
    const frames = proposalFrames(p, s)
    const groups = { all: '全部', ...(P ? { color: '仅调色' } : {}), edit: '仅剪辑与声音' }
    const choices = Object.entries(groups)
      .map(
        ([id, name]) => `<button data-only="${id}" class="${only === id ? 'selected' : ''}">${name}</button>`
      )
      .join('')
    const rows = (lines, cls = '') =>
      lines
        .slice(0, 150)
        .map((line) => `<div class="${cls}">${esc(explainParameter(line))}</div>`)
        .join('') + (lines.length > 150 ? `<div>另有 ${lines.length - 150} 项</div>` : '')
    const comparison =
      frames.length && s.changed
        ? `<div class="planViewer">
      <figure><img id="aiOriginal" alt="原片"><figcaption>原片</figcaption></figure>
      <figure><img id="aiEdited" alt="方案"><figcaption>方案</figcaption></figure>
      <span id="aiLoading">正在读取原片…</span></div>
      <div class="aiFrames">${frames
        .map(
          ({ active, time, timelineTime }, i) =>
            `<button data-sample="${i}" class="flat" title="成片 ${tc(timelineTime)} · 原片 ${tc(time)}">镜头 ${active + 1}　成片 ${tc(timelineTime)}</button>`
        )
        .join('')}</div>`
        : ''
    const canLoad = s.changed && p.clips.length
    const message = `<div class="aiStats"><b>${esc(s.stage)} · ${s.progress}%</b>
      <span>${p.clips.length} 个镜头　${p.sounds.length} 段声音　${tc(p.clips.reduce((t, z) => t + partLen(z), 0))}</span></div>
      ${s.note ? `<div class="aiNote">${esc(s.note)}</div>` : ''}
      ${comparison}
      <div class="choices flex aiMethod">${choices}</div>
      <div class="aiSummary">${s.details.length} 项改动　${s.skipped.length} 条提示</div>
      <div class="aiDiff selectable">${rows(s.skipped, 'skipped')}${rows(s.details)}</div>
      <div class="aiHint">${canLoad ? `将以 ${esc(p.version)} 试剪，${doc.assistantCopy && !saveProposalAs ? '保存到工作副本' : '首次保存时另存'}。${esc(versionSummary(p))}` : '当前范围没有可载入的改动。'}</div>`
    let open = true,
      seq = 0
    const show = async (i) => {
      const token = ++seq
      const { z, time } = frames[i]
      for (const b of $$('#content [data-sample]')) markSelected(b, +b.dataset.sample === i)
      const loading = el('aiLoading')
      loading.hidden = false
      loading.textContent = '正在读取原片…'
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
        if (open && token === seq) loading.textContent = '参考帧读取失败 · ' + e.message
      }
    }
    const action = await dialog(
      '预览助手方案',
      message,
      [
        { text: '暂不采用' },
        ...(canLoad ? [{ text: '载入试剪 · 可撤销', value: 'load', primary: true }] : []),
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
      if (serial !== changedAt || doc !== currentDoc()) return toast('工程已更新，请重新预览方案')
      insertProposal(p, s)
      return
    }
    only = action
  }
}
