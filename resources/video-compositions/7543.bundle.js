"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[7543],{

/***/ 7543
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   liquidContours: () => (/* binding */ liquidContours),
/* harmony export */   liquidContoursSchema: () => (/* binding */ liquidContoursSchema)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(836);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/liquid-contours.ts


// src/liquid-contours-webgpu-shader.ts
var LIQUID_CONTOURS_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
struct Params {
 geometry: vec4f,
 noise: vec4f,
 offset: vec4f,
 first: vec4f,
 second: vec4f,
}
fn sampleSource(uv: vec2f) -> vec4f {
 return textureSampleLevel(sourceTexture, sourceSampler, vec2f(uv.x, 1.0 - uv.y), 0);
}

fn hash(p: vec2f) -> f32 {
 var p3 = fract(p.xyx * 0.1031);
 p3 += vec3f(dot(p3, p3.yzx + vec3f(33.33) + vec3f(params.noise.z * 0.013)));
 return fract((p3.x + p3.y) * p3.z);
}
fn valueNoise(p: vec2f) -> f32 {
 let i = floor(p);
 let f = fract(p);
 let u = f * f * f * (f * (f * 6.0 - vec2f(15.0)) + vec2f(10.0));
 return mix(mix(hash(i), hash(i + vec2f(1, 0)), u.x), mix(hash(i + vec2f(0, 1)), hash(i + vec2f(1)), u.x), u.y);
}

fn fbm(position: vec2f) -> f32 {
 var p = position;
 var value = 0.0;
 var amplitude = 0.5;
 var total = 0.0;
 let persistence = mix(0.2, 0.58, params.noise.x);
 let rotate = mat2x2f(0.80, 0.60, -0.60, 0.80);
 for (var i = 0; i < 5; i++) {
  let octave = f32(i) / 4.0;
  let detail = mix(0.45, 1.0, params.noise.x);
  let octaveWeight = mix(1.0, 1.0 - smoothstep(0.4, 1.0, octave), 1.0 - detail);
  value += amplitude * octaveWeight * valueNoise(p);
  total += amplitude * octaveWeight;
  p = rotate * p * 2.03 + vec2f(13.17, 7.31);
  amplitude *= persistence;
 }
 return value / total;
}

