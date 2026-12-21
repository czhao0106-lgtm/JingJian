'use strict'
// Match Project.NormalizeVersions. Slot zero is the original, the live document takes one slot.
const versionLimit = (doc = currentDoc()) => clamp(Math.trunc(doc?.versionLimit) || 8, 5, 10)
function trimVersions(doc) {
  doc.versionLimit = versionLimit(doc)
  if (doc.versions.length && !doc.versions[0].original)
    doc.versions[0] = { ...doc.versions[0], original: true }
  if (doc.versions.length >= doc.versionLimit)
    doc.versions.splice(1, doc.versions.length - doc.versionLimit + 1)
  if (doc.history.length > doc.versionLimit) doc.history = doc.history.slice(-doc.versionLimit)
}
function archiveVersion(record, doc = currentDoc()) {
  const serial = [doc, ...doc.versions].reduce((n, entry) => {
    const m = /^V(\d{1,9})$/i.exec(entry.version)
    return m ? Math.max(n, +m[1]) : n
  }, doc.versions.length + 1)
  record.original = !doc.versions.length
  if (record.original) record.originalBin = clone(doc.bin || [])
  doc.versions.push(record)
  doc.version = 'V' + String(serial + 1).padStart(2, '0')
  trimVersions(doc)
}
function saveOriginal(before) {
  if (!P || P.versions.length || !before) return
  const old = before.empty || before
  const { clips, sounds, markers, active, version, note, look, manualLook } = old
  const empty = !clips.length
  const state = empty ? old.state : clips[active].state
  const time = empty
    ? 0
    : sourceAt(
        state.edit,
        before.current - clips.slice(0, active).reduce((t, z) => t + partLen(z), 0),
        clips[active].fps
      )
  archiveVersion(
    clone({
      name: version,
      clips,
      sounds,
      markers,
      active,
      version,
      note,
      time,
      look,
      manualLook,
      empty,
      state,
      at: stamp(),
    })
  )
}
function versionSummary(doc = currentDoc()) {
  const original = doc.versions[0]?.version || doc.version
  return tx`原版 ${original} 永久保留，含当前版最多 ${versionLimit(doc)} 版。超出时只移除最早的非原版快照。`
}
function versionOptions(doc = currentDoc()) {
  return [5, 6, 7, 8, 9, 10]
    .map(
      (n) =>
        tx`<option value="${n}" ${versionLimit(doc) === n ? 'selected' : ''}>${n} 版${n === 8 ? tx('（默认）') : ''}</option>`
    )
    .join('')
}
async function manageVersions() {
  const doc = currentDoc()
  if (!doc) return
  pause()
  const answer = await dialog(
    tx('版本保留'),
    tx`<label class="field">本工程最多保留<select id="versionCap">${versionOptions(doc)}</select></label>
    <p class="hint">原版始终保留，当前版也占一版。达到上限后，自动移除最早的非原版快照。调整过程也按上限精简。不会删除素材或另存的工程。</p>
    <p id="versionImpact"></p>`,
    [{ text: tx('取消') }, { text: tx('确定'), primary: true, get: () => +el('versionCap').value }],
    'small',
    () => {
      const render = () => {
        const count = doc.versions.length + 1
        const excess = count - +el('versionCap').value
        el('versionImpact').textContent =
          excess > 0
            ? tx`将移除 ${excess} 个旧快照，确认后仍可撤销。`
            : tx`已用 ${count} 版 · 原版 ${doc.versions[0]?.version || doc.version}`
      }
      el('versionCap').onchange = render
      render()
    }
  )
  if (!answer || answer === versionLimit(doc) || currentDoc() !== doc) return
  const update = () => {
    doc.versionLimit = answer
    trimVersions(doc)
  }
  if (P) change(tx('调整版本保留上限'), update, false)
  else {
    rememberEdit(undos, capture())
    redos = []
    update()
    markDirty()
    paintPanel(false)
  }
  toast(tx`本工程最多保留 ${answer} 版，含原版和当前版`)
}
function restoreOriginalBin(a) {
  if (!a.original || !a.originalBin?.length) return
  const originals = new Set(a.originalBin.map((z) => z.source.toLowerCase()))
  const originalIds = new Set(a.originalBin.map((z) => z.id).filter(Boolean))
  P.bin = clone(a.originalBin).concat(
    P.bin.filter((z) => !originalIds.has(z.id) && !originals.has(z.source.toLowerCase()))
  )
  visibleMediaState = null
}
function restoreEmptyVersion(a) {
  if (!P) return
  pause()
  rememberEdit(undos, { ...capture(), bin: clone(P.bin) })
  redos = []
  restoreOriginalBin(a)
  archiveVersion(versionRecord(P.version))
  const next = {
    ...P,
    note: a.note || '',
    blank: true,
    clips: [],
    sounds: [],
    markers: clone(a.markers || []),
    active: 0,
    source: '',
    sourceName: '',
    sourceBytes: 0,
    time: 0,
    state: clone(defaults),
    look: clone(a.look ?? null),
    manualLook: clone(a.manualLook ?? []),
  }
  restore({ empty: next })
  markDirty()
  toast(tx('已恢复空时间线，素材箱保留，可撤销'))
}
async function recoverFromEmpty() {
  const doc = blankDoc
  if (!doc) return
  const rows = doc.versions
    .map((step, i) => ({ step, i }))
    .filter(({ step }) => step.clips?.length)
    .reverse()
  if (!rows.length) return toast(tx('还没有可恢复的镜头版本'))
  const choice = await dialog(
    tx('从版本恢复时间线'),
    tx`<label class="field">选择版本<select id="recoverVersion">${rows
      .map(
        ({ step, i }) =>
          tx`<option value="${i}">${esc(step.version)} · ${esc(step.name)} · ${step.clips.length} 个片段</option>`
      )
      .join('')}</select></label><p class="hint">素材箱保留，恢复后仍可撤销。</p>`,
    [{ text: tx('取消') }, { text: tx('恢复'), primary: true, get: () => +el('recoverVersion').value }],
    'small'
  )
  if (choice == null || blankDoc !== doc) return
  const a = doc.versions[choice]
  rememberEdit(undos, capture())
  redos = []
  const { clips, sounds, markers, active, look, manualLook, note } = clone(a)
  restore({
    clips,
    sounds: sounds || [],
    markers: markers || [],
    active,
    look,
    manualLook: manualLook || [],
    note,
    current:
      clips.slice(0, active).reduce((t, z) => t + partLen(z), 0) +
      localAt(a.state.edit, a.time, clips[active].fps),
    activeRegion: -1,
    activeSound: -1,
  })
  markDirty()
}
