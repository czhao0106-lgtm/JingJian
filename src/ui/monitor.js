'use strict'
const screenEl = el('screen'),
  surface = el('surface'),
  overlay = el('overlay')
let gl,
  program,
  rendererReady = false,
  video = null,
  texSource,
  locations = {},
  samplers = [],
  maskTextures = [],
  updateQueue = false,
  requestCounter = 0,
  loadedKeys = [],
  lastScope = -Infinity
let latestLook = null,
  frameHandle = 0,
  decodedVideo = null,
  uploadedTime = -1,
  needsTexture = true
const cubeCache = new Map(),
  maskCache = new Map(),
  rgbCanvas = document.createElement('canvas'),
  data2D = rgbCanvas.getContext('2d', { willReadFrequently: true })
function shaderSource() {
  let names = '',
    layers = ''
  for (let i = 0; i < 6; i++) {
    names += `uniform highp sampler3D cube${i + 1}; uniform sampler2D mask${i}; uniform vec4 local${i}; uniform float n${i + 1};\n`
    layers += `if(layerCount>${i}){
  vec2 mq=uv-local${i}.xy;
  float v=abs(mq.x-.5)>.5||abs(mq.y-.5)>.5?0.:texture(mask${i},mq).r;
  if(local${i}.w>.5)v=1.-v;
  if(inspect==${i})vInspect=v;
  lin=mix(lin,texture(cube${i + 1},(lin*(n${i + 1}-1.)+.5)/n${i + 1}).rgb,v*local${i}.z);
 }\n`
  }
  return `#version 300 es
 precision highp float;
 in vec2 coord;
 out vec4 result;
 uniform sampler2D original;uniform highp sampler3D cube0;
 uniform highp sampler3D cube7;uniform float n7;uniform int applyLook;
 uniform float n0;uniform vec3 xx;uniform vec3 yy;uniform int layerCount;
 uniform int inspect;uniform int showMask;uniform float split;
 ${names}
 void main(){
  vec2 uv=vec2(dot(xx,vec3(coord,1.)),dot(yy,vec3(coord,1.)));
  if(uv.x<0.||uv.y<0.||uv.x>=1.||uv.y>=1.){result=vec4(0.,0.,0.,1.);return;}
  vec3 c=texture(original,uv).rgb;
  vec3 lin=texture(cube0,(c*(n0-1.)+.5)/n0).rgb;
  float vInspect=0.;
  ${layers}
  if(applyLook==1)lin=texture(cube7,(lin*(n7-1.)+.5)/n7).rgb;
  if(showMask==2&&inspect>=0){result=vec4(vec3(vInspect),1.);return;}
  vec3 col=coord.x<split?c:lin;
  if(showMask==1&&inspect>=0)col=mix(col,vec3(1.,.23,.26),vInspect*.52);
  result=vec4(col,1.);
 }`
}
function initRenderer() {
  gl = screenEl.getContext('webgl2', {
    alpha: false,
    antialias: false,
    preserveDrawingBuffer: true,
    depth: false,
    powerPreference: 'high-performance',
  })
  if (!gl) throw new Error(tx('当前窗口无法使用 WebGL 2。请确认本机显卡驱动并重新启动应用。'))
  function compile(kind, source) {
    const shader = gl.createShader(kind)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    return shader
  }
  program = gl.createProgram()
  gl.attachShader(
    program,
    compile(
      gl.VERTEX_SHADER,
      `#version 300 es
 out vec2 coord;
 void main(){
 vec2 xy=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 coord=vec2(xy.x,1.-xy.y);
 gl_Position=vec4(xy*2.-1.,0.,1.);
 }`
    )
  )
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, shaderSource()))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  locations = {}
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  function tex(unit, name, dim) {
    gl.activeTexture(gl.TEXTURE0 + unit)
    let t = gl.createTexture()
    gl.bindTexture(dim, t)
    gl.texParameteri(dim, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(dim, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    for (const key of [
      gl.TEXTURE_WRAP_S,
      gl.TEXTURE_WRAP_T,
      ...(dim === gl.TEXTURE_3D ? [gl.TEXTURE_WRAP_R] : []),
    ])
      gl.texParameteri(dim, key, gl.CLAMP_TO_EDGE)
    gl.uniform1i(loc(name), unit)
    return t
  }
  texSource = tex(0, 'original', gl.TEXTURE_2D)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  let identity = []
  for (let b = 0; b < 2; b++)
    for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) identity.push(r, g, b, 1)
  for (let i = 0; i < 8; i++) {
    samplers[i] = tex(i === 7 ? 14 : i + 1, 'cube' + i, gl.TEXTURE_3D)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, 2, 2, 2, 0, gl.RGBA, gl.FLOAT, new Float32Array(identity))
    gl.uniform1f(loc('n' + i), 2)
  }
  for (let i = 0; i < 6; i++) {
    maskTextures[i] = tex(i + 8, 'mask' + i, gl.TEXTURE_2D)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1))
  }
  maskPass = maskFbo = null
  maskSizes = []
  rendererReady = true
  loadedKeys = []
  needsTexture = true
  decodedVideo = null
}
function loc(name) {
  return locations[name] ?? (locations[name] = gl.getUniformLocation(program, name))
}
function bytes64(x) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(x)
  const s = atob(x),
    a = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i)
  return a
}
function memo(map, key, create, max) {
  if (map.has(key)) {
    let v = map.get(key)
    map.delete(key)
    map.set(key, v)
    return v
  }
  const value = create().catch((e) => {
    map.delete(key)
    throw e
  })
  if (map.size >= max) map.delete(map.keys().next().value)
  map.set(key, value)
  return value
}
function gradeTexture(g) {
  const key = JSON.stringify(g)
  return memo(
    cubeCache,
    key,
    async () => {
      const { n, data } = await rpc('grid', { grade: g })
      const values = new Uint16Array(bytes64(data).buffer),
        floats = new Float32Array(n * n * n * 4)
      for (let i = 0, j = 0; i < values.length; i += 3, j += 4) {
        floats[j] = values[i] / 65535
        floats[j + 1] = values[i + 1] / 65535
        floats[j + 2] = values[i + 2] / 65535
        floats[j + 3] = 1
      }
      return { n, floats, key }
    },
    42
  )
}
function maskTexture(r, c) {
  let z = Math.min(1, 1120 / Math.max(c.width, c.height)),
    w = Math.max(2, Math.round(c.width * z)),
    h = Math.max(2, Math.round(c.height * z))
  let key = JSON.stringify([r.points, r.feather, w, h])
  return memo(
    maskCache,
    key,
    async () => {
      const out = await rpc('mask', { w, h, region: { points: r.points, feather: r.feather } })
      return { w, h, bytes: bytes64(out.data), key }
    },
    26
  )
}
function updateLook() {
  if (!P || !rendererReady) return
  latestLook = {
    entry: item().id,
    look: clone(effectiveLook() ?? null),
    state: clone(state()),
    c: clip(),
    request: ++requestCounter,
  }
  if (updateQueue) return
  updateQueue = true
  ;(async () => {
    try {
      while (latestLook) {
        const job = latestLook
        latestLook = null
        const layers = job.state.regions
        const [cubes, masks, finalGrade] = await Promise.all([
          Promise.all([job.state.grade, ...layers.map((r) => r.grade)].map(gradeTexture)),
          Promise.all(layers.map((r) => (keyed(r) ? {} : maskTexture(r, job.c)))),
          job.look?.intensity > 0 ? gradeTexture(job.look) : null,
        ])
        if (!P || job.entry !== item().id || !rendererReady) continue
        gl.uniform1i(loc('applyLook'), finalGrade ? 1 : 0)
        if (finalGrade) cubes[7] = finalGrade
        for (let j = 0; j < cubes.length; j++) {
          if (!cubes[j]) continue
          let { key, n, floats } = cubes[j]
          if (loadedKeys[j] === key) continue
          gl.activeTexture(j === 7 ? gl.TEXTURE0 + 14 : gl.TEXTURE1 + j)
          gl.bindTexture(gl.TEXTURE_3D, samplers[j])
          gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, floats)
          gl.uniform1f(loc('n' + j), n)
          loadedKeys[j] = key
        }
        masks.forEach(({ key, w, h, bytes }, i) => {
          if (!key || loadedKeys[8 + i] === key) return
          maskSizes[i] = ''
          gl.activeTexture(gl.TEXTURE0 + 8 + i)
          gl.bindTexture(gl.TEXTURE_2D, maskTextures[i])
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, bytes)
          loadedKeys[8 + i] = key
        })
        draw()
      }
    } catch (e) {
      fail(e)
    } finally {
      updateQueue = false
    }
  })()
}
function outputSize() {
  if (!P) return [16, 9]
  let a = P.clips[0],
    e = a.state.edit,
    [w, h] = e.turn % 2 ? [a.height, a.width] : [a.width, a.height]
  if (e.canvas.startsWith('custom:')) return e.canvas.split(':').slice(1).map(Number)
  if (e.canvas !== 'source') {
    const [rw, rh] = e.canvas.split(':').map(Number),
      k = rw / rh
    let edge = Math.max(w, h)
    w = k >= 1 ? edge : edge * k
    h = k >= 1 ? edge / k : edge
  }
  const scale = Math.min(1, 8192 / Math.max(w, h))
  return [w, h].map((v) => Math.max(2, Math.round((v * scale) / 2) * 2))
}
function atPose(position = sourceProgress()) {
  const e = edit()
  if (!e.motion) return e.first
  let f = position
  if (e.ease !== 'linear') f = f * f * (3 - 2 * f)
  const p = {}
  for (const k of ['x', 'y', 'angle', 'zoom']) p[k] = e.first[k] + (e.last[k] - e.first[k]) * f
  return p
}
function geometry() {
  const c = clip(),
    e = edit(),
    p = atPose(),
    [w, h] = outputSize(),
    a = ((e.turn * 90 + p.angle) * Math.PI) / 180,
    side = e.turn % 2
  const sx = w / (side ? c.height : c.width),
    sy = h / (side ? c.width : c.height),
    s = ((e.fit ? Math.min(sx, sy) : Math.max(sx, sy)) * p.zoom) / 100
  const mx = (side ? e.flipY : e.flipX) ? -1 : 1,
    my = (side ? e.flipX : e.flipY) ? -1 : 1
  let A = (((Math.cos(a) / s) * mx) / c.width) * w,
    B = (((Math.sin(a) / s) * mx) / c.width) * h,
    D = (((-Math.sin(a) / s) * my) / c.height) * w,
    E = (((Math.cos(a) / s) * my) / c.height) * h
  let x = 0.5 + p.x * 0.01,
    y = 0.5 + p.y * 0.01,
    C = 0.5 - A * x - B * y,
    F = 0.5 - D * x - E * y,
    det = A * E - B * D
  return {
    x: [A, B, C],
    y: [D, E, F],
    uv: (u, v) => [u * A + v * B + C, u * D + v * E + F],
    xy: (u, v) => [((u - C) * E - (v - F) * B) / det, ((v - F) * A - (u - C) * D) / det],
  }
}
function stageSize() {
  let [w, h] = outputSize(),
    stage = el('stage')
  let f = Math.max(0.01, Math.min((stage.clientWidth - 26) / w, (stage.clientHeight - 20) / h))
  const cw = Math.max(2, Math.round(w * f)),
    ch = Math.max(2, Math.round(h * f))
  surface.style.width = cw + 'px'
  surface.style.height = ch + 'px'
  let d = Math.min(devicePixelRatio, 1920 / Math.max(cw, ch), 2)
  let vw = Math.round(cw * d),
    vh = Math.round(ch * d)
  if (screenEl.width !== vw || screenEl.height !== vh) {
    screenEl.width = vw
    screenEl.height = vh
  }
  overlay.setAttribute('viewBox', `0 0 ${cw} ${ch}`)
  draw()
}
function requestDraw() {
  if (!frameHandle)
    frameHandle = requestAnimationFrame(() => {
      frameHandle = 0
      draw()
    })
}
function draw() {
  if (!P || !rendererReady) return
  const c = clip()
  if (!c) return
  if (!asset(item().source)?.url && !video?.jjWindow) {
    gl.clearColor(0.04, 0.04, 0.05, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    overlay.replaceChildren()
    return
  }
  if (
    video &&
    video.readyState >= 2 &&
    !video.seeking &&
    (needsTexture || video !== decodedVideo || video.currentTime !== uploadedTime)
  ) {
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texSource)
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
    } catch (e) {
      console.warn(e)
      return
    }
    needsTexture = false
    decodedVideo = video
    uploadedTime = video.currentTime
  }
  const geom = geometry()
  gl.viewport(0, 0, screenEl.width, screenEl.height)
  gl.uniform3fv(loc('xx'), geom.x)
  gl.uniform3fv(loc('yy'), geom.y)
  gl.uniform1f(loc('split'), monitorMode === 'original' ? 1 : monitorMode === 'split' ? splitAt : 0)
  const layers = state().regions
  gl.uniform1i(loc('layerCount'), layers.length)
  gl.uniform1i(loc('inspect'), activeRegion)
  gl.uniform1i(
    loc('showMask'),
    tab === 'area' && region() ? (regionView === 'tint' ? 1 : regionView === 'matte' ? 2 : 0) : 0
  )
  const f = sourceProgress()
  const now = sourceTime()
  layers.forEach((r, i) => {
    const moving = keyed(r),
      pose = moving ? maskAt(r, now) : r
    if (moving) animateMask(i, pose, c)
    gl.uniform4f(
      loc('local' + i),
      moving ? 0 : r.dx * 0.01 * f,
      moving ? 0 : r.dy * 0.01 * f,
      r.enabled ? pose.opacity * 0.01 : 0,
      r.invert ? 1 : 0
    )
  })
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  paintOverlay()
  syncKeyUI()
  if (performance.now() - lastScope > (playing ? 115 : 30)) {
    lastScope = performance.now()
    paintScope()
  } else if (!playing) {
    clearTimeout(draw.scopeTimer)
    draw.scopeTimer = setTimeout(paintScope, 52)
  }
}
function paintScope() {
  if (!P || !scopeOpen || el('scopes').hidden) return
  const canv = el('scope'),
    ctx = canv.getContext('2d'),
    w = canv.width,
    h = canv.height
  ctx.fillStyle = '#121416'
  ctx.fillRect(0, 0, w, h)
  ctx.lineWidth = 1
  ctx.strokeStyle = '#2b3034'
  ctx.beginPath()
  for (let i = 1; i < 4; i++) {
    ctx.moveTo((i * w) / 4, 0)
    ctx.lineTo((i * w) / 4, h)
    ctx.moveTo(0, (i * h) / 4)
    ctx.lineTo(w, (i * h) / 4)
  }
  ctx.stroke()
  const cols = ['#fb716e', '#62dd95', '#769cfe']
  const sw = scopeMode === 'hist' ? 220 : 304,
    sh = 130
  if (rgbCanvas.width !== sw || rgbCanvas.height !== sh) {
    rgbCanvas.width = sw
    rgbCanvas.height = sh
  }
  data2D.drawImage(screenEl, 0, 0, sw, sh)
  const pix = data2D.getImageData(0, 0, sw, sh).data
  if (scopeMode === 'hist') {
    let bins = Array.from({ length: 3 }, () => new Float32Array(256))
    for (let i = 0; i < pix.length; i += 4) {
      for (let k = 0; k < 3; k++) bins[k][pix[i + k]]++
    }
    const top = Math.max(20, ...bins.map((a) => Math.max(...a.slice(2, 254))))
    ctx.globalCompositeOperation = 'screen'
    bins.forEach((bin, k) => {
      ctx.beginPath()
      ctx.moveTo(0, h)
      for (let j = 0; j < 256; j++) {
        const n = (bin[Math.max(0, j - 1)] + 2 * bin[j] + bin[Math.min(255, j + 1)]) / 4
        ctx.lineTo((w * j) / 255, Math.max(4, h - 7 - (h - 16) * Math.pow(n / top, 0.62)))
      }
      ctx.lineTo(w, h)
      ctx.closePath()
      ctx.fillStyle = cols[k] + '64'
      ctx.fill()
      ctx.strokeStyle = cols[k] + 'da'
      ctx.lineWidth = 2
      ctx.stroke()
    })
    ctx.globalCompositeOperation = 'source-over'
  } else if (scopeMode === 'wave') {
    const d = ctx.getImageData(0, 0, w, h)
    for (let i = 0; i < pix.length; i += 4) {
      const x = Math.floor((((i / 4) % sw) / sw) * (w - 2)),
        l = 0.2126 * pix[i] + 0.7152 * pix[i + 1] + 0.0722 * pix[i + 2],
        y = clamp(Math.round((1 - l / 255) * (h - 4)) + 1, 0, h - 2)
      for (const off of [0, 1, w, w + 1]) {
        let p = (y * w + x + off) * 4
        d.data[p] += 16
        d.data[p + 1] += 27
        d.data[p + 2] += 23
      }
    }
    ctx.putImageData(d, 0, 0)
  } else {
    ctx.save()
    ctx.translate(w / 2, h / 2)
    ctx.strokeStyle = '#465056'
    ctx.lineWidth = 1.5
    for (const r of [h * 0.24, h * 0.47]) {
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, 2 * Math.PI)
      ctx.stroke()
    }
    ctx.fillStyle = '#83ebc52c'
    for (let i = 0; i < pix.length; i += 4) {
      let l = 0.2126 * pix[i] + 0.7152 * pix[i + 1] + 0.0722 * pix[i + 2]
      ctx.fillRect(((pix[i + 2] - l) * h) / 405, ((l - pix[i]) * h) / 405, 2, 2)
    }
    ctx.restore()
  }
}
function setMode(mode) {
  monitorMode = mode
  $$('#compare button').forEach((b) => markSelected(b, b.dataset.mode === mode))
  let split = mode === 'split' && P
  el('wipe').hidden = !split
  el('leftTag').hidden = !split || splitAt < 0.14
  el('rightTag').hidden = !split || splitAt > 0.83
  el('wipe').style.left = splitAt * 100 + '%'
  el('wipe').setAttribute('aria-valuenow', Math.round(splitAt * 100))
  draw()
}
el('wipe').onpointerdown = (e) => {
  e.stopPropagation()
  e.preventDefault()
  const rc = surface.getBoundingClientRect()
  function move(ev) {
    splitAt = clamp((ev.clientX - rc.left) / rc.width, 0.02, 0.98)
    setMode('split')
  }
  move(e)
  pointerSession(e, move)
}
el('wipe').onkeydown = (e) => {
  if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.stopPropagation()
    e.preventDefault()
    splitAt = clamp(splitAt + (e.key === 'ArrowLeft' ? -0.02 : 0.02), 0.02, 0.98)
    setMode('split')
  }
}
screenEl.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  pause()
  rendererReady = false
  toast(tx('监看器正在重新连接显卡'))
})
screenEl.addEventListener('webglcontextrestored', () => {
  initRenderer()
  updateLook()
  requestDraw()
})
new ResizeObserver(() => {
  stageSize()
  if (P) paintTracks()
}).observe(el('stage'))
