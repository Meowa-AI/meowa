"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[8478],{

/***/ 8478
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   turbulentDisplace: () => (/* binding */ turbulentDisplace)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_4z6pt3ka_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(6279);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/turbulent-displace/index.ts


// src/turbulent-displace/shader.ts
var TURBULENT_DISPLACE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform float uAmount;
uniform float uSize;
uniform vec2 uOffset;
uniform float uComplexity;
uniform float uEvolution;
uniform bool uCycleEvolution;
uniform float uCycle;
uniform uint uSeed;
uniform int uDisplacement;
uniform int uPinning;
const int uNoiseType = 2;

${_index_4z6pt3ka_mjs__WEBPACK_IMPORTED_MODULE_1__/* .VALUE_NOISE_SHADER */ .t}

float noiseLayer(vec2 p, float z, uint seed) {
  if (!uCycleEvolution) return valueNoise(vec3(p, uEvolution + z), seed);
  float t = mod(uEvolution, uCycle);
  // Zero blend derivatives at the seam keep the looping motion smooth.
  float weight = smoothstep(0.0, 1.0, t / uCycle);
  return mix(valueNoise(vec3(p, t + z), seed), valueNoise(vec3(p, t - uCycle + z), seed), weight);
}

float turbulence(vec2 p, uint channel) {
  float sum = 0.0;
  float norm = 0.0;
  float amplitude = 1.0;
  float frequency = 1.0;
  float falloff = uDisplacement >= 3 && uDisplacement <= 5 ? 0.3 : 0.5;
  for (int octave = 0; octave < 10; octave++) {
    float weight = clamp(uComplexity - float(octave), 0.0, 1.0);
    if (weight == 0.0) break;
    uint seed = (uSeed ^ 0x7d15u) + channel + uint(octave) * 101u;
    sum += noiseLayer(p * frequency, float(octave) * 5.17, seed) * amplitude * weight;
    norm += amplitude * weight;
    amplitude *= falloff;
    frequency *= 2.0;
  }
  return sum / norm - 0.5;
}

vec4 readPixel(ivec2 p) {
  if (any(lessThan(p, ivec2(0))) || any(greaterThanEqual(p, ivec2(uResolution)))) return vec4(0.0);
  return texelFetch(uSource, ivec2(p.x, int(uResolution.y) - 1 - p.y), 0);
}

vec4 sampleSource(vec2 p) {
  // Bilinear interpolation with transparent samples outside the source, so
  // warped alpha edges do not smear the outermost pixel across the canvas.
  ivec2 base = ivec2(floor(p - 0.5));
  vec2 t = fract(p - 0.5);
  return mix(mix(readPixel(base), readPixel(base + ivec2(1,0)), t.x),
    mix(readPixel(base + ivec2(0,1)), readPixel(base + ivec2(1,1)), t.x), t.y);
}