fn waveAt(pixel: vec2f) -> f32 {
 let position = pixel + params.offset.xy;
 let p = position / max(params.geometry.w, 0.001) + vec2f(params.noise.z * 0.137, params.noise.z * 0.193);
 let warp = vec2f(fbm(p + vec2f(5.2, 1.3)), fbm(p + vec2f(1.7, 9.2))) - vec2f(0.5);
 let roundRotation = mat2x2f(0.7071, 0.7071, -0.7071, 0.7071);
 let roundedField = mix(valueNoise(p * 0.9), valueNoise(roundRotation * p * 0.78 + vec2f(8.3, 2.7)), 0.45);
 let detailedField = fbm(p + warp * mix(0.35, 1.8, params.noise.x));
 let detailMix = smoothstep(0.0, 1.0, params.noise.x);
 let field = mix(roundedField, detailedField, detailMix);
 let levels = max(max(effectGeometry.contentRect.z, effectGeometry.contentRect.w) / max(params.geometry.z, 0.001), 1.0);
 return sin((field * levels + params.noise.w) * 6.28318530718);

}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
 let vUv = vec2f(input.uv.x, 1.0 - input.uv.y);

 let pixel = texturePixelToElementPixelBottomLeft(vec2f(input.position.x, params.geometry.y - input.position.y), params.geometry.y);
 let wave = waveAt(pixel);
 var derivatives = abs(vec2f(dpdx(wave), dpdy(wave)));
 // Match the element's original WebGL derivative quads, measured bottom-up.
 let parity = vec2i(floor(pixel)) & vec2i(1);
 let targetParity = vec2i(floor(input.position.xy)) & vec2i(1);
 if (parity.x != targetParity.x) {
  let neighbor = pixel + vec2f(f32(1 - 2 * parity.x), 0);
  derivatives.x = abs(waveAt(neighbor) - wave);
 }
 if (parity.y == targetParity.y) {
  let neighbor = pixel + vec2f(0, f32(1 - 2 * parity.y));
  derivatives.y = abs(waveAt(neighbor) - wave);
 }
 var derivative = derivatives.x + derivatives.y;
 let edgeWidth = derivative * mix(0.15, 1.4, params.noise.y);
 let selector = smoothstep(-edgeWidth, edgeWidth, wave);
 let color = mix(params.first, params.second, selector);
 return vec4f(color.rgb * color.a, color.a);

}
`;

// src/liquid-contours.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var DEFAULT_FIRST_COLOR = "#ff1a0a";
var DEFAULT_SECOND_COLOR = "#050505";
var DEFAULT_SPACING = 62;
var DEFAULT_SCALE = 300;
var DEFAULT_COMPLEXITY = 0;
var DEFAULT_SMOOTHNESS = 1;
var DEFAULT_SEED = 4;
var DEFAULT_OFFSET_X = 13.4;
var DEFAULT_OFFSET_Y = 0;
var DEFAULT_PHASE = 3.23;
var liquidContoursSchema = {
  firstColor: {
    type: "color",
    default: DEFAULT_FIRST_COLOR,
    description: "First color"
  },
  secondColor: {
    type: "color",
    default: DEFAULT_SECOND_COLOR,
    description: "Second color"
  },
  spacing: {
    type: "number",
    min: 2,
    max: 300,
    step: 1,
    default: DEFAULT_SPACING,
    description: "Spacing",
    hiddenFromList: false
  },
  scale: {
    type: "number",
    min: 20,
    max: 1000,
    step: 1,
    default: DEFAULT_SCALE,
    description: "Scale",
    hiddenFromList: false
  },
  complexity: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_COMPLEXITY,
    description: "Complexity",
    hiddenFromList: false
  },
  smoothness: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_SMOOTHNESS,
    description: "Edge smoothness",
    hiddenFromList: false
  },
  seed: {
    type: "number",
    step: 1,
    default: DEFAULT_SEED,
    description: "Seed",
    hiddenFromList: false
  },
  offsetX: {
    type: "number",
    step: 0.1,
    default: DEFAULT_OFFSET_X,
    description: "Offset X",
    hiddenFromList: false
  },
  offsetY: {
    type: "number",
    step: 0.1,
    default: DEFAULT_OFFSET_Y,
    description: "Offset Y",
    hiddenFromList: false
  },
  phase: {
    type: "number",
    step: 0.01,
    default: DEFAULT_PHASE,
    description: "Phase",
    hiddenFromList: false
  }
};
var resolve = (params) => ({
  firstColor: params.firstColor ?? DEFAULT_FIRST_COLOR,
  secondColor: params.secondColor ?? DEFAULT_SECOND_COLOR,
  spacing: params.spacing ?? DEFAULT_SPACING,
  scale: params.scale ?? DEFAULT_SCALE,
  complexity: params.complexity ?? DEFAULT_COMPLEXITY,
  smoothness: params.smoothness ?? DEFAULT_SMOOTHNESS,
  seed: params.seed ?? DEFAULT_SEED,
  offsetX: params.offsetX ?? DEFAULT_OFFSET_X,
  offsetY: params.offsetY ?? DEFAULT_OFFSET_Y,
  phase: params.phase ?? DEFAULT_PHASE
});
var validatePositive = (value, name) => {
  if (value <= 0) {
    throw new TypeError(`"${name}" must be greater than 0, but got ${JSON.stringify(value)}`);
  }
};
var validateLiquidContoursParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Liquid contours");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalColor */ .gu)(params.firstColor, "firstColor");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalColor */ .gu)(params.secondColor, "secondColor");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.spacing, "spacing");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.scale, "scale");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.complexity, "complexity");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.smoothness, "smoothness");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.seed, "seed");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.offsetX, "offsetX");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.offsetY, "offsetY");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.phase, "phase");
  const r = resolve(params);
  validatePositive(r.spacing, "spacing");
  validatePositive(r.scale, "scale");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.complexity, "complexity");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.smoothness, "smoothness");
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
var FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}
uniform vec4 uFirstColor;
uniform vec4 uSecondColor;
uniform float uSpacing;
uniform float uScale;
uniform float uComplexity;
uniform float uSmoothness;
uniform float uSeed;
uniform vec2 uOffset;
uniform float uPhase;

float hash(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33 + uSeed * 0.013);
	return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	return mix(
		mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
		mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), u.x),
		u.y
	);
}

float fbm(vec2 p) {
	float value = 0.0;
	float amplitude = 0.5;
	float total = 0.0;
	float persistence = mix(0.2, 0.58, uComplexity);
	mat2 rotate = mat2(0.80, 0.60, -0.60, 0.80);

	for (int i = 0; i < 5; i++) {
		float octave = float(i) / 4.0;
		float detail = mix(0.45, 1.0, uComplexity);
		float octaveWeight = mix(1.0, 1.0 - smoothstep(0.4, 1.0, octave), 1.0 - detail);
		value += amplitude * octaveWeight * valueNoise(p);
		total += amplitude * octaveWeight;
		p = rotate * p * 2.03 + vec2(13.17, 7.31);
		amplitude *= persistence;
	}

	return value / total;
}

float waveAt(vec2 pixel) {
	vec2 position = pixel + uOffset;
	vec2 p = position / max(uScale, 0.001) + vec2(uSeed * 0.137, uSeed * 0.193);
	vec2 warp = vec2(fbm(p + vec2(5.2, 1.3)), fbm(p + vec2(1.7, 9.2))) - 0.5;
	mat2 roundRotation = mat2(0.7071, 0.7071, -0.7071, 0.7071);
	float roundedField = mix(
		valueNoise(p * 0.9),
		valueNoise(roundRotation * p * 0.78 + vec2(8.3, 2.7)),
		0.45
	);
	float detailedField = fbm(p + warp * mix(0.35, 1.8, uComplexity));
	float detailMix = smoothstep(0.0, 1.0, uComplexity);
	float field = mix(roundedField, detailedField, detailMix);
	float levels = max(max(uContentRect.z, uContentRect.w) / max(uSpacing, 0.001), 1.0);
	return sin((field * levels + uPhase) * 6.28318530718);
}

void main() {
	vec2 pixel = texturePixelToElementPixelBottomLeft(gl_FragCoord.xy, uEffectTextureSize.y);
	float wave = waveAt(pixel);
	vec2 derivatives = abs(vec2(dFdx(wave), dFdy(wave)));
	// Keep antialiasing on the element's original 2×2 pixel quads.
	vec2 parity = mod(floor(pixel), 2.0);
	vec2 targetParity = mod(floor(gl_FragCoord.xy), 2.0);
	if (parity.x != targetParity.x) {
		derivatives.x = abs(waveAt(pixel + vec2(1.0 - 2.0 * parity.x, 0.0)) - wave);
	}
	if (parity.y != targetParity.y) {
		derivatives.y = abs(waveAt(pixel + vec2(0.0, 1.0 - 2.0 * parity.y)) - wave);
	}
	float edgeWidth = (derivatives.x + derivatives.y) * mix(0.15, 1.4, uSmoothness);
	float selector = smoothstep(-edgeWidth, edgeWidth, wave);
	vec4 color = mix(uFirstColor, uSecondColor, selector);
	fragColor = vec4(color.rgb * color.a, color.a);
}
`;
var compileShader = (gl, type, source) => {
  const shader = gl.createShader(type);
  if (!shader)
    throw new Error("Failed to create WebGL shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Liquid contours shader compile failed: ${log ?? "(no log)"}`);
  }
  return shader;
};
var createProgram = (gl) => {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!program)
    throw new Error("Failed to create WebGL program");
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Liquid contours program link failed: ${log ?? "(no log)"}`);
  }
  return program;
};
var setup = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl)
    throw createWebGL2ContextError("liquid contours effect");
  const program = createProgram(gl);
  const vao = gl.createVertexArray();
  if (!vao)
    throw new Error("Failed to create WebGL vertex array");
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  if (!vbo)
    throw new Error("Failed to create WebGL buffer");
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "aPos");
  const aUv = gl.getAttribLocation(program, "aUv");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(aUv);
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);
  gl.bindVertexArray(null);
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
  if (!colorCtx)
    throw new Error("Failed to acquire 2D context for color parsing");
  return {
    gl,
    program,
    vao,
    vbo,
    colorCtx,
    uniforms: {
      uEffectTextureSize: gl.getUniformLocation(program, "uEffectTextureSize"),
      uContentRect: gl.getUniformLocation(program, "uContentRect"),
      uFirstColor: gl.getUniformLocation(program, "uFirstColor"),
      uSecondColor: gl.getUniformLocation(program, "uSecondColor"),
      uSpacing: gl.getUniformLocation(program, "uSpacing"),
      uScale: gl.getUniformLocation(program, "uScale"),
      uComplexity: gl.getUniformLocation(program, "uComplexity"),
      uSmoothness: gl.getUniformLocation(program, "uSmoothness"),
      uSeed: gl.getUniformLocation(program, "uSeed"),
      uOffset: gl.getUniformLocation(program, "uOffset"),
      uPhase: gl.getUniformLocation(program, "uPhase")
    },
    cachedFirstColor: "",
    cachedFirstColorRgba: [255, 26, 10, 255],
    cachedSecondColor: "",
    cachedSecondColorRgba: [5, 5, 5, 255]
  };
};
var normalized = (color) => [
  color[0] / 255,
  color[1] / 255,
  color[2] / 255,
  color[3] / 255
];
var liquidContours = createEffect({
  type: "dev.remotion.effects.liquidContours",
  label: "liquidContours()",
  documentationLink: "https://www.remotion.dev/effects/liquid-contours",
  calculateKey: (params) => {
    const r = resolve(params);
    return `liquid-contours-${r.firstColor}-${r.secondColor}-${r.spacing}-${r.scale}-${r.complexity}-${r.smoothness}-${r.seed}-${r.offsetX}-${r.offsetY}-${r.phase}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuColors */ .o)(target, "liquid-contours"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the liquid-contours effect");
        const r = resolve(params);
        const colors = (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .getWebGpuColors */ .B)(state, [r.firstColor, r.secondColor]);
        const uniformData = new Float32Array([
          width,
          height,
          r.spacing,
          r.scale,
          r.complexity,
          r.smoothness,
          r.seed,
          r.phase,
          r.offsetX,
          r.offsetY,
          0,
          0,
          colors[0] / 255,
          colors[1] / 255,
          colors[2] / 255,
          colors[3] / 255,
          colors[4] / 255,
          colors[5] / 255,
          colors[6] / 255,
          colors[7] / 255
        ]);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: LIQUID_CONTOURS_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup,
      apply: ({ width, height, contentRect, params, state }) => {
        const r = resolve(params);
        if (state.cachedFirstColor !== r.firstColor) {
          state.cachedFirstColor = r.firstColor;
          state.cachedFirstColorRgba = (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .parseColorRgba */ .zp)(state.colorCtx, r.firstColor);
        }
        if (state.cachedSecondColor !== r.secondColor) {
          state.cachedSecondColor = r.secondColor;
          state.cachedSecondColorRgba = (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .parseColorRgba */ .zp)(state.colorCtx, r.secondColor);
        }
        const first = normalized(state.cachedFirstColorRgba);
        const second = normalized(state.cachedSecondColorRgba);
        const { gl, program, vao, uniforms } = state;
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setEffectCoordinateUniforms */ .zl)(gl, uniforms.uContentRect, uniforms.uEffectTextureSize, contentRect, width, height);
        if (uniforms.uFirstColor)
          gl.uniform4f(uniforms.uFirstColor, ...first);
        if (uniforms.uSecondColor)
          gl.uniform4f(uniforms.uSecondColor, ...second);
        if (uniforms.uSpacing)
          gl.uniform1f(uniforms.uSpacing, r.spacing);
        if (uniforms.uScale)
          gl.uniform1f(uniforms.uScale, r.scale);
        if (uniforms.uComplexity)
          gl.uniform1f(uniforms.uComplexity, r.complexity);
        if (uniforms.uSmoothness)
          gl.uniform1f(uniforms.uSmoothness, r.smoothness);
        if (uniforms.uSeed)
          gl.uniform1f(uniforms.uSeed, r.seed);
        if (uniforms.uOffset)
          gl.uniform2f(uniforms.uOffset, r.offsetX, r.offsetY);
        if (uniforms.uPhase)
          gl.uniform1f(uniforms.uPhase, r.phase);
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.useProgram(null);
      },
      cleanup: ({ gl, program, vao, vbo }) => {
        gl.deleteBuffer(vbo);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
      }
    })
  },
  schema: liquidContoursSchema,
  validateParams: validateLiquidContoursParams
});



/***/ }

}]);
//# sourceMappingURL=7543.bundle.js.map