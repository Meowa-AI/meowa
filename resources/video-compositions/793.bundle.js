"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[793],{

/***/ 793
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   fractalNoise: () => (/* binding */ fractalNoise)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_4z6pt3ka_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(6279);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/fractal-noise/index.ts


// src/fractal-noise/shader.ts
var FRACTAL_NOISE_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
out vec4 fragColor;
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uOffset;
uniform float uScale;
uniform float uComplexity;
uniform float uEvolution;
uniform float uSubInfluence;
uniform float uSubScaling;
uniform float uContrast;
uniform float uBrightness;
uniform float uAmount;
uniform float uCycle;
uniform uint uSeed;
uniform int uFractalType;
uniform int uNoiseType;
uniform bool uInvert;
uniform bool uCycleEvolution;

${_index_4z6pt3ka_mjs__WEBPACK_IMPORTED_MODULE_1__/* .VALUE_NOISE_SHADER */ .t}

float layer(vec2 p, float z, uint seed) {
  if (!uCycleEvolution) return valueNoise(vec3(p, uEvolution + z), seed);
  float t = mod(uEvolution, uCycle);
  return mix(valueNoise(vec3(p, t + z), seed), valueNoise(vec3(p, t - uCycle + z), seed), t / uCycle);
}

float shape(float n) {
  float s = 2.0 * n - 1.0;
  if (uFractalType == 1) return 1.0 - s * s;
  if (uFractalType == 2) return 1.0 - abs(s);
  if (uFractalType == 3) return (1.0 - abs(s)) * (1.0 - abs(s));
  if (uFractalType == 8) {
    float distance = clamp(abs(s) / 0.12, 0.0, 1.0);
    return 1.0 - distance * distance;
  }
  return n;
}