void main() {
  if (uAmount == 0.0) {
    fragColor = texture(uSource, vUv);
    return;
  }
  vec2 pixel = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
  vec2 elementPixel = pixel - uContentRect.xy;
  vec2 p = (elementPixel - uOffset * uContentRect.zw) / uSize;
  vec2 displacement;
  if (uDisplacement == 1 || uDisplacement == 2 || uDisplacement == 4 || uDisplacement == 5) {
    float epsilon = 0.05;
    vec2 gradient = vec2(
      turbulence(p + vec2(epsilon,0), 0u) - turbulence(p - vec2(epsilon,0), 0u),
      turbulence(p + vec2(0,epsilon), 0u) - turbulence(p - vec2(0,epsilon), 0u)
    ) / (2.0 * epsilon);
    displacement = (uDisplacement == 1 || uDisplacement == 4) ? gradient : vec2(-gradient.y, gradient.x);
    displacement *= uAmount * 0.25;
  } else if (uDisplacement == 6) {
    displacement = vec2(0.0, turbulence(p, 17u) * uAmount);
  } else if (uDisplacement == 7) {
    displacement = vec2(turbulence(p, 0u) * uAmount, 0.0);
  } else if (uDisplacement == 8) {
    displacement = vec2(turbulence(p, 0u) * uAmount);
  } else {
    displacement = vec2(turbulence(p, 0u), turbulence(p, 17u)) * uAmount;
  }
  bool locked = uPinning >= 8;
  int pin = locked ? uPinning - 7 : uPinning;
  float edge = max(1.0, min(uContentRect.z, uContentRect.w) * (locked ? 0.25 : 0.1));
  vec2 nearEdge = clamp((elementPixel - 0.5) / edge, 0.0, 1.0);
  vec2 farEdge = clamp((uContentRect.zw - 0.5 - elementPixel) / edge, 0.0, 1.0);
  float horizontal = min(nearEdge.x, farEdge.x);
  float vertical = min(nearEdge.y, farEdge.y);
  float weight = 1.0;
  if (pin == 1) weight = min(horizontal, vertical);
  if (pin == 2) weight = vertical;
  if (pin == 3) weight = horizontal;
  if (pin == 4) weight = nearEdge.x;
  if (pin == 5) weight = nearEdge.y;
  if (pin == 6) weight = farEdge.x;
  if (pin == 7) weight = farEdge.y;
  vec2 sourcePixel = pixel + displacement * weight;
  if (locked) sourcePixel = clamp(sourcePixel, vec2(0.5), uResolution - 0.5);
  fragColor = sampleSource(sourcePixel);
}
`;

// src/turbulent-displace/webgpu-shader.ts
var TURBULENT_DISPLACE_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;

struct Params { size: vec2f, offset: vec2f, amount: f32, scale: f32, complexity: f32, evolution: f32, cycle: f32, seed: u32, displacement: f32, pinning: f32, cycleEvolution: f32, }
fn noiseType() -> i32 { return 2; }
${_index_4z6pt3ka_mjs__WEBPACK_IMPORTED_MODULE_1__/* .VALUE_NOISE_WEBGPU_SHADER */ .I}
fn noiseLayer(p: vec2f,z: f32,seed: u32) -> f32 {
  if(params.cycleEvolution==0.0) { return valueNoise(vec3f(p,params.evolution+z),seed); }
  let t=params.evolution-floor(params.evolution/params.cycle)*params.cycle;
  let weight=smoothstep(0.0,1.0,t/params.cycle);
  return mix(valueNoise(vec3f(p,t+z),seed),valueNoise(vec3f(p,t-params.cycle+z),seed),weight);
}
fn turbulence(p: vec2f,channel: u32) -> f32 {
  var sum=0.0; var norm=0.0; var amplitude=1.0; var frequency=1.0;
  let falloff=select(0.5,0.3,params.displacement>=3.0 && params.displacement<=5.0);
  for(var octave=0;octave<10;octave++) {
    let weight=clamp(params.complexity-f32(octave),0.0,1.0);
    if(weight==0.0) { break; }
    let seed=(params.seed ^ 0x7d15u)+channel+u32(octave)*101u;
    sum += noiseLayer(p*frequency,f32(octave)*5.17,seed)*amplitude*weight;
    norm += amplitude*weight; amplitude *= falloff; frequency *= 2.0;
  }
  return sum/norm-0.5;
}
fn readPixel(p: vec2i) -> vec4f {
  if(any(p<vec2i(0)) || any(p>=vec2i(params.size))) { return vec4f(0); }
  let sourceSize=vec2i(textureDimensions(source));
  let sourcePixel=p+vec2i(0,sourceSize.y-i32(params.size.y));
  if(any(sourcePixel<vec2i(0)) || any(sourcePixel>=sourceSize)) { return vec4f(0); }
  return textureLoad(source,sourcePixel,0);
}
fn sampleSource(p: vec2f) -> vec4f {
  let base=vec2i(floor(p-vec2f(0.5))); let t=fract(p-vec2f(0.5));
  return mix(mix(readPixel(base),readPixel(base+vec2i(1,0)),t.x),mix(readPixel(base+vec2i(0,1)),readPixel(base+vec2i(1,1)),t.x),t.y);
}
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  if(params.amount==0.0) { return textureSampleLevel(source,sourceSampler,input.uv,0); }
  let pixel=input.position.xy;
  let elementPixel=pixel-effectGeometry.contentRect.xy;
  let p=(elementPixel-params.offset*effectGeometry.contentRect.zw)/params.scale;
  let mode=i32(params.displacement);
  var displacement: vec2f;
  if(mode==1 || mode==2 || mode==4 || mode==5) {
    let epsilon=0.05;
    let gradient=vec2f(turbulence(p+vec2f(epsilon,0),0u)-turbulence(p-vec2f(epsilon,0),0u),turbulence(p+vec2f(0,epsilon),0u)-turbulence(p-vec2f(0,epsilon),0u))/(2.0*epsilon);
    displacement=select(vec2f(-gradient.y,gradient.x),gradient,mode==1 || mode==4)*params.amount*0.25;
  } else if(mode==6) { displacement=vec2f(0,turbulence(p,17u)*params.amount); }
  else if(mode==7) { displacement=vec2f(turbulence(p,0u)*params.amount,0); }
  else if(mode==8) { displacement=vec2f(turbulence(p,0u)*params.amount); }
  else { displacement=vec2f(turbulence(p,0u),turbulence(p,17u))*params.amount; }
  let locked=params.pinning>=8.0;
  let pin=select(params.pinning,params.pinning-7.0,locked);
  let edge=max(1.0,min(effectGeometry.contentRect.z,effectGeometry.contentRect.w)*select(0.1,0.25,locked));
  let nearEdge=clamp((elementPixel-vec2f(0.5))/edge,vec2f(0),vec2f(1));
  let farEdge=clamp((effectGeometry.contentRect.zw-vec2f(0.5)-elementPixel)/edge,vec2f(0),vec2f(1));
  let horizontal=min(nearEdge.x,farEdge.x); let vertical=min(nearEdge.y,farEdge.y);
  var weight=1.0;
  if(pin==1.0) { weight=min(horizontal,vertical); }
  if(pin==2.0) { weight=vertical; } if(pin==3.0) { weight=horizontal; }
  if(pin==4.0) { weight=nearEdge.x; } if(pin==5.0) { weight=nearEdge.y; }
  if(pin==6.0) { weight=farEdge.x; } if(pin==7.0) { weight=farEdge.y; }
  var sourcePixel=pixel+displacement*weight;
  if(locked) { sourcePixel=clamp(sourcePixel,vec2f(0.5),params.size-vec2f(0.5)); }
  return sampleSource(sourcePixel);
}

`;

