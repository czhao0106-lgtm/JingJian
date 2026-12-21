// Offline UI integration test. The real CLI handles plans and still frames.
// Playwright supplies a WebView2 message bridge and deterministic synthetic media only.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const cli = path.resolve(process.argv[2] || path.join(root, 'app', 'engine', 'jingjian-cli.exe'))
const src = path.join(root, 'src', 'ui')
fs.mkdirSync(path.join(root, 'build'), { recursive: true })
const folder = fs.mkdtempSync(path.join(root, 'build', 'ui-'))
const file = (name) => path.join(folder, name)
const read = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8').replace(/^\ufeff/, ''))
const write = (name, value) => fs.writeFileSync(file(name), JSON.stringify(value))
const exec = (binary, ...args) =>
    execFileSync(binary, args, { cwd: folder, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const run = (...args) => exec(cli, ...args)
const videoName = 'sample.mp4'
const project = 'Demo.jjp'
const errors = []
const logs = []
let id = 0
const screens = process.env.JJ_SCREENSHOTS
const grid = new Uint16Array(24)
for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) grid[3 * i + j] = i & (1 << j) ? 65535 : 0
const gridData = Buffer.from(grid.buffer).toString('base64')
function hydrate(p) {
    for (const z of [p, ...p.versions, ...p.history]) {
        for (const a of [z, ...z.clips, ...z.sounds, ...(z.bin || []), ...(z.originalBin || [])])
            if (a.source) a.source = path.resolve(folder, a.source)
    }
    return p
}
async function main() {
    exec(
        'ffmpeg',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=640x360:r=24:d=6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=6',
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        videoName
    )
    run('init', project, videoName)
    const original = hydrate(read(project))
    const brief = JSON.parse(run('brief', project))
    const assetId = brief.assets[0].assetId
    const plan = {
        ...brief.response,
        stage: '节奏试剪',
        progress: 30,
        note: '先看前两段的节奏。保留现场声，稍微压低高光。',
        shots: [
            { assetId, edit: { start: 0.25, end: 1.5 }, grade: { highlights: -12 } },
            { assetId, edit: { start: 1.5, end: 3.5 }, grade: { temperature: 15 }, linked: false },
        ],
        look: { saturation: -30, intensity: 80 },
        audio: [{ assetId, at: 0.5, volume: 30, fadeOut: 0.2 }],
    }
    write('proposal.json', plan)
    const meta = JSON.parse(run('probe', videoName))
    exec(
        'ffmpeg',
        '-loglevel',
        'error',
        '-i',
        videoName,
        '-frames:v',
        '1',
        '-vf',
        'scale=248:-2',
        '-threads',
        '1',
        'poster.jpg'
    )
    const asset = {
        meta,
        timeline: { strip: fs.readFileSync(file('poster.jpg')).toString('base64'), count: 1, wave: [] },
    }
    const mediaFiles = new Map([[videoName, fs.readFileSync(file(videoName))]])
    const browser = await chromium.launch({
        executablePath: process.env.JJ_CHROMIUM || undefined,
        headless: true,
        args: ['--enable-unsafe-swiftshader', '--disable-background-networking', '--disable-extensions'],
    })
    try {
        const ctx = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            serviceWorkers: 'block',
            locale: 'zh-CN',
        })
        await ctx.route('**/*', async (route) => {
            const u = new URL(route.request().url()),
                f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1)
            if (
                u.hostname === 'editor.jingjian.invalid' &&
                /^[a-z0-9.-]+\.(js|png|html|css)$/.test(f) &&
                fs.existsSync(path.join(src, f))
            )
                return route.fulfill({ path: path.join(src, f) })
            if (u.hostname === 'media.jingjian.invalid' && mediaFiles.has(f)) {
                const video = mediaFiles.get(f)
                const range = route.request().headers().range
                const [, start, end] = /bytes=(\d+)-(\d*)/.exec(range || '') || []
                const lo = +start || 0,
                    hi = +end || video.length - 1
                const headers = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' }
                if (range) headers['Content-Range'] = `bytes ${lo}-${hi}/${video.length}`
                return route.fulfill({
                    contentType: f.endsWith('.m4a') ? 'audio/mp4' : 'video/mp4',
                    headers,
                    status: range ? 206 : 200,
                    body: video.subarray(lo, hi + 1),
                })
            }
            return route.abort()
        })
        const pg = await ctx.newPage()
        pg.setDefaultTimeout(18000)
        pg.on('pageerror', (e) => errors.push(e.message))
        pg.on('console', (m) => {
            if (m.type() === 'error') errors.push(m.text().slice(0, 300))
        })
        const shot = async (name) => {
            if (!screens) return
            fs.mkdirSync(screens, { recursive: true })
            await pg.screenshot({ path: path.join(screens, name + '.png'), animations: 'disabled' })
        }
        let preferredLanguage = 'zh'
        let notice = null,
            copied = '',
            packs = 0
        await pg.exposeFunction('bridge', async (msg) => {
            logs.push(msg.cmd)
            switch (msg.cmd) {
                case 'home':
                    return { recent: [], draft: false }
                case 'drop':
                    assert.equal(msg.fromHome, true)
                    assert.equal(msg.mode, 'bin')
                    assert.deepEqual(msg.filenames, ['sample.mp4'])
                    return {
                        assets: [asset],
                        project: original,
                        luts: {},
                        recent: [],
                        mode: 'bin',
                        dirty: true,
                        projectFile: null,
                    }
                case 'language':
                    assert(['en', 'zh'].includes(msg.value))
                    preferredLanguage = msg.value
                    return true
                case 'init':
                    return {
                        language: preferredLanguage,
                        defaults: original.state,
                        formats: JSON.parse(run('formats')),
                        cliPath: cli,
                        recent: [],
                        draft: false,
                        opened: {
                            assets: [asset],
                            project: original,
                            projectFile: file(project),
                            luts: {},
                            recent: [],
                            mode: 'project',
                        },
                    }
                case 'poster':
                    return asset.timeline.strip
                case 'grid':
                    return { n: 2, data: gridData }
                case 'monitor':
                    return { ...asset, url: 'https://media.jingjian.invalid/' + videoName }
                case 'reverseMonitor': {
                    assert.equal(msg.path, meta.path)
                    const tag = 'reverse-' + ++id
                    const name = tag + (msg.audioOnly ? '.m4a' : '.mp4')
                    assert(msg.start >= 0 && msg.end <= meta.duration && msg.end > msg.start)
                    assert(msg.end - msg.start <= (msg.audioOnly ? 12 : 4) + 0.001)
                    // Optionally exercise the compiled Media.ReverseProxy through a test driver.
                    if (process.env.JJ_REVERSE_DRIVER) {
                        exec(
                            process.env.JJ_REVERSE_DRIVER,
                            videoName,
                            String(msg.start),
                            String(msg.end),
                            String(msg.audioOnly),
                            name
                        )
                    } else {
                        const pic = msg.audioOnly
                            ? ['-vn']
                            : ['-vf', 'reverse', '-c:v', 'libx264', '-threads', '2']
                        exec(
                            'ffmpeg',
                            '-v',
                            'error',
                            '-ss',
                            String(msg.start),
                            '-t',
                            String(msg.end - msg.start),
                            '-i',
                            videoName,
                            ...pic,
                            '-af',
                            'areverse',
                            '-c:a',
                            'aac',
                            name
                        )
                    }
                    mediaFiles.set(name, fs.readFileSync(file(name)))
                    return { tag, url: 'https://media.jingjian.invalid/' + name }
                }
                case 'copy':
                    copied = msg.text
                    return true
                case 'pack':
                    // The assistant must work from the script and project actually handed off.
                    write('handed-off.jjp', msg.project)
                    plan.base = JSON.parse(run('brief', 'handed-off.jjp')).base
                    write('proposal.json', plan)
                    packs++
                    return { path: file('demo.zip') }
                case 'incoming':
                    return notice && msg.stamp !== notice.stamp ? notice : null
                case 'readPlan':
                    return JSON.stringify(plan)
                case 'preparePlan': {
                    const source = 'input-' + ++id + '.jjp',
                        dest = 'output-' + id + '.jjp'
                    write(source, msg.project)
                    const result = JSON.parse(
                        run('apply', source, dest, '--plan', 'proposal.json', '--only', msg.only)
                    )
                    return { project: hydrate(read(dest)), summary: result.summary }
                }
                case 'stepPreview': {
                    const source = 'still-' + ++id + '.jjp',
                        graded = 'after-' + id + '.png',
                        raw = 'raw-' + id + '.png'
                    write(source, msg.project)
                    run('still', source, graded, '--edge', '640')
                    run('still', source, raw, '--original', '--edge', '640')
                    return {
                        graded: fs.readFileSync(file(graded)).toString('base64'),
                        raw: fs.readFileSync(file(raw)).toString('base64'),
                    }
                }
                case 'output':
                    return { path: file('draft.jjp'), recent: [] }
                default:
                    return true
            }
        })
        await pg.addInitScript(() => {
            const feed = new EventTarget()
            window.chrome ??= {}
            window.chrome.webview = {
                addEventListener: feed.addEventListener.bind(feed),
                postMessageWithAdditionalObjects: (msg, files) =>
                    window.chrome.webview.postMessage({
                        ...msg,
                        filenames: Array.from(files, (f) => f.name),
                    }),
                postMessage: async (msg) => {
                    if (!msg.id) return
                    const data = { id: msg.id }
                    try {
                        data.result = await window.bridge(msg)
                    } catch (e) {
                        data.error = e.message
                    }
                    feed.dispatchEvent(new MessageEvent('message', { data }))
                },
            }
        })
        try {
            await pg.goto('https://editor.jingjian.invalid/')
            await pg.waitForFunction(() => appReady && rendererReady && !!blankDoc)
            const click = (css) => pg.locator(css).first().click()
            const act = () => click('#content .dialogBottom .primary')
            assert.equal(await pg.evaluate(() => document.documentElement.lang), 'zh-CN')
            await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'en')
            assert.equal((await pg.innerText('#assistantBtn')).trim(), 'AI assistant')
            const untranslated = await pg.evaluate(() => {
                const placeholders = (text) => (text.match(/\{\d+\}/g) || []).sort().join(' ')
                const failures = []
                for (const [source, text] of Object.entries(english)) {
                    if (
                        !text.trim() ||
                        /[\u3400-\u9FFF]/.test(text) ||
                        placeholders(source) !== placeholders(text)
                    )
                        failures.push(source)
                }
                for (const node of document.querySelectorAll(
                    'button, option, [title], [aria-label], [placeholder]'
                )) {
                    if (node.dataset.cmd === 'language') continue
                    const labels = ['aria-label', 'placeholder', 'title'].map(
                        (k) => node.getAttribute(k) || ''
                    )
                    if (node.matches('button, option')) labels.push(node.textContent)
                    failures.push(...labels.filter((label) => /[\u3400-\u9FFF]/.test(label)))
                }
                return [...new Set(failures)]
            })
            assert.deepEqual(untranslated, [])
            await pg.keyboard.press('F1')
            await pg.waitForFunction(() => el('modal').open)
            assert.match(await pg.innerText('#content'), /Describe the look you want/)
            assert.doesNotMatch(await pg.innerText('#content'), /[\u3400-\u9FFF]/)
            await click('#dismiss')
            await click('#assistantBtn')
            assert.equal(await pg.innerText('#content .dialogBottom .primary'), 'Copy instructions')
            await shot('handoff-en')
            await click('#dismiss')
            await pg.reload()
            await pg.waitForFunction(() => appReady && !!blankDoc && uiLanguage === 'en')
            assert.equal((await pg.innerText('#selection')).trim(), 'Timeline empty')
            await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'zh')
            await click('#assistantBtn')
            await pg.locator('#aiScript').fill('暖一点。')
            await pg.setInputFiles('#scriptFileInput', {
                name: '脚本.txt',
                mimeType: 'text/plain',
                buffer: Buffer.from('先试剪 3 秒，保留环境声。'),
            })
            await pg.waitForFunction(() => el('aiScript').value.includes('3 秒'))
            assert.match(await pg.inputValue('#aiScript'), /暖一点。\n\n先试剪/)
            await pg.evaluate(async () => {
                await acceptDrop([new File(['窗外保留细节。'], '脚本.md')])
            })
            assert.match(await pg.inputValue('#aiScript'), /窗外保留细节。/)
            await act()
            await pg.waitForFunction(() => !el('modal').open)
            assert(await pg.evaluate(() => blankDoc.script.includes('窗外保留细节')))
            assert(copied.includes('8 版') && copied.includes('stage') && copied.includes('3 秒'))
            await click('#assistantBtn')
            await click('[data-method="pack"]')
            await shot('handoff')
            await act()
            await pg.waitForFunction(() => !busyCount && !el('modal').open)
            assert.equal(packs, 1)
            notice = { stage: plan.stage, progress: plan.progress, stamp: '1' }
            await pg.evaluate(() => pollStage())
            await pg.waitForFunction(() => !el('assistantBadge').hidden)
            await click('#assistantBtn')
            await click('#showStage')
            await pg.waitForFunction(() => el('aiEdited')?.naturalWidth > 0)
            assert.equal(await pg.locator('[data-only="color"]').count(), 0)
            const secondFrame = pg.locator('[data-sample="1"]')
            assert.match(await secondFrame.innerText(), /成片 00:02\.250/)
            assert.match(await secondFrame.getAttribute('title'), /原片 00:02\.500/)
            await shot('preview')
            await click('[data-only="edit"]')
            await pg.waitForFunction(
                () =>
                    document.querySelector('[data-only="edit"].selected') && el('aiEdited')?.naturalWidth > 0
            )
            await click('#dismiss')
            assert(await pg.evaluate(() => !P && !dirty && !blankDoc.versions.length))
            await click('#assistantBtn')
            await click('#content [data-act="1"]')
            await pg.waitForFunction(() => el('aiEdited')?.naturalWidth > 0)
            await act()
            await pg.waitForFunction(() => P && video?.readyState >= 2 && !updateQueue)
            // Moving 24 fps footage exposes Chromium rounding a boundary seek to the previous frame.
            const seen = new Set()
            for (let n = 0; n < 7; n++) {
                const when = n / 24
                await pg.evaluate((t) => go(t), when)
                await pg.waitForFunction(() => !video.seeking && video.readyState >= 2 && !updateQueue)
                const [clock, signature] = await pg.evaluate(() => {
                    const canvas = document.createElement('canvas')
                    canvas.width = 80
                    canvas.height = 45
                    canvas.getContext('2d').drawImage(video, 0, 0, 80, 45)
                    return [sourceTime(), canvas.toDataURL()]
                })
                assert(Math.abs(clock - when - 0.25) < 0.0000001)
                seen.add(signature)
            }
            assert.equal(seen.size, 7, 'expected distinct decoded frames at consecutive frame boundaries')
            await pg.evaluate(() => go(0.6))
            await pg.waitForFunction(() => !video.seeking && !updateQueue)
            assert.deepEqual(
                await pg.evaluate(() => [
                    P.clips.length,
                    P.sounds.length,
                    P.version,
                    P.versions[0].original,
                    P.versions[0].empty,
                    saveProposalAs,
                    dirty,
                    gl.getError(),
                ]),
                [2, 1, 'V02', true, true, true, true, 0]
            )
            await pg.evaluate(() => {
                el('toast').hidden = true
                switchTab('color')
            })
            await shot('editor')
            await click('[data-cmd="video"]')
            assert.equal(await pg.inputValue('#codec'), 'mp4')
            await pg.selectOption('#codec', 'm4v')
            await click('#includeMix')
            assert.match(await pg.innerText('#renderInfo'), /无声/)
            await click('#goAudio')
            assert.equal(await pg.inputValue('#codec'), 'wav')
            await pg.selectOption('#codec', 'mp3')
            assert.equal(await pg.isVisible('#edge'), false)
            assert.match(await pg.innerText('#renderInfo'), /256 kbps/)
            await shot('audio')
            await click('#goVideo')
            assert.equal(await pg.inputValue('#codec'), 'm4v')
            await shot('export')
            await click('#dismiss')
            await pg.evaluate(() => togglePlay())
            await pg.waitForFunction(() => current > 0.68)
            await pg.evaluate(() => {
                pause()
                undo()
            })
            assert(await pg.evaluate(() => !P && blankDoc?.bin.length === 1))
            await pg.evaluate(() => undo(true))
            assert(await pg.evaluate(() => P.clips.length === 2 && P.versions[0].original))
            await pg.evaluate(() => {
                go(0.35)
                applyBinding(
                    bindings.findIndex((b) => b.key === 'temperature'),
                    23,
                    true
                )
            })
            assert(await pg.evaluate(() => item().manual.includes('grade.temperature')))
            await click('#panel [data-cmd="protectClip"]')
            await click('#lockGrade')
            await act()
            await click('#panel [data-cmd="lookMode"]:not(:disabled)')
            await pg.evaluate(() =>
                applyBinding(
                    bindings.findIndex((b) => b.key === 'intensity'),
                    55,
                    true
                )
            )
            assert.deepEqual(
                await pg.evaluate(() => [P.look.intensity, effectiveLook().intensity, P.manualLook]),
                [55, 80, ['intensity']]
            )
            await pg.evaluate(() => {
                switchTab('log')
                for (let i = 0; i < 10; i++) archiveVersion(versionRecord(P.version))
                paintPanel()
            })
            assert.equal(await pg.locator('[data-versiondel="0"]').count(), 0)
            const archived = (index) =>
                pg.locator(`.entry:has([data-restore="${index}"]) .entrySub`).innerText()
            assert.match(await archived(0), /V01\s+·\s+素材箱共 1 项/)
            assert.doesNotMatch(await archived(0), /片段/)
            assert.match(await archived(1), /片段 [12]/)
            await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'en')
            assert.match(await archived(0), /V01\s+·\s+Media items · 1/)
            assert.doesNotMatch(await archived(0), /Clip/)
            assert.match(await archived(1), /Clip [12]/)
            await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'zh')
            await click('[data-cmd="versionCap"]')
            await pg.selectOption('#versionCap', '5')
            await act()
            await pg.waitForFunction(() => P.versionLimit === 5)
            assert.deepEqual(await pg.evaluate(() => P.versions.map((a) => a.version)), [
                'V01',
                'V09',
                'V10',
                'V11',
            ])
            await shot('versions')
            await pg.evaluate(() => undo())
            assert(await pg.evaluate(() => P.versionLimit === 8 && P.versions.length === 7))
            await pg.evaluate(() => {
                P.bin[0].start = 1.25
            })
            await click('[data-restore="0"]')
            assert(
                await pg.evaluate(
                    () =>
                        !P &&
                        blankDoc.versions[0].original &&
                        library().length === 1 &&
                        library()[0].start === 0
                )
            )
            await click('[data-cmd="recoverVersion"]')
            await act()
            await pg.waitForFunction(() => P && !!video && !updateQueue)
            assert(await pg.evaluate(() => P.clips.length === 2 && gl.getError() === 0))
            await pg.evaluate(() => {
                undo()
                undo()
            })
            assert(await pg.evaluate(() => P.versions[0].original && P.clips.length === 2))
            await pg.setViewportSize({ width: 1120, height: 715 })
            await click('#assistantBtn')
            await shot('compact')
            assert(await pg.evaluate(() => el('modal').getBoundingClientRect().bottom <= innerHeight))
            await click('#dismiss')
            // Reading a neutral look must never make a proposal stale. Its first edit is persisted.
            await pg.evaluate(() => {
                switchTab('color')
                P.look = null
                P.manualLook = []
                dirty = false
                toggleLook()
            })
            assert(await pg.evaluate(() => !dirty && !P.look && editingLook()))
            await pg.evaluate(() =>
                applyBinding(
                    bindings.findIndex((b) => b.key === 'temperature'),
                    -12,
                    true
                )
            )
            assert(
                await pg.evaluate(
                    () => dirty && P.look.temperature === -12 && P.manualLook.includes('temperature')
                )
            )
            // Locale changes redraw controls without editing the document or touching user text.
            const stateBefore = () =>
                pg.evaluate(() => [
                    JSON.stringify(P),
                    current,
                    dirty,
                    undos.length,
                    redos.length,
                    scriptDraft,
                    editingLook(),
                ])
            const beforeLocale = await stateBefore()
            await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'en')
            assert.deepEqual(await stateBefore(), beforeLocale)
            assert.equal(
                await pg.evaluate(() => tx`助手 · ${'重做 {1} <视频>'}  ${25}%`),
                'Assistant · 重做 {1} <视频>  25%'
            )
            assert.match(await pg.innerText('#panel'), /Project look/)
            const warning = await pg.evaluate(() => {
                const c = clip(),
                    original = c.transfer
                c.transfer = 'smpte2084'
                updateControls()
                const label = el('sourceWarning').textContent
                c.transfer = original
                updateControls()
                return label
            })
            assert.match(warning, /HDR metadata detected/)

            await shot('editor-en')
            await click('[data-cmd="video"]')
            assert.match(await pg.innerText('#content'), /Include audio/)
            await click('#goAudio')
            assert.match(await pg.innerText('#content'), /48 kHz · Stereo/)
            await shot('export-en')
            await click('#dismiss')
            await pg.setViewportSize({ width: 960, height: 610 })
            for (const width of [960, 1120, 1260, 1261, 1440]) {
                await pg.setViewportSize({ width, height: 610 })
                assert(
                    await pg.evaluate(
                        () =>
                            Math.ceil(el('compare').getBoundingClientRect().right) <=
                            Math.floor(el('gridBtn').getBoundingClientRect().left)
                    ),
                    'viewer controls overlap at ' + width
                )
            }
            await pg.setViewportSize({ width: 960, height: 610 })
            await shot('compact-en')
            for (const tab of ['color', 'area', 'cut', 'log']) {
                await pg.evaluate((t) => switchTab(t), tab)
                await shot('compact-' + tab)
            }
            await pg.evaluate(() => switchTab('color'))
            await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'zh')
            assert.equal(await pg.evaluate(() => P.look.temperature), -12)
            // The undo budget accounts for detached proposal histories and shares ordinary snapshots.
            const limits = await pg.evaluate(() => {
                const stack = []
                const version = { text: 'x'.repeat(1024) }
                const state = () => ({ history: [], versions: [version] })
                for (let i = 0; i < 100; i++) rememberEdit(stack, state(), 4096)
                const shared = stack.length
                rememberEdit(stack, { empty: { history: [clone(version)], versions: [] } }, 4096)
                const separate = stack.length
                rememberEdit(stack, state(), 1)
                return [shared, separate, stack.length]
            })
            assert.deepEqual(limits, [72, 1, 1])
            // Simulate 500 referenced files in the bin after multiple imports.
            await pg.setViewportSize({ width: 1440, height: 900 })
            const large = await pg.evaluate(() => {
                const a = asset(P.bin[0].source)
                for (let i = 1; i < 500; i++) {
                    const path = 'media-' + i + '.mp4'
                    P.bin.push({ ...P.bin[0], id: iid(), source: path, sourceName: path })
                    media.set(path, {
                        meta: { ...a.meta, path },
                        timeline: { strip: '', count: 0, lazyPoster: true, wave: [] },
                    })
                }
                toggleBin(true)
                paintLibrary()
                let rejected = false
                try {
                    assertCapacity([{ meta: { ...a.meta, path: 'new-501.mp4' } }])
                } catch (e) {
                    rejected = e.message.includes('500')
                }
                assertCapacity([a])
                clearTimeout(draftTimer)
                return rejected
            })
            assert(large)
            await pg.waitForFunction(() => document.querySelector('#binGrid [data-binx="1"] .poster'))
            assert.equal(await pg.locator('#binGrid [data-binx="499"] .poster').count(), 0)
            await pg.evaluate(() => {
                el('binGrid').scrollTop = el('binGrid').scrollHeight
            })
            await pg.waitForFunction(() => document.querySelector('#binGrid [data-binx="499"] .poster'))
            const posters = logs.filter((action) => action === 'poster').length
            assert(posters >= 2 && posters < 65, 'Only visible or neighboring items need decoding')
            await pg.evaluate(() => {
                for (const item of P.bin.splice(1)) media.delete(item.source)
                paintLibrary()
            })
            const versions = await pg.evaluate(() => P.versions.length + 1)
            await click('[data-cmd="startPage"]')
            await click('#content [data-act="1"]')
            await pg.waitForFunction(() => !currentDoc() && !el('startPage').hidden)
            await click('#homeLanguage')
            await pg.waitForFunction(() => uiLanguage === 'en')
            await shot('home-en')
            assert.equal(await pg.innerText('h1'), 'AI color grading')
            // Drop media and script together. Do not show a project wizard or decode the script.
            const beforeDrop = logs.length
            const twoScripts = await pg.evaluate(async () => {
                try {
                    await acceptDrop([new File(['a'], 'a.txt'), new File(['b'], 'b.vtt')])
                } catch (error) {
                    return error.message
                }
                return ''
            })
            assert.match(twoScripts, /one script/)
            assert.equal(logs.length, beforeDrop)
            await pg.evaluate(() => {
                const media = new File(['video'], 'sample.mp4')
                const script = new File(['保留青色。{0}'], 'notes.srt')
                guarded(() => acceptDrop([media, script]))
            })
            await pg.waitForFunction(
                () => blankDoc && !projectFile && el('aiScript')?.value === '保留青色。{0}'
            )
            assert.equal(await pg.evaluate(() => blankDoc.script), '保留青色。{0}')
            assert.equal(logs.slice(beforeDrop).includes('createProject'), false)
            assert(
                await pg.evaluate(() => {
                    const script = el('aiScript')
                    return (
                        script.selectionStart === script.value.length &&
                        script.selectionEnd === script.value.length
                    )
                })
            )
            await pg.keyboard.insertText(' 保留反光。')
            assert.equal(await pg.inputValue('#aiScript'), '保留青色。{0} 保留反光。')
            await click('[data-method="local"]')
            copied = ''
            await act()
            await pg.waitForFunction(() => !el('modal').open && !dirty && !!projectFile)
            await pg.waitForFunction(() => !el('toast').hidden && el('toast').innerText.includes('Copied'))
            assert(
                copied.includes('--lang en') &&
                    copied.includes('保留青色。{0} 保留反光。') &&
                    copied.includes('versions')
            )
            assert(copied.includes('Prioritize color grading') && !copied.includes('调色优先'))
            // Start a fresh take, including linked audio and a second reverse window.
            run('new', videoName, 'reverse-start.jjp')
            const openTake = async (name) => {
                await pg.evaluate((data) => applyLoad(data), {
                    assets: [{ ...asset, url: 'https://media.jingjian.invalid/' + videoName }],
                    project: hydrate(read(name)),
                    mode: 'project',
                    projectFile: file(name),
                    recent: [],
                    luts: {},
                })
                await pg.waitForFunction(() => P && video?.readyState >= 2 && !video.seeking && !updateQueue)
            }
            await openTake('reverse-start.jjp')
            if (await pg.evaluate(() => uiLanguage === 'en')) await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'zh')
            await pg.setViewportSize({ width: 1320, height: 840 })
            await click('[data-tab="cut"]')
            await click('[data-direction="back"]')
            await click('[data-speed="0.5"]')
            await pg.waitForFunction(() => !video.seeking && !updateQueue)
            assert.deepEqual(
                await pg.evaluate(() => [
                    edit().reverse,
                    edit().speed,
                    total(),
                    P.versions[0].original,
                    item().manual.includes('edit.reverse'),
                    item().manual.includes('edit.speed'),
                    Math.round(sourceTime() * 24),
                ]),
                [true, 0.5, 12, true, true, true, 143]
            )
            await shot('reverse-zh')
            await pg.evaluate(() => go(2))
            assert.equal(await pg.evaluate(() => Math.round(sourceTime() * 24)), 119)
            await pg.evaluate(() => nextFrame(1))
            assert.equal(await pg.evaluate(() => Math.round(sourceTime() * 24)), 118)
            await pg.evaluate(() => go(2))
            write('reverse-save.jjp', await pg.evaluate(() => payload()))
            const reopened = JSON.parse(run('brief', 'reverse-save.jjp'))
            assert.equal(reopened.clips[0].state.edit.reverse, true)
            assert.equal(reopened.duration, 12)
            await openTake('reverse-save.jjp')
            assert.equal(await pg.evaluate(() => current), 2)
            await pg.evaluate(() => {
                P.markers.push({ clipId: item().id, time: sourceTime(), text: 'in shot', done: false })
                go(6)
                splitClip()
            })
            assert.deepEqual(
                await pg.evaluate(() =>
                    P.clips.map((z) => [z.state.edit.start, z.state.edit.end, z.state.edit.reverse])
                ),
                [
                    [3, 6, true],
                    [0, 3, true],
                ]
            )
            assert.equal(await pg.evaluate(() => Math.round(markerTime(P.markers[0]) * 1000)), 2000)
            await pg.evaluate(() => undo())
            assert.equal(await pg.evaluate(() => P.clips.length), 1)
            await pg.evaluate(() => {
                go(2)
                setTrim(true)
            })
            assert.deepEqual(await pg.evaluate(() => [edit().start, edit().end, total()]), [0, 5, 10])
            await pg.evaluate(() => {
                undo()
                go(8)
                setTrim(false)
            })
            assert.deepEqual(await pg.evaluate(() => [edit().start, edit().end, total()]), [2, 6, 8])
            await pg.evaluate(() => {
                undo()
                go(0)
                detach()
            })
            assert.deepEqual(await pg.evaluate(() => [sound().reverse, sound().speed, item().linked]), [
                true,
                0.5,
                false,
            ])
            await pg.evaluate(() => {
                go(2)
                splitClip()
            })
            assert.deepEqual(
                await pg.evaluate(() => P.sounds.map((s) => [s.start, s.end, s.at, s.reverse])),
                [
                    [5, 6, 0, true],
                    [0, 5, 2, true],
                ]
            )
            await pg.evaluate(() => {
                undo()
                go(0)
                return togglePlay()
            })
            await pg.waitForFunction(() => playing && video?.jjWindow && current > 0.1 && voices.size === 1)
            assert(await pg.evaluate(() => [...voices.values()][0].src.endsWith('.m4a')))
            // More simultaneous reversed tracks than the idle cache can keep.
            // No track may be evicted while another one is still buffering.
            await pg.evaluate(() => {
                go(0)
                const src = P.sounds[0]
                P.sounds = Array.from({ length: 10 }, (_, i) => ({
                    ...src,
                    id: iid(),
                    start: i / 10,
                    volume: 5,
                }))
                return togglePlay()
            })
            await pg.waitForFunction(() => playing && current > 0.1 && voices.size === 10 && !reverseWait)
            await pg.evaluate(() => pause())
            assert(await pg.evaluate(() => reverseWindows.size <= 8))
            await openTake('reverse-save.jjp')
            await pg.evaluate(() => {
                go(7.5)
                return togglePlay()
            })
            await pg.waitForFunction(() => playing && video?.jjWindow?.skipped === 4 && current > 8.15)
            assert(await pg.evaluate(() => video.playbackRate === 0.5 && sourceTime() < 2))
            await pg.evaluate(() => {
                pause()
                go(11.75)
                return togglePlay()
            })
            await pg.waitForFunction(() => !playing && Math.abs(current - total()) < 0.005)
            await click('[data-tab="cut"]')
            await click('[data-cmd="resetRate"]')
            assert.deepEqual(await pg.evaluate(() => [edit().speed, edit().reverse, total(), current]), [
                1,
                false,
                6,
                0,
            ])
            await click('#editLanguage')
            await pg.waitForFunction(() => uiLanguage === 'en')
            await click('[data-direction="back"]')
            await click('[data-speed="0.25"]')
            assert.equal(await pg.evaluate(() => total()), 24)
            assert.equal(await pg.innerText('[data-direction="back"]'), 'Reverse')
            await shot('reverse-en')
            assert.deepEqual(errors, [])
            console.log(
                'PASS-UI',
                JSON.stringify({
                    commands: logs.length,
                    posters,
                    versions,
                })
            )
        } catch (e) {
            console.error(
                'UI failure',
                errors.slice(0, 4),
                logs.slice(-15),
                await pg.evaluate(() => el('content')?.innerText?.slice(-500))
            )
            await shot('failure')
            throw e
        }
    } finally {
        await browser.close()
    }
}
main().catch((e) => {
    console.error(e)
    process.exitCode = 1
})
