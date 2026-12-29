"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[9503],{

/***/ 9503
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   contourLines: () => (/* binding */ contourLines),
/* harmony export */   contourLinesSchema: () => (/* binding */ contourLinesSchema)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(836);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/contour-lines.ts


// src/contour-lines-webgpu-shader.ts
var CONTOUR_LINES_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
struct Params {
 geometry: vec4f,
 noise: vec4f,
 offset: vec4f,
 lineColor: vec4f,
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
 var totalAmplitude = 0.0;
 let persistence = mix(0.18, 0.58, clamp(params.noise.x, 0.0, 1.0));
 let smoothness = clamp(params.noise.y, 0.0, 1.0);
 let rotate = mat2x2f(0.80, 0.60, -0.60, 0.80);
 for (var i = 0; i < 5; i++) {
  let octave = f32(i) / 4.0;
  let detailWeight = mix(1.0, 1.0 - smoothstep(0.15, 1.0, octave), smoothness);
  value += amplitude * detailWeight * valueNoise(p);
  totalAmplitude += amplitude * detailWeight;
  p = rotate * p * 2.04 + vec2f(13.17, 7.31);
  amplitude *= persistence;
 }
 return value / totalAmplitude;
}

fn contourAt(pixel: vec2f) -> f32 {
 let pixelPosition = pixel + params.offset.xy;
 let scale = max(params.geometry.w, 0.001);
 let p = pixelPosition / scale + vec2f(params.noise.z * 0.137, params.noise.z * 0.193);
 let complexity = clamp(params.noise.x, 0.0, 1.0);
 let smoothness = clamp(params.noise.y, 0.0, 1.0);
 let warp = vec2f(fbm(p + vec2f(5.2, 1.3)), fbm(p + vec2f(1.7, 9.2))) - vec2f(0.5);
 let terrain = fbm(p + warp * complexity * mix(2.8, 1.2, smoothness));
 let levels = max(max(effectGeometry.contentRect.z, effectGeometry.contentRect.w) / (max(params.geometry.z, 0.001) * 2.0), 1.0);
 return terrain * levels;

}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
 let vUv = vec2f(input.uv.x, 1.0 - input.uv.y);

 let texColor = sampleSource(vUv);
 let pixel = texturePixelToElementPixelBottomLeft(vec2f(input.position.x, params.geometry.y - input.position.y), params.geometry.y);
 let contourPosition = contourAt(pixel);
 let contourFraction = fract(contourPosition);
 let distanceToContour = min(contourFraction, 1.0 - contourFraction);
 var derivatives = abs(vec2f(dpdx(contourPosition), dpdy(contourPosition)));
 // Match the element's original WebGL derivative quads, measured bottom-up.
 let parity = vec2i(floor(pixel)) & vec2i(1);
 let targetParity = vec2i(floor(input.position.xy)) & vec2i(1);
 if (parity.x != targetParity.x) {
  let neighbor = pixel + vec2f(f32(1 - 2 * parity.x), 0);
  derivatives.x = abs(contourAt(neighbor) - contourPosition);
 }
 if (parity.y == targetParity.y) {
  let neighbor = pixel + vec2f(0, f32(1 - 2 * parity.y));
  derivatives.y = abs(contourAt(neighbor) - contourPosition);
 }
 var derivative = derivatives.x + derivatives.y;
 derivative = max(derivative, 0.0001);
 let halfLineWidth = max(params.noise.w, 0.001) * 0.5 * derivative;
 let coverage = 1.0 - smoothstep(halfLineWidth, halfLineWidth + derivative, distanceToContour);
 let lineAlpha = params.lineColor.a * params.offset.z * coverage;
 let premultipliedLine = params.lineColor.rgb * lineAlpha;
 if (params.offset.w != 0.0) { return vec4f(premultipliedLine * texColor.a + texColor.rgb * (1.0 - lineAlpha), texColor.a); }
 return vec4f(premultipliedLine + texColor.rgb * (1.0 - lineAlpha), lineAlpha + texColor.a * (1.0 - lineAlpha));

}
`;

// src/contour-lines.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var DEFAULT_LINE_COLOR = "#ffffff";
var DEFAULT_LINE_WIDTH = 1.5;
var DEFAULT_SPACING = 36;
var DEFAULT_SCALE = 220;
var DEFAULT_COMPLEXITY = 0.65;
var DEFAULT_SMOOTHNESS = 0.55;
var DEFAULT_SEED = 0;
var DEFAULT_OFFSET_X = 0;
var DEFAULT_OFFSET_Y = 0;
var DEFAULT_OPACITY = 1;
var DEFAULT_MASK_TO_SOURCE_ALPHA = false;
var contourLinesSchema = {
  lineColor: {
    type: "color",
    default: DEFAULT_LINE_COLOR,
    description: "Line color"
  },
  lineWidth: {
    type: "number",
    min: 0.1,
    max: 20,
    step: 0.1,
    default: DEFAULT_LINE_WIDTH,
    description: "Line width",
    hiddenFromList: false
  },
  spacing: {
    type: "number",
    min: 1,
    max: 200,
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
    description: "Smoothness",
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
  opacity: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_OPACITY,
    description: "Opacity",
    hiddenFromList: false
  },
  maskToSourceAlpha: {
    type: "boolean",
    default: DEFAULT_MASK_TO_SOURCE_ALPHA,
    description: "Mask to source alpha"
  }
};
var resolve = (p) => ({
  lineColor: p.lineColor ?? DEFAULT_LINE_COLOR,
  lineWidth: p.lineWidth ?? DEFAULT_LINE_WIDTH,
  spacing: p.spacing ?? DEFAULT_SPACING,
  scale: p.scale ?? DEFAULT_SCALE,
  complexity: p.complexity ?? DEFAULT_COMPLEXITY,
  smoothness: p.smoothness ?? DEFAULT_SMOOTHNESS,
  seed: p.seed ?? DEFAULT_SEED,
  offsetX: p.offsetX ?? DEFAULT_OFFSET_X,
  offsetY: p.offsetY ?? DEFAULT_OFFSET_Y,
  opacity: p.opacity ?? DEFAULT_OPACITY,
  maskToSourceAlpha: p.maskToSourceAlpha ?? DEFAULT_MASK_TO_SOURCE_ALPHA
});
var validatePositive = (value, name) => {
  if (value <= 0) {
    throw new TypeError(`"${name}" must be greater than 0, but got ${JSON.stringify(value)}`);
  }
};
var validateContourLinesParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Contour lines");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalColor */ .gu)(params.lineColor, "lineColor");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.lineWidth, "lineWidth");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.spacing, "spacing");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.scale, "scale");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.complexity, "complexity");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.smoothness, "smoothness");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.seed, "seed");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.offsetX, "offsetX");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.offsetY, "offsetY");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.opacity, "opacity");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalBoolean */ .fX)(params.maskToSourceAlpha, "maskToSourceAlpha");
  const r = resolve(params);
  validatePositive(r.lineWidth, "lineWidth");
  validatePositive(r.spacing, "spacing");
  validatePositive(r.scale, "scale");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.complexity, "complexity");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.smoothness, "smoothness");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.opacity, "opacity");
};
var CONTOUR_LINES_VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;

void main() {
	vUv = aUv;
	gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var CONTOUR_LINES_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}
uniform vec4 uLineColor;
uniform float uLineWidth;
uniform float uSpacing;
uniform float uScale;
uniform float uComplexity;
uniform float uSmoothness;
uniform float uSeed;
uniform vec2 uOffset;
uniform float uOpacity;
uniform bool uMaskToSourceAlpha;

float hash(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33 + uSeed * 0.013);
	return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

	float a = hash(i);
	float b = hash(i + vec2(1.0, 0.0));
	float c = hash(i + vec2(0.0, 1.0));
	float d = hash(i + vec2(1.0, 1.0));

	return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
	float value = 0.0;
	float amplitude = 0.5;
	float totalAmplitude = 0.0;
	float persistence = mix(0.18, 0.58, clamp(uComplexity, 0.0, 1.0));
	float smoothness = clamp(uSmoothness, 0.0, 1.0);
	mat2 rotate = mat2(0.80, 0.60, -0.60, 0.80);

	for (int i = 0; i < 5; i++) {
		float octave = float(i) / 4.0;
		float detailWeight = mix(
			1.0,
			1.0 - smoothstep(0.15, 1.0, octave),
			smoothness
		);
		value += amplitude * detailWeight * valueNoise(p);
		totalAmplitude += amplitude * detailWeight;
		p = rotate * p * 2.04 + vec2(13.17, 7.31);
		amplitude *= persistence;
	}

	return value / totalAmplitude;
}

float contourAt(vec2 pixel) {
	vec2 pixelPosition = pixel + uOffset;
	float scale = max(uScale, 0.001);
	vec2 p = pixelPosition / scale + vec2(uSeed * 0.137, uSeed * 0.193);

	float complexity = clamp(uComplexity, 0.0, 1.0);
	float smoothness = clamp(uSmoothness, 0.0, 1.0);
	vec2 warp = vec2(
		fbm(p + vec2(5.2, 1.3)),
		fbm(p + vec2(1.7, 9.2))
	) - 0.5;
	float terrain = fbm(p + warp * complexity * mix(2.8, 1.2, smoothness));

	float levels = max(
		max(uContentRect.z, uContentRect.w) / (max(uSpacing, 0.001) * 2.0),
		1.0
	);
	return terrain * levels;
}

void main() {
	vec4 texColor = texture(uSource, vUv);
	vec2 pixel = texturePixelToElementPixelBottomLeft(gl_FragCoord.xy, uEffectTextureSize.y);
	float contourPosition = contourAt(pixel);
	float contourFraction = fract(contourPosition);
	float distanceToContour = min(contourFraction, 1.0 - contourFraction);
	vec2 derivatives = abs(vec2(dFdx(contourPosition), dFdy(contourPosition)));
	// Keep antialiasing on the element's original 2×2 pixel quads.
	vec2 parity = mod(floor(pixel), 2.0);
	vec2 targetParity = mod(floor(gl_FragCoord.xy), 2.0);
	if (parity.x != targetParity.x) {
		derivatives.x = abs(contourAt(pixel + vec2(1.0 - 2.0 * parity.x, 0.0)) - contourPosition);
	}
	if (parity.y != targetParity.y) {
		derivatives.y = abs(contourAt(pixel + vec2(0.0, 1.0 - 2.0 * parity.y)) - contourPosition);
	}
	float derivative = max(derivatives.x + derivatives.y, 0.0001);
	float halfLineWidth = max(uLineWidth, 0.001) * 0.5 * derivative;
	float coverage = 1.0 - smoothstep(
		halfLineWidth,
		halfLineWidth + derivative,
		distanceToContour
	);

	float lineAlpha = uLineColor.a * uOpacity * coverage;
	vec3 premultipliedLine = uLineColor.rgb * lineAlpha;

	if (uMaskToSourceAlpha) {
		fragColor = vec4(
			premultipliedLine * texColor.a + texColor.rgb * (1.0 - lineAlpha),
			texColor.a
		);
		return;
	}

	fragColor = vec4(
		premultipliedLine + texColor.rgb * (1.0 - lineAlpha),
		lineAlpha + texColor.a * (1.0 - lineAlpha)
	);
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
    throw new Error(`Contour lines shader compile failed: ${log ?? "(no log)"}`);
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
    throw new Error(`Contour lines program link failed: ${log ?? "(no log)"}`);
  }
  return program;
};
var createProgram = (gl, vertexSource, fragmentSource) => {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = linkProgram(gl, vs, fs);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return program;
};
var createTexture = (gl) => {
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
  return texture;
};
var setupContourLines = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl) {
    throw createWebGL2ContextError("contour lines effect");
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const program = createProgram(gl, CONTOUR_LINES_VS, CONTOUR_LINES_FS);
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
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", { willReadFrequently: true });
  if (!colorCtx) {
    throw new Error("Failed to acquire 2D context for color parsing");
  }
  return {
    gl,
    program,
    vao,
    vbo,
    sourceTexture: createTexture(gl),
    colorCtx,
    uniforms: {
      uSource: gl.getUniformLocation(program, "uSource"),
      uEffectTextureSize: gl.getUniformLocation(program, "uEffectTextureSize"),
      uContentRect: gl.getUniformLocation(program, "uContentRect"),
      uLineColor: gl.getUniformLocation(program, "uLineColor"),
      uLineWidth: gl.getUniformLocation(program, "uLineWidth"),
      uSpacing: gl.getUniformLocation(program, "uSpacing"),
      uScale: gl.getUniformLocation(program, "uScale"),
      uComplexity: gl.getUniformLocation(program, "uComplexity"),
      uSmoothness: gl.getUniformLocation(program, "uSmoothness"),
      uSeed: gl.getUniformLocation(program, "uSeed"),
      uOffset: gl.getUniformLocation(program, "uOffset"),
      uOpacity: gl.getUniformLocation(program, "uOpacity"),
      uMaskToSourceAlpha: gl.getUniformLocation(program, "uMaskToSourceAlpha")
    },
    cachedLineColor: "",
    cachedLineColorRgba: [255, 255, 255, 255]
  };
};
var contourLines = createEffect({
  type: "dev.remotion.effects.contourLines",
  label: "contourLines()",
  documentationLink: "https://www.remotion.dev/effects/contour-lines",
  calculateKey: (params) => {
    const r = resolve(params);
    const maskSuffix = r.maskToSourceAlpha ? "-mask-to-source-alpha" : "";
    return `contour-lines-${r.lineColor}-${r.lineWidth}-${r.spacing}-${r.scale}-${r.complexity}-${r.smoothness}-${r.seed}-${r.offsetX}-${r.offsetY}-${r.opacity}${maskSuffix}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuColors */ .o)(target, "contour-lines"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the contour-lines effect");
        const r = resolve(params);
        const colors = (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .getWebGpuColors */ .B)(state, [r.lineColor]);
        const uniformData = new Float32Array([
          width,
          height,
          r.spacing,
          r.scale,
          r.complexity,
          r.smoothness,
          r.seed,
          r.lineWidth,
          r.offsetX,
          r.offsetY,
          r.opacity,
          r.maskToSourceAlpha ? 1 : 0,
          colors[0] / 255,
          colors[1] / 255,
          colors[2] / 255,
          colors[3] / 255
        ]);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: CONTOUR_LINES_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => setupContourLines(target),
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
        const { gl, program, sourceTexture, uniforms, vao } = state;
        if (state.cachedLineColor !== r.lineColor) {
          state.cachedLineColor = r.lineColor;
          state.cachedLineColorRgba = (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .parseColorRgba */ .zp)(state.colorCtx, r.lineColor);
        }
        const [cr, cg, cb, ca] = state.cachedLineColorRgba;
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.useProgram(program);
        if (uniforms.uSource)
          gl.uniform1i(uniforms.uSource, 0);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setEffectCoordinateUniforms */ .zl)(gl, uniforms.uContentRect, uniforms.uEffectTextureSize, contentRect, width, height);
        if (uniforms.uLineColor) {
          gl.uniform4f(uniforms.uLineColor, cr / 255, cg / 255, cb / 255, ca / 255);
        }
        if (uniforms.uLineWidth)
          gl.uniform1f(uniforms.uLineWidth, r.lineWidth);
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
        if (uniforms.uOpacity)
          gl.uniform1f(uniforms.uOpacity, r.opacity);
        if (uniforms.uMaskToSourceAlpha)
          gl.uniform1i(uniforms.uMaskToSourceAlpha, r.maskToSourceAlpha ? 1 : 0);
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.useProgram(null);
      },
      cleanup: ({ gl, program, vao, vbo, sourceTexture }) => {
        gl.deleteTexture(sourceTexture);
        gl.deleteBuffer(vbo);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
      }
    })
  },
  schema: contourLinesSchema,
  validateParams: validateContourLinesParams
});



/***/ }

}]);
//# sourceMappingURL=9503.bundle.js.map