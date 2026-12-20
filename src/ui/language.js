'use strict'
// Only authored UI strings enter the dictionary. Substitute data last so even
// script text resembling markup or a translation key stays exactly as written.
let uiLanguage = 'zh'
const shellLabels = []
function tx(source, ...values) {
  const tagged = Array.isArray(source)
  let text = tagged ? source.reduce((s, part, i) => s + (i ? `{${i - 1}}` : '') + part, '') : source
  if (uiLanguage === 'en') {
    text = text.replace(/[^<>"'\n\r]+/g, (phrase) => {
      const key = phrase.trim()
      return Object.hasOwn(english, key) ? phrase.replace(key, () => english[key]) : phrase
    })
  }
  return tagged ? text.replace(/\{(\d+)\}/g, (_, index) => String(values[index])) : text
}

// Bind the static shell once, before the app adds names, paths, notes or script data.
function bindShell() {
  const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const node = walk.currentNode
    const source = node.nodeValue
    if (/[\u3400-\u9fff]/.test(source)) shellLabels.push(() => (node.nodeValue = tx(source)))
  }
  for (const attribute of ['title', 'aria-label', 'placeholder']) {
    for (const node of document.querySelectorAll('[' + attribute + ']')) {
      const source = node.getAttribute(attribute)
      shellLabels.push(() => node.setAttribute(attribute, tx(source)))
    }
  }
  paintLanguage()
}
function paintLanguage() {
  const en = uiLanguage === 'en'
  document.documentElement.lang = en ? 'en' : 'zh-CN'
  for (const update of shellLabels) update()
  for (const button of document.querySelectorAll('[data-cmd="language"]')) {
    button.textContent = en ? '中文' : button.id === 'homeLanguage' ? 'English' : 'EN'
    button.lang = en ? 'zh-CN' : 'en'
    button.title = en ? '切换至简体中文' : 'Switch to English'
    button.setAttribute('aria-label', button.title)
  }
}
function showLanguage(code) {
  uiLanguage = code === 'en' ? 'en' : 'zh'
  paintLanguage()
  el('scopeTitle').textContent = { hist: tx('直方图'), wave: tx('亮度波形'), vector: tx('矢量示波器') }[
    scopeMode
  ]
  el('toast').hidden = true
  tracksSignature = null
  updateTitle()
  if (P) {
    paintLibrary()
    refresh()
    paintOverlay()
  } else if (blankDoc) setBlank(true)
  else renderHome()
}
async function switchLanguage() {
  if (busyCount || !appReady) return
  const value = uiLanguage === 'en' ? 'zh' : 'en'
  await rpc('language', { value, title: currentDoc()?.title || '' })
  showLanguage(value)
}
bindShell()
