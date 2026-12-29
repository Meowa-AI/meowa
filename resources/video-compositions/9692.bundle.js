"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[9692],{

/***/ 6021
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   $j: () => (/* binding */ DEFAULT_BRIGHTNESS_AMOUNT),
/* harmony export */   FC: () => (/* binding */ assertOptionalFiniteNumber),
/* harmony export */   HQ: () => (/* binding */ colorAmountSchema),
/* harmony export */   J: () => (/* binding */ brightnessAmountSchema),
/* harmony export */   Oj: () => (/* binding */ clampColorChannel),
/* harmony export */   PQ: () => (/* binding */ DEFAULT_AMOUNT),
/* harmony export */   XP: () => (/* binding */ validateNonNegative),
/* harmony export */   Xb: () => (/* binding */ hueDegreesSchema),
/* harmony export */   cz: () => (/* binding */ validateSignedUnitInterval),
/* harmony export */   n7: () => (/* binding */ DEFAULT_HUE_DEGREES),
/* harmony export */   y0: () => (/* binding */ colorMultiplierSchema),
/* harmony export */   yk: () => (/* binding */ validateUnitInterval),
/* harmony export */   zp: () => (/* binding */ parseColorRgba)
/* harmony export */ });
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1515);


// src/color-utils.ts
var DEFAULT_AMOUNT = 1;
var DEFAULT_BRIGHTNESS_AMOUNT = 0;
var DEFAULT_HUE_DEGREES = 0;
var colorAmountSchema = {
  type: "number",
  min: 0,
  max: 1,
  step: 0.01,
  default: DEFAULT_AMOUNT,
  description: "Amount",
  hiddenFromList: false
};
var colorMultiplierSchema = {
  type: "number",
  min: 0,
  step: 0.01,
  default: DEFAULT_AMOUNT,
  description: "Amount",
  hiddenFromList: false
};
var brightnessAmountSchema = {
  type: "number",
  min: -1,
  max: 1,
  step: 0.01,
  default: DEFAULT_BRIGHTNESS_AMOUNT,
  description: "Amount",
  hiddenFromList: false
};
var hueDegreesSchema = {
  type: "rotation-degrees",
  step: 1,
  default: DEFAULT_HUE_DEGREES,
  description: "Degrees"
};
var assertOptionalFiniteNumber = (value, name) => {
  if (value === undefined) {
    return;
  }
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_0__/* .assertRequiredFiniteNumber */ .c1)(value, name);
};
var validateUnitInterval = (value, name) => {
  if (value < 0) {
    throw new TypeError(`"${name}" must be >= 0, but got ${JSON.stringify(value)}`);
  }
  if (value > 1) {
    throw new TypeError(`"${name}" must be <= 1, but got ${JSON.stringify(value)}`);
  }
};
var validateNonNegative = (value, name) => {
  if (value < 0) {
    throw new TypeError(`"${name}" must be >= 0, but got ${JSON.stringify(value)}`);
  }
};
var validateSignedUnitInterval = (value, name) => {
  if (value < -1) {
    throw new TypeError(`"${name}" must be >= -1, but got ${JSON.stringify(value)}`);
  }
  if (value > 1) {
    throw new TypeError(`"${name}" must be <= 1, but got ${JSON.stringify(value)}`);
  }
};
var clampColorChannel = (value) => {
  return Math.max(0, Math.min(255, value));
};
var parseColorRgba = (ctx, color) => {
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const { data } = ctx.getImageData(0, 0, 1, 1);
  return [data[0], data[1], data[2], data[3]];
};




/***/ },

/***/ 7311
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   radialWipe: () => (/* binding */ radialWipe)
/* harmony export */ });
/* harmony import */ var _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(9361);
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(1961);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/radial-wipe.ts