// src/turbulent-displace/index.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var DEFAULT_DISPLACEMENT = "turbulent";
var DEFAULT_AMOUNT = 50;
var DEFAULT_SIZE = 100;
var DEFAULT_OFFSET = [0.5, 0.5];
var DEFAULT_COMPLEXITY = 1;
var DEFAULT_EVOLUTION = 0;
var DEFAULT_CYCLE_EVOLUTION = false;
var DEFAULT_CYCLE = 1;
var DEFAULT_SEED = 0;
var DEFAULT_PINNING = "all";
var DISPLACEMENT_MODES = [
  "turbulent",
  "bulge",
  "twist",
  "turbulent-smoother",
  "bulge-smoother",
  "twist-smoother",
  "vertical",
  "horizontal",
  "cross"
];
var PINNING_MODES = [
  "none",
  "all",
  "horizontal",
  "vertical",
  "left",
  "top",
  "right",
  "bottom",
  "all-locked",
  "horizontal-locked",
  "vertical-locked",
  "left-locked",
  "top-locked",
  "right-locked",
  "bottom-locked"
];
var turbulentDisplaceSchema = {
  displacement: {
    type: "enum",
    variants: {
      turbulent: {},
      bulge: {},
      twist: {},
      "turbulent-smoother": {},
      "bulge-smoother": {},
      "twist-smoother": {},
      vertical: {},
      horizontal: {},
      cross: {}
    },
    default: DEFAULT_DISPLACEMENT,
    description: "Displacement"
  },
  amount: {
    type: "number",
    min: -200,
    max: 200,
    step: 1,
    default: DEFAULT_AMOUNT,
    description: "Amount",
    hiddenFromList: false
  },
  size: {
    type: "number",
    min: 1,
    max: 1000,
    step: 1,
    default: DEFAULT_SIZE,
    description: "Size",
    hiddenFromList: false
  },
  offset: {
    type: "uv-coordinate",
    step: 0.01,
    default: DEFAULT_OFFSET,
    description: "Offset"
  },
  complexity: {
    type: "number",
    min: 1,
    max: 10,
    step: 0.1,
    default: DEFAULT_COMPLEXITY,
    description: "Complexity",
    hiddenFromList: false
  },
  evolution: {
    type: "rotation-degrees",
    step: 1,
    default: DEFAULT_EVOLUTION,
    description: "Evolution"
  },
  cycleEvolution: {
    type: "boolean",
    default: DEFAULT_CYCLE_EVOLUTION,
    description: "Cycle evolution"
  },
  cycle: {
    type: "number",
    min: 1,
    max: 100,
    step: 1,
    integer: true,
    default: DEFAULT_CYCLE,
    description: "Cycle length",
    hiddenFromList: false
  },
  seed: {
    type: "number",
    min: 0,
    max: 4294967295,
    step: 1,
    integer: true,
    default: DEFAULT_SEED,
    description: "Seed",
    hiddenFromList: false
  },
  pinning: {
    type: "enum",
    variants: {
      none: {},
      all: {},
      horizontal: {},
      vertical: {},
      left: {},
      top: {},
      right: {},
      bottom: {},
      "all-locked": {},
      "horizontal-locked": {},
      "vertical-locked": {},
      "left-locked": {},
      "top-locked": {},
      "right-locked": {},
      "bottom-locked": {}
    },
    default: DEFAULT_PINNING,
    description: "Pinning"
  }
};
var resolve = (params) => ({
  displacement: params.displacement ?? DEFAULT_DISPLACEMENT,
  amount: params.amount ?? DEFAULT_AMOUNT,
  size: params.size ?? DEFAULT_SIZE,
  offset: params.offset ?? DEFAULT_OFFSET,
  complexity: params.complexity ?? DEFAULT_COMPLEXITY,
  evolution: params.evolution ?? DEFAULT_EVOLUTION,
  cycleEvolution: params.cycleEvolution ?? DEFAULT_CYCLE_EVOLUTION,
  cycle: params.cycle ?? DEFAULT_CYCLE,
  seed: params.seed ?? DEFAULT_SEED,
  pinning: params.pinning ?? DEFAULT_PINNING
});
var validateTurbulentDisplaceParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Turbulent displace");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.amount, "amount");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.size, "size");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.complexity, "complexity");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.evolution, "evolution");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalBoolean */ .fX)(params.cycleEvolution, "cycleEvolution");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.cycle, "cycle");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.seed, "seed");
  if (params.displacement !== undefined && !DISPLACEMENT_MODES.includes(params.displacement)) {
    throw new TypeError("Invalid displacement: " + JSON.stringify(params.displacement));
  }
  if (params.pinning !== undefined && !PINNING_MODES.includes(params.pinning)) {
    throw new TypeError("Invalid pinning: " + JSON.stringify(params.pinning));
  }
  if (params.offset !== undefined) {
    if (!Array.isArray(params.offset) || params.offset.length !== 2)
      throw new TypeError('"offset" must be a two-number tuple');
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.offset[0], "offset[0]");
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.offset[1], "offset[1]");
  }
  const r = resolve(params);
  if (r.size < 1)
    throw new TypeError('"size" must be at least 1');
  if (r.complexity < 1 || r.complexity > 10)
    throw new TypeError('"complexity" must be between 1 and 10');
  if (!Number.isInteger(r.cycle) || r.cycle < 1 || r.cycle > 65535)
    throw new TypeError('"cycle" must be an integer between 1 and 65535');
  if (!Number.isInteger(r.seed) || r.seed < 0 || r.seed > 4294967295)
    throw new TypeError('"seed" must be an unsigned 32-bit integer');
};
var VERTEX_SHADER = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;

