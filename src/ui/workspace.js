'use strict'
// A workspace may contain an empty document with media, before the first cut.
// P refers exclusively to a sequence with an active video clip.
let blankDoc = null
const currentDoc = () => P || blankDoc
function workspaceView(open) {
  el('startPage').hidden = open
  document.body.classList.toggle('at-home', !open)
  document.body.classList.remove('focus')
  for (const box of [el('filebar'), $('main')]) box.inert = !open
  el('startPage').inert = open
}
function renderHome() {
  workspaceView(false)
  el('recoverLast').hidden = !recoverable
  el('recentList').innerHTML = recent.length
    ? recent
        .map((path, i) => {
          const name = prettyFile(path),
            dir = path.slice(0, -name.length)
          return tx`<div class="recentRow"><button class="flat recentOpen" data-recent="${i}" title="${esc(path)}">${icon('movie')}<span><b>${esc(name.replace(/\.jjp$/i, ''))}</b><small>${esc(dir)}</small></span></button><button class="flat ib" title="从最近列表移除，不删除文件" data-forget="${i}">${icon('x')}</button></div>`
        })
        .join('')
    : tx`<div class="noRecents">${icon('history')}<b>还没有最近工程</b><span>新建或打开的工程会列在这里</span></div>`
}
el('recentList').addEventListener('click', (e) =>
  guarded(async () => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.recent != null) return loadMedia('recent', null, +b.dataset.recent)
    if (b.dataset.forget != null) {
      recent = await rpc('removeRecent', { path: recent[+b.dataset.forget] })
      renderHome()
    }
  })
)
async function toStartPage() {
  if (busyCount) return
  pause()
  el('srcVideo').pause()
  if (!(await confirmReplace())) return
  clearTimeout(draftTimer)
  draftSerial++
  let result = await rpc('home')
  closeSource()
  clearPlayers()
  clearMediaCache()
  resetAssistant()
  media.clear()
  P = blankDoc = projectFile = beginState = null
  undos = []
  redos = []
  dirty = false
  tool = ''
  drawing = null
  lutNames = {}
  copiedGrade = null
  recent = result.recent
  recoverable = result.draft
  updateTitle()
  renderHome()
}
async function createDocument() {
  if (busyCount) return false
  pause()
  el('srcVideo').pause()
  if (!(await confirmReplace())) return false
  let prefs = await rpc('folders')
  const hint = tx('未命名工程 ') + stamp().replaceAll('-', '').replaceAll(':', '').slice(0, 15)
  const options = tx`<div class="projectCreate"><label class="field">工程名称<input id="createName" type="text" maxlength="80" value="${hint}" spellcheck="false"></label>
 <div class="field"><label for="createPath">工程存放位置</label><div class="chooseProjectPath"><input type="text" id="createPath" spellcheck="false" value="${esc(prefs.folders.projects)}"><button class="subtle ib" id="pickCreate" title="选择工程文件夹">${icon('folder-open')}</button></div></div>
 <div class="two"><label class="field">画幅与尺寸<select id="createSize"><option value="source">跟随首段素材</option>
 <optgroup label="固定尺寸"><option value="custom:1920:1080">1920 × 1080</option><option value="custom:1080:1920">1080 × 1920</option><option value="custom:3840:2160">3840 × 2160</option><option value="custom:2160:3840">2160 × 3840</option></optgroup>
 <optgroup label="按首段长边适配">${['16:9', '9:16', '1:1', '4:3', '3:4', '4:5', '2.39:1'].map((v) => `<option value="${v}">${v}</option>`).join('')}</optgroup></select></label>
 <label class="field">默认导出帧率<select id="createFps"><option value="source">跟随首段素材</option>${[24, 25, 30, 50, 60].map((v) => `<option value="${v}">${v} fps</option>`).join('')}</select></label></div>
 <div class="newSummary">${icon('device-floppy')}<span id="newFileName"></span></div></div>`
  const data = await dialog(
    tx('新建工程'),
    options,
    [
      { text: tx('取消') },
      {
        text: tx('创建工程'),
        primary: true,
        get: async () => {
          const name = el('createName').value.trim(),
            folder = el('createPath').value.trim()
          if (!name || !folder) throw Error(tx('请填写工程名称和存放目录。'))
          const btn = $('#content .dialogBottom .primary')
          if (btn.disabled) return false
          btn.disabled = true
          try {
            return await rpc('createProject', {
              name,
              folder,
              canvas: el('createSize').value,
              fps: el('createFps').value,
            })
          } finally {
            btn.disabled = false
          }
        },
      },
    ],
    'medium',
    () => {
      function filename() {
        el('newFileName').textContent = (el('createName').value.trim() || tx('工程')) + '.jjp'
      }
      el('createName').oninput = filename
      filename()
      el('pickCreate').onclick = () =>
        guarded(async () => {
          const path = await rpc('folders', {
            action: 'pick',
            field: 'projects',
            path: el('createPath').value,
          })
          if (path) el('createPath').value = path
        })
    }
  )
  if (!data) return false
  applyLoad(data)
  return true
}
function openWorkspace(data) {
  workspaceView(true)
  copiedGrade = null
  tool = ''
  drawing = null
  lutNames = data.luts || {}
  recent = data.recent || []
  maskCache.clear()
  cubeCache.clear()
  loadedKeys = []
  el('findMedia').value = ''
  el('binType').value = 'all'
  selectedBin.clear()
  P.bin ??= []
  libraryAdd([...P.clips, ...P.sounds].map((a) => asset(a.source)).filter(Boolean), false)
  toggleBin(true)
}
function setBlank(empty) {
  tracksSignature = null
  if (empty) lookMode = false
  document.body.classList.toggle('blank', empty)
  el('blankTrack').hidden = !empty
  el('empty').hidden = !empty
  surface.hidden = empty
  $$('.needs').forEach((b) => (b.disabled = empty))
  $('[data-cmd="save"]').disabled = false
  el('projectLabel').disabled = false
  if (empty) {
    el('sourceName').textContent = tx('监看')
    el('sourceInfo').textContent = ''
    el('sourceWarning').hidden = true
    el('drawHint').hidden = true
    el('selection').textContent = tx('时间线为空')
    el('rate').textContent = '1×'
    el('keyMarks').replaceChildren()
    el('markers').replaceChildren()
    el('lanes').replaceChildren()
    el('trackLabels').replaceChildren()
    overlay.replaceChildren()
    const ctx = el('ruler').getContext('2d')
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    updateCursor()
    paintPanel(false)
    paintLibrary()
    updateTitle()
    updateControls()
  } else el('play').disabled = false
}
async function emptyTimeline() {
  if (!P || P.clips.length !== 1) return
  pause()
  if (
    P.sounds.length &&
    !(await ask(
      tx('清空时间线'),
      tx('最后一个视频片段和独立声音将从时间线移除，所有原文件都保留在素材箱。可用 Ctrl+Z 撤销。'),
      tx('移除')
    ))
  )
    return
  rememberEdit(undos, capture())
  redos = []
  beginState = null
  closeSource()
  clearPlayers()
  archiveVersion(versionRecord(P.version))
  blankDoc = P
  P = null
  Object.assign(blankDoc, {
    blank: true,
    source: '',
    sourceName: '',
    sourceBytes: 0,
    state: clone(defaults),
    time: 0,
    clips: [],
    sounds: [],
    markers: [],
    active: 0,
  })
  current = 0
  activeRegion = activeSound = -1
  drawing = null
  tool = ''
  setBlank(true)
  markDirty()
}
function homeArt() {
  const out = []
  for (let x = 4; x < 336; x += 12)
    out.push(`<path stroke="#555e61" d="M${x} 134v${(x - 4) % 60 === 0 ? 7 : 3}"/>`)
  for (let band = 0; band < 3; band++) {
    const color = ['#ee936f', '#85aaf4', '#7be2bf'][band]
    for (let i = 0; i < 13; i++) {
      const n = band * 13 + i
      out.push(
        `<path stroke="${color}" stroke-width="1.25" opacity="${0.27 + i * 0.055}" d="M4 ${88 + n * 0.75} C 48 ${87 - n * 1.4}, 65 ${170 - n * 3.3}, 118 ${86 - n * 0.9} S 177 ${24 + n * 2.4}, 221 ${62 + n * 0.58} S 275 ${-45 + n * 2.6}, 336 ${43 + n * 1.15}"/>`
      )
    }
  }
  el('ribbons').innerHTML = out.join('')
}
homeArt()