var DEFAULT_PROGRESS = 0;
var DEFAULT_START_ANGLE = 0;
var DEFAULT_CENTER = [0.5, 0.5];
var DEFAULT_DIRECTION = "clockwise";
var DEFAULT_FEATHER = 0;
var DIRECTIONS = ["clockwise", "counterclockwise", "both"];
var radialWipeSchema = {
  progress: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_PROGRESS,
    description: "Progress",
    hiddenFromList: false
  },
  startAngle: {
    type: "rotation-degrees",
    step: 1,
    default: DEFAULT_START_ANGLE,
    description: "Start angle"
  },
  center: {
    type: "uv-coordinate",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_CENTER,
    description: "Center"
  },
  direction: {
    type: "enum",
    variants: { clockwise: {}, counterclockwise: {}, both: {} },
    default: DEFAULT_DIRECTION,
    description: "Direction"
  },
  feather: {
    type: "number",
    min: 0,
    max: 360,
    step: 1,
    default: DEFAULT_FEATHER,
    description: "Feather",
    hiddenFromList: false
  }
};
var resolve = (p) => ({
  progress: p.progress ?? DEFAULT_PROGRESS,
  startAngle: p.startAngle ?? DEFAULT_START_ANGLE,
  center: p.center ?? DEFAULT_CENTER,
  direction: p.direction ?? DEFAULT_DIRECTION,
  feather: p.feather ?? DEFAULT_FEATHER
});
var FRAGMENT_SHADER = `#version 300 es
precision highp float;
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .EFFECT_COORDINATES_GLSL */ .lI}
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;
uniform vec2 uCenter;
uniform float uStartAngle;
uniform float uProgress;
uniform float uFeather;
uniform int uDirection;

void main() {
	vec4 source = texture(uSource, vUv);
	if (uProgress <= 0.0) { fragColor = source; return; }
	if (uProgress >= 1.0) { fragColor = vec4(0.0); return; }
	vec2 pixel = vec2(gl_FragCoord.x, uEffectTextureSize.y - gl_FragCoord.y) - uContentRect.xy;
	vec2 delta = pixel - uCenter * uContentRect.zw;
	// atan(0, 0) is undefined; the center belongs to the erased sector.
	if (dot(delta, delta) == 0.0) { fragColor = vec4(0.0); return; }
	float polarAngle = delta.y == 0.0 ? (delta.x > 0.0 ? 90.0 : -90.0)
		: degrees(atan(delta.x, -delta.y));
	float angle = mod(polarAngle - uStartAngle, 360.0);
	float sweep = 360.0;
	if (uDirection == 1) angle = 360.0 - angle;
	if (uDirection == 2) { angle = min(angle, 360.0 - angle); sweep = 180.0; }
	float distance = angle - uProgress * sweep;
	float mask = uFeather > 0.0 ? clamp(distance / uFeather + 0.5, 0.0, 1.0) : step(0.0, distance);
	fragColor = source * mask;
}
`;
var WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
struct Params { controls: vec4f, center: vec2f, }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	let color = textureSampleLevel(source, sourceSampler, input.uv, 0);
	let progress = params.controls.y;
	if (progress <= 0.0) { return color; }
	if (progress >= 1.0) { return vec4f(0); }
	let pixel = input.position.xy - effectGeometry.contentRect.xy;
	let delta = pixel - params.center * effectGeometry.contentRect.zw;
	if (dot(delta, delta) == 0.0) { return vec4f(0); }
	// Avoid the implementation-dependent atan2 result at a signed-zero X argument.
	var polarAngle = atan2(delta.x, -delta.y);
	if (delta.y == 0.0) { polarAngle = select(-1.5707963267948966, 1.5707963267948966, delta.x >= 0.0); }
	let rawAngle = degrees(polarAngle) - params.controls.x;
	var angle = rawAngle - 360.0 * floor(rawAngle / 360.0);
	var sweep = 360.0;
	if (params.controls.w == 1.0) { angle = 360.0 - angle; }
	if (params.controls.w == 2.0) { angle = min(angle, 360.0 - angle); sweep = 180.0; }
	let distance = angle - progress * sweep;
	var mask = step(0.0, distance);
	if (params.controls.z > 0.0) { mask = clamp(distance / params.controls.z + 0.5, 0.0, 1.0); }
	return color * mask;
}
`;
var radialWipe = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffect({
  type: "remotion/radial-wipe",
  label: "radialWipe()",
  documentationLink: "https://www.remotion.dev/effects/radial-wipe",
  calculateKey: (params) => `radial-wipe-${JSON.stringify(resolve(params))}`,
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuSinglePass */ .DS)(target, "radial-wipe"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice) {
          throw new Error("A WebGPU device is required for the radial-wipe effect");
        }
        const r = resolve(params);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .applyWebGpuSinglePass */ .UI)({
          source,
          width,
          height,
          state,
          device: gpuDevice,
          shader: WEBGPU_SHADER,
          uniformData: new Float32Array([
            r.startAngle % 360,
            r.progress,
            r.feather,
            DIRECTIONS.indexOf(r.direction),
            r.center[0],
            r.center[1],
            0,
            0
          ])
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupSinglePass */ .zE)(target, FRAGMENT_SHADER, "radial wipe", [
        "uCenter",
        "uStartAngle",
        "uProgress",
        "uFeather",
        "uDirection"
      ]),
      apply: ({ source, width, height, params, state, flipSourceY }) => {
        const r = resolve(params);
        const { gl, uniforms } = state;
        (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .prepareSinglePassSource */ .yc)({
          state,
          source,
          width,
          height,
          flipSourceY
        });
        gl.uniform2f(uniforms.uCenter, r.center[0], r.center[1]);
        gl.uniform1f(uniforms.uStartAngle, r.startAngle % 360);
        gl.uniform1f(uniforms.uProgress, r.progress);
        gl.uniform1f(uniforms.uFeather, r.feather);
        gl.uniform1i(uniforms.uDirection, DIRECTIONS.indexOf(r.direction));
        (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .drawSinglePass */ .CT)(state);
      },
      cleanup: _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupSinglePass */ .ww
    })
  },
  schema: radialWipeSchema,
  validateParams: (params) => {
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Radial wipe");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.progress, "progress");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.startAngle, "startAngle");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.feather, "feather");
    if (params.center !== undefined) {
      if (!Array.isArray(params.center) || params.center.length !== 2) {
        throw new TypeError('"center" must be a tuple of two finite numbers');
      }
      (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.center[0], "center[0]");
      (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.center[1], "center[1]");
    }
    const r = resolve(params);
    if (params.direction !== undefined && !DIRECTIONS.includes(params.direction)) {
      throw new TypeError('"direction" must be "clockwise", "counterclockwise" or "both"');
    }
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.progress, "progress");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.center[0], "center[0]");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.center[1], "center[1]");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateNonNegative */ .XP)(r.feather, "feather");
    if (r.feather > 360)
      throw new TypeError('"feather" must be at most 360');
  }
});



/***/ }

}]);
//# sourceMappingURL=9692.bundle.js.map