void main() {
  vec4 source = texture(uSource, vUv);
  if (source.a == 0.0 || uAmount == 0.0) {
    fragColor = source;
    return;
  }
  // Use exact pixel centers so block noise stays stable at cell boundaries.
  vec2 pixel = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
  vec2 base = (pixel - uContentRect.xy - uContentRect.zw * 0.5 - uOffset) / uScale;
  float sum = 0.0;
  float norm = 0.0;
  float amplitude = 1.0;
  float frequency = 1.0;
  float best = 0.0;
  for (int octave = 0; octave < 20; octave++) {
    float weight = clamp(uComplexity - float(octave), 0.0, 1.0);
    if (weight == 0.0 || amplitude == 0.0) break;
    vec2 p = base * frequency;
    float z = float(octave) * 7.31;
    uint seed = (uSeed ^ 0x51edu) + uint(octave);
    if (uFractalType >= 4 && uFractalType <= 6) {
      float a = layer(p * 0.5, z + 3.1, seed ^ 0x55u) - 0.5;
      if (uFractalType == 5) {
        float angle = a * 3.0;
        p = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * p;
      } else {
        float b = layer(p * 0.5, z + 5.7, seed ^ 0xaau) - 0.5;
        float strength = uFractalType == 6 ? 0.5 + float(octave) * 0.35 : 1.0;
        p += vec2(a, b) * 1.5 * strength;
      }
    }
    float n = shape(layer(p, z, seed));
    // Fade fractional octaves in for Max too, so animating complexity is continuous.
    best = max(best, n * amplitude * weight);
    sum += n * amplitude * weight;
    norm += amplitude * weight;
    amplitude *= uSubInfluence;
    frequency /= uSubScaling;
  }
  float noise = uFractalType == 7 ? best : sum / norm;
  noise = clamp((noise - 0.5) * uContrast + 0.5 + uBrightness, 0.0, 1.0);
  if (uInvert) noise = 1.0 - noise;
  fragColor = vec4(mix(source.rgb, vec3(noise) * source.a, uAmount), source.a);
}
`;

// src/fractal-noise/webgpu-shader.ts
var FRACTAL_NOISE_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;

struct Params { size: vec2f, offset: vec2f, scale: f32, complexity: f32, evolution: f32, subInfluence: f32, subScaling: f32, contrast: f32, brightness: f32, amount: f32, cycle: f32, seed: u32, fractalType: f32, noiseType: f32, invert: f32, cycleEvolution: f32, }
fn noiseType() -> i32 { return i32(params.noiseType); }
${_index_4z6pt3ka_mjs__WEBPACK_IMPORTED_MODULE_1__/* .VALUE_NOISE_WEBGPU_SHADER */ .I}
fn layer(p: vec2f,z: f32,seed: u32) -> f32 {
  if(params.cycleEvolution==0.0) { return valueNoise(vec3f(p,params.evolution+z),seed); }
  let t=params.evolution-floor(params.evolution/params.cycle)*params.cycle;
  return mix(valueNoise(vec3f(p,t+z),seed),valueNoise(vec3f(p,t-params.cycle+z),seed),t/params.cycle);
}
fn shape(n: f32) -> f32 {
  let s=2.0*n-1.0;
  if(params.fractalType==1.0) { return 1.0-s*s; }
  if(params.fractalType==2.0) { return 1.0-abs(s); }
  if(params.fractalType==3.0) { return (1.0-abs(s))*(1.0-abs(s)); }
  if(params.fractalType==8.0) { let distance=clamp(abs(s)/0.12,0.0,1.0); return 1.0-distance*distance; }
  return n;
}
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let color=textureSampleLevel(source,sourceSampler,input.uv,0);
  if(color.a==0.0 || params.amount==0.0) { return color; }
  let pixel=input.position.xy;
  let base=(pixel-effectGeometry.contentRect.xy-effectGeometry.contentRect.zw*0.5-params.offset)/params.scale;
  var sum=0.0; var norm=0.0; var amplitude=1.0; var frequency=1.0; var best=0.0;
  for(var octave=0;octave<20;octave++) {
    let weight=clamp(params.complexity-f32(octave),0.0,1.0);
    if(weight==0.0 || amplitude==0.0) { break; }
    var p=base*frequency;
    let z=f32(octave)*7.31;
    let seed=(params.seed ^ 0x51edu)+u32(octave);
    if(params.fractalType>=4.0 && params.fractalType<=6.0) {
      let a=layer(p*0.5,z+3.1,seed ^ 0x55u)-0.5;
      if(params.fractalType==5.0) {
        let angle=a*3.0;
        p=mat2x2f(vec2f(cos(angle),sin(angle)),vec2f(-sin(angle),cos(angle)))*p;
      } else {
        let b=layer(p*0.5,z+5.7,seed ^ 0xaau)-0.5;
        let strength=select(1.0,0.5+f32(octave)*0.35,params.fractalType==6.0);
        p += vec2f(a,b)*1.5*strength;
      }
    }
    let n=shape(layer(p,z,seed));
    best=max(best,n*amplitude*weight); sum += n*amplitude*weight; norm += amplitude*weight;
    amplitude *= params.subInfluence; frequency /= params.subScaling;
  }
  var noise=select(sum/norm,best,params.fractalType==7.0);
  noise=clamp((noise-0.5)*params.contrast+0.5+params.brightness,0.0,1.0);
  if(params.invert!=0.0) { noise=1.0-noise; }
  return vec4f(mix(color.rgb,vec3f(noise)*color.a,params.amount),color.a);
}

`;

