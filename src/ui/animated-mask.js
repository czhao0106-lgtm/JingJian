'use strict'
// Rasterize the same isotropic signed-distance falloff as JJMask directly into
// R8 textures. No full-frame mask needs to cross the host bridge during motion.
let maskPass = null,
  maskFbo = null,
  maskUniforms = {},
  maskSizes = []
function makeMaskPass() {
  maskPass = gl.createProgram()
  function add(kind, src) {
    const s = gl.createShader(kind)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
    gl.attachShader(maskPass, s)
    gl.deleteShader(s)
  }
  add(
    gl.VERTEX_SHADER,
    `#version 300 es
 void main(){
  vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(p*2.-1.,0.,1.);
 }`
  )
  add(
    gl.FRAGMENT_SHADER,
    `#version 300 es
 precision highp float;
 uniform int len;
 uniform vec2 pts[256];
 uniform float radius;
 out vec4 value;
 void main(){
   vec2 p=gl_FragCoord.xy;
   float d=radius*radius;
   bool inside=false;
   vec2 a=pts[len-1];
   for(int i=0;i<256;i++){
     if(i>=len)break;
     vec2 b=pts[i],dir=b-a;
     if((a.y>p.y)!=(b.y>p.y)){
       if(a.x+(p.y-a.y)*dir.x/dir.y<p.x)inside=!inside;
     }
     vec2 rel=p-a;
     vec2 q=rel-dir*clamp(dot(rel,dir)/max(dot(dir,dir),1.e-9),0.,1.);
     d=min(d,dot(q,q));a=b;
   }
   float f=.5+(inside?.5:-.5)*sqrt(d)/radius;
   value=vec4(f*f*(3.-2.*f),0.,0.,1.);
 }`
  )
  gl.linkProgram(maskPass)
  if (!gl.getProgramParameter(maskPass, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(maskPass))
  maskFbo = gl.createFramebuffer()
  for (const name of ['pts[0]', 'len', 'radius']) maskUniforms[name] = gl.getUniformLocation(maskPass, name)
}
function animateMask(i, r, c) {
  const maxEdge = playing && r.points.length > 72 ? 800 : 1280
  let s = Math.min(1, maxEdge / Math.max(c.width, c.height)),
    w = Math.max(2, Math.round(c.width * s)),
    h = Math.max(2, Math.round(c.height * s))
  const signature = 'dynamic' + JSON.stringify([r.points, r.feather, w, h])
  if (loadedKeys[8 + i] === signature) return
  if (!maskPass) makeMaskPass()
  const radius = Math.max(0.65, r.feather * 0.01 * Math.min(w, h))
  const [l, t, x, y] = bounds(r.points)
  const x0 = clamp(Math.floor(l * w - radius), 0, w),
    x1 = clamp(Math.ceil(x * w + radius), 0, w)
  const y0 = clamp(Math.floor(t * h - radius), 0, h),
    y1 = clamp(Math.ceil(y * h + radius), 0, h)
  gl.activeTexture(gl.TEXTURE0 + 8 + i)
  gl.bindTexture(gl.TEXTURE_2D, maskTextures[i])
  if (maskSizes[i] !== w + 'x' + h) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null)
    maskSizes[i] = w + 'x' + h
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, maskFbo)
  try {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, maskTextures[i], 0)
    gl.viewport(0, 0, w, h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.SCISSOR_TEST)
    gl.scissor(x0, y0, x1 - x0, y1 - y0)
    gl.useProgram(maskPass)
    gl.uniform1i(maskUniforms.len, r.points.length)
    gl.uniform2fv(maskUniforms['pts[0]'], new Float32Array(r.points.flatMap(([u, v]) => [u * w, v * h])))
    gl.uniform1f(maskUniforms.radius, radius)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    loadedKeys[8 + i] = signature
  } finally {
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(program)
    gl.viewport(0, 0, screenEl.width, screenEl.height)
  }
}