void main() {
	vUv = aUv;
	gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var compileShader = (gl, type, source) => {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("Failed to create WebGL shader");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`TurbulentDisplace shader compile failed: ${log ?? "(no log)"}`);
  }
  return shader;
};
var linkProgram = (gl, vs, fs) => {
  const program = gl.createProgram();
  if (!program) {
    throw new Error("Failed to create WebGL program");
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`TurbulentDisplace program link failed: ${log ?? "(no log)"}`);
  }
  return program;
};
var setupTurbulentDisplace = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl) {
    throw createWebGL2ContextError("turbulent displace effect");
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, TURBULENT_DISPLACE_FRAGMENT_SHADER);
  const program = linkProgram(gl, vs, fs);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  const vao = gl.createVertexArray();
  if (!vao) {
    throw new Error("Failed to create WebGL vertex array");
  }
  gl.bindVertexArray(vao);
  const data = new Float32Array([
    -1,
    -1,
    0,
    0,
    1,
    -1,
    1,
    0,
    -1,
    1,
    0,
    1,
    1,
    1,
    1,
    1
  ]);
  const vbo = gl.createBuffer();
  if (!vbo) {
    throw new Error("Failed to create WebGL buffer");
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "aPos");
  const aUv = gl.getAttribLocation(program, "aUv");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(aUv);
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);
  gl.bindVertexArray(null);
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error("Failed to create WebGL texture");
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return {
    gl,
    program,
    vao,
    vbo,
    texture,
    uSource: gl.getUniformLocation(program, "uSource"),
    uContentRect: gl.getUniformLocation(program, "uContentRect"),
    uResolution: gl.getUniformLocation(program, "uResolution"),
    uDisplacement: gl.getUniformLocation(program, "uDisplacement"),
    uAmount: gl.getUniformLocation(program, "uAmount"),
    uSize: gl.getUniformLocation(program, "uSize"),
    uOffset: gl.getUniformLocation(program, "uOffset"),
    uComplexity: gl.getUniformLocation(program, "uComplexity"),
    uEvolution: gl.getUniformLocation(program, "uEvolution"),
    uCycleEvolution: gl.getUniformLocation(program, "uCycleEvolution"),
    uCycle: gl.getUniformLocation(program, "uCycle"),
    uSeed: gl.getUniformLocation(program, "uSeed"),
    uPinning: gl.getUniformLocation(program, "uPinning")
  };
};
var turbulentDisplace = createEffect({
  type: "remotion/turbulent-displace",
  label: "turbulentDisplace()",
  documentationLink: "https://www.remotion.dev/effects/turbulent-displace",
  calculateKey: (params) => {
    const r = resolve(params);
    return `turbulent-displace-${JSON.stringify(r)}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupWebGpuSinglePass */ .DS)(target, "index"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the index effect");
        const r = resolve(params);
        const uniformData = new Float32Array([
          width,
          height,
          r.offset[0],
          r.offset[1],
          r.amount,
          r.size,
          r.complexity,
          r.evolution / 360,
          r.cycle,
          0,
          DISPLACEMENT_MODES.indexOf(r.displacement),
          PINNING_MODES.indexOf(r.pinning),
          r.cycleEvolution ? 1 : 0,
          0,
          0,
          0
        ]);
        new Uint32Array(uniformData.buffer)[9] = r.seed;
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: TURBULENT_DISPLACE_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => setupTurbulentDisplace(target),
      apply: ({
        source,
        width,
        height,
        contentRect,
        params,
        state,
        flipSourceY
      }) => {
        const r = resolve(params);
        const { gl, program, texture, vao } = state;
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.useProgram(program);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setEffectCoordinateUniforms */ .zl)(gl, state.uContentRect, null, contentRect, width, height);
        if (state.uSource)
          gl.uniform1i(state.uSource, 0);
        if (state.uResolution)
          gl.uniform2f(state.uResolution, width, height);
        if (state.uDisplacement)
          gl.uniform1i(state.uDisplacement, DISPLACEMENT_MODES.indexOf(r.displacement));
        if (state.uAmount)
          gl.uniform1f(state.uAmount, r.amount);
        if (state.uSize)
          gl.uniform1f(state.uSize, r.size);
        if (state.uOffset)
          gl.uniform2f(state.uOffset, r.offset[0], r.offset[1]);
        if (state.uComplexity)
          gl.uniform1f(state.uComplexity, r.complexity);
        if (state.uEvolution)
          gl.uniform1f(state.uEvolution, r.evolution / 360);
        if (state.uCycleEvolution)
          gl.uniform1i(state.uCycleEvolution, r.cycleEvolution ? 1 : 0);
        if (state.uCycle)
          gl.uniform1f(state.uCycle, r.cycle);
        if (state.uSeed)
          gl.uniform1ui(state.uSeed, r.seed);
        if (state.uPinning)
          gl.uniform1i(state.uPinning, PINNING_MODES.indexOf(r.pinning));
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.useProgram(null);
      },
      cleanup: ({ gl, program, vao, vbo, texture }) => {
        gl.deleteTexture(texture);
        gl.deleteBuffer(vbo);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
      }
    })
  },
  schema: turbulentDisplaceSchema,
  validateParams: validateTurbulentDisplaceParams
});



/***/ }

}]);
//# sourceMappingURL=8478.bundle.js.map