// src/fractal-noise/index.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var DEFAULT_FRACTAL_TYPE = "basic";
var DEFAULT_NOISE_TYPE = "soft-linear";
var DEFAULT_SCALE = 100;
var DEFAULT_COMPLEXITY = 6;
var DEFAULT_EVOLUTION = 0;
var DEFAULT_CONTRAST = 1;
var DEFAULT_BRIGHTNESS = 0;
var DEFAULT_OFFSET_X = 0;
var DEFAULT_OFFSET_Y = 0;
var DEFAULT_SUB_INFLUENCE = 0.7;
var DEFAULT_SUB_SCALING = 0.56;
var DEFAULT_CYCLE_EVOLUTION = false;
var DEFAULT_CYCLE = 1;
var DEFAULT_SEED = 0;
var DEFAULT_INVERT = false;
var DEFAULT_AMOUNT = 1;
var FRACTAL_TYPES = [
  "basic",
  "turbulent-smooth",
  "turbulent-basic",
  "turbulent-sharp",
  "dynamic",
  "dynamic-twist",
  "dynamic-progressive",
  "max",
  "strings"
];
var NOISE_TYPES = ["block", "linear", "soft-linear", "spline"];
var fractalNoiseSchema = {
  fractalType: {
    type: "enum",
    variants: {
      basic: {},
      "turbulent-smooth": {},
      "turbulent-basic": {},
      "turbulent-sharp": {},
      dynamic: {},
      "dynamic-twist": {},
      "dynamic-progressive": {},
      max: {},
      strings: {}
    },
    default: DEFAULT_FRACTAL_TYPE,
    description: "Fractal type"
  },
  noiseType: {
    type: "enum",
    variants: {
      block: {},
      linear: {},
      "soft-linear": {},
      spline: {}
    },
    default: DEFAULT_NOISE_TYPE,
    description: "Noise type"
  },
  scale: {
    type: "number",
    min: 1,
    max: 1000,
    step: 1,
    default: DEFAULT_SCALE,
    description: "Scale",
    hiddenFromList: false
  },
  complexity: {
    type: "number",
    min: 1,
    max: 20,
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
  contrast: {
    type: "number",
    min: 0,
    max: 10,
    step: 0.01,
    default: DEFAULT_CONTRAST,
    description: "Contrast",
    hiddenFromList: false
  },
  brightness: {
    type: "number",
    min: -1,
    max: 1,
    step: 0.01,
    default: DEFAULT_BRIGHTNESS,
    description: "Brightness",
    hiddenFromList: false
  },
  offsetX: {
    type: "number",
    step: 1,
    default: DEFAULT_OFFSET_X,
    description: "Offset X",
    hiddenFromList: false
  },
  offsetY: {
    type: "number",
    step: 1,
    default: DEFAULT_OFFSET_Y,
    description: "Offset Y",
    hiddenFromList: false
  },
  subInfluence: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_SUB_INFLUENCE,
    description: "Sub influence",
    hiddenFromList: false
  },
  subScaling: {
    type: "number",
    min: 0.1,
    max: 1,
    step: 0.01,
    default: DEFAULT_SUB_SCALING,
    description: "Sub scaling",
    hiddenFromList: false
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
  invert: {
    type: "boolean",
    default: DEFAULT_INVERT,
    description: "Invert"
  },
  amount: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_AMOUNT,
    description: "Amount",
    hiddenFromList: false
  }
};
var resolve = (params) => ({
  fractalType: params.fractalType ?? DEFAULT_FRACTAL_TYPE,
  noiseType: params.noiseType ?? DEFAULT_NOISE_TYPE,
  scale: params.scale ?? DEFAULT_SCALE,
  complexity: params.complexity ?? DEFAULT_COMPLEXITY,
  evolution: params.evolution ?? DEFAULT_EVOLUTION,
  contrast: params.contrast ?? DEFAULT_CONTRAST,
  brightness: params.brightness ?? DEFAULT_BRIGHTNESS,
  offsetX: params.offsetX ?? DEFAULT_OFFSET_X,
  offsetY: params.offsetY ?? DEFAULT_OFFSET_Y,
  subInfluence: params.subInfluence ?? DEFAULT_SUB_INFLUENCE,
  subScaling: params.subScaling ?? DEFAULT_SUB_SCALING,
  cycleEvolution: params.cycleEvolution ?? DEFAULT_CYCLE_EVOLUTION,
  cycle: params.cycle ?? DEFAULT_CYCLE,
  seed: params.seed ?? DEFAULT_SEED,
  invert: params.invert ?? DEFAULT_INVERT,
  amount: params.amount ?? DEFAULT_AMOUNT
});
var validateFractalNoiseParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Fractal noise");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.scale, "scale");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.complexity, "complexity");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.evolution, "evolution");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.contrast, "contrast");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.brightness, "brightness");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.offsetX, "offsetX");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.offsetY, "offsetY");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.subInfluence, "subInfluence");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.subScaling, "subScaling");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalBoolean */ .fX)(params.cycleEvolution, "cycleEvolution");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.cycle, "cycle");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.seed, "seed");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalBoolean */ .fX)(params.invert, "invert");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.amount, "amount");
  const r = resolve(params);
  if (params.fractalType !== undefined && !FRACTAL_TYPES.includes(params.fractalType)) {
    throw new TypeError("Invalid fractalType: " + JSON.stringify(params.fractalType));
  }
  if (params.noiseType !== undefined && !NOISE_TYPES.includes(params.noiseType)) {
    throw new TypeError("Invalid noiseType: " + JSON.stringify(params.noiseType));
  }
  if (r.scale < 1)
    throw new TypeError('"scale" must be at least 1');
  if (r.complexity < 1 || r.complexity > 20)
    throw new TypeError('"complexity" must be between 1 and 20');
  if (r.subScaling < 0.1 || r.subScaling > 1)
    throw new TypeError('"subScaling" must be between 0.1 and 1');
  if (!Number.isInteger(r.cycle) || r.cycle < 1 || r.cycle > 65535)
    throw new TypeError('"cycle" must be an integer between 1 and 65535');
  if (!Number.isInteger(r.seed) || r.seed < 0 || r.seed > 4294967295)
    throw new TypeError('"seed" must be an unsigned 32-bit integer');
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateNonNegative */ .XP)(r.contrast, "contrast");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.subInfluence, "subInfluence");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.amount, "amount");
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
    throw new Error(`FractalNoise shader compile failed: ${log ?? "(no log)"}`);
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
    throw new Error(`FractalNoise program link failed: ${log ?? "(no log)"}`);
  }
  return program;
};
var setupFractalNoise = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl) {
    throw createWebGL2ContextError("fractal noise effect");
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRACTAL_NOISE_FRAGMENT_SHADER);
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
    uOffset: gl.getUniformLocation(program, "uOffset"),
    uFractalType: gl.getUniformLocation(program, "uFractalType"),
    uNoiseType: gl.getUniformLocation(program, "uNoiseType"),
    uScale: gl.getUniformLocation(program, "uScale"),
    uComplexity: gl.getUniformLocation(program, "uComplexity"),
    uEvolution: gl.getUniformLocation(program, "uEvolution"),
    uContrast: gl.getUniformLocation(program, "uContrast"),
    uBrightness: gl.getUniformLocation(program, "uBrightness"),
    uSubInfluence: gl.getUniformLocation(program, "uSubInfluence"),
    uSubScaling: gl.getUniformLocation(program, "uSubScaling"),
    uCycleEvolution: gl.getUniformLocation(program, "uCycleEvolution"),
    uCycle: gl.getUniformLocation(program, "uCycle"),
    uSeed: gl.getUniformLocation(program, "uSeed"),
    uInvert: gl.getUniformLocation(program, "uInvert"),
    uAmount: gl.getUniformLocation(program, "uAmount")
  };
};
var fractalNoise = createEffect({
  type: "remotion/fractal-noise",
  label: "fractalNoise()",
  documentationLink: "https://www.remotion.dev/effects/fractal-noise",
  calculateKey: (params) => {
    const r = resolve(params);
    return `fractal-noise-${JSON.stringify(r)}`;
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
          r.offsetX,
          r.offsetY,
          r.scale,
          r.complexity,
          r.evolution / 360,
          r.subInfluence,
          r.subScaling,
          r.contrast,
          r.brightness,
          r.amount,
          r.cycle,
          0,
          FRACTAL_TYPES.indexOf(r.fractalType),
          NOISE_TYPES.indexOf(r.noiseType),
          r.invert ? 1 : 0,
          r.cycleEvolution ? 1 : 0,
          0,
          0
        ]);
        new Uint32Array(uniformData.buffer)[13] = r.seed;
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: FRACTAL_NOISE_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => setupFractalNoise(target),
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
        if (state.uOffset)
          gl.uniform2f(state.uOffset, r.offsetX, r.offsetY);
        if (state.uFractalType)
          gl.uniform1i(state.uFractalType, FRACTAL_TYPES.indexOf(r.fractalType));
        if (state.uNoiseType)
          gl.uniform1i(state.uNoiseType, NOISE_TYPES.indexOf(r.noiseType));
        if (state.uScale)
          gl.uniform1f(state.uScale, r.scale);
        if (state.uComplexity)
          gl.uniform1f(state.uComplexity, r.complexity);
        if (state.uEvolution)
          gl.uniform1f(state.uEvolution, r.evolution / 360);
        if (state.uContrast)
          gl.uniform1f(state.uContrast, r.contrast);
        if (state.uBrightness)
          gl.uniform1f(state.uBrightness, r.brightness);
        if (state.uSubInfluence)
          gl.uniform1f(state.uSubInfluence, r.subInfluence);
        if (state.uSubScaling)
          gl.uniform1f(state.uSubScaling, r.subScaling);
        if (state.uCycleEvolution)
          gl.uniform1i(state.uCycleEvolution, r.cycleEvolution ? 1 : 0);
        if (state.uCycle)
          gl.uniform1f(state.uCycle, r.cycle);
        if (state.uSeed)
          gl.uniform1ui(state.uSeed, r.seed);
        if (state.uInvert)
          gl.uniform1i(state.uInvert, r.invert ? 1 : 0);
        if (state.uAmount)
          gl.uniform1f(state.uAmount, r.amount);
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
  schema: fractalNoiseSchema,
  validateParams: validateFractalNoiseParams
});



/***/ }

}]);
//# sourceMappingURL=793.bundle.js.map