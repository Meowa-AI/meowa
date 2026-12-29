"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[708],{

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

/***/ 708
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   irisWipe: () => (/* binding */ irisWipe),
/* harmony export */   irisWipeSchema: () => (/* binding */ irisWipeSchema)
/* harmony export */ });
/* harmony import */ var _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(9361);
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(1961);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/iris-wipe.ts

var { createEffect } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var DEFAULT_CENTER = [0.5, 0.5];
var DEFAULT_POINTS = 6;
var DEFAULT_OUTER_RADIUS = 0;
var DEFAULT_USE_INNER_RADIUS = false;
var DEFAULT_INNER_RADIUS = 0;
var DEFAULT_ROTATION = 0;
var DEFAULT_FEATHER = 0;
var irisWipeSchema = {
  center: {
    type: "uv-coordinate",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_CENTER,
    description: "Center"
  },
  points: {
    type: "number",
    min: 3,
    max: 64,
    step: 1,
    integer: true,
    default: DEFAULT_POINTS,
    description: "Points",
    hiddenFromList: false
  },
  outerRadius: {
    type: "number",
    min: 0,
    max: 2000,
    step: 1,
    default: DEFAULT_OUTER_RADIUS,
    description: "Outer radius",
    hiddenFromList: false
  },
  useInnerRadius: {
    type: "boolean",
    default: DEFAULT_USE_INNER_RADIUS,
    description: "Use inner radius"
  },
  innerRadius: {
    type: "number",
    min: 0,
    max: 2000,
    step: 1,
    default: DEFAULT_INNER_RADIUS,
    description: "Inner radius",
    hiddenFromList: false
  },
  rotation: {
    type: "rotation-degrees",
    step: 1,
    default: DEFAULT_ROTATION,
    description: "Rotation"
  },
  feather: {
    type: "number",
    min: 0,
    max: 500,
    step: 1,
    default: DEFAULT_FEATHER,
    description: "Feather",
    hiddenFromList: false
  }
};
var resolve = (params) => ({
  center: params.center ?? DEFAULT_CENTER,
  points: params.points ?? DEFAULT_POINTS,
  outerRadius: params.outerRadius ?? DEFAULT_OUTER_RADIUS,
  useInnerRadius: params.useInnerRadius ?? DEFAULT_USE_INNER_RADIUS,
  innerRadius: params.innerRadius ?? DEFAULT_INNER_RADIUS,
  rotation: params.rotation ?? DEFAULT_ROTATION,
  feather: params.feather ?? DEFAULT_FEATHER
});
var validateIrisWipeParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Iris wipe");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.points, "points");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.outerRadius, "outerRadius");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalBoolean */ .fX)(params.useInnerRadius, "useInnerRadius");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.innerRadius, "innerRadius");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.rotation, "rotation");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.feather, "feather");
  if (params.center !== undefined) {
    if (!Array.isArray(params.center) || params.center.length !== 2) {
      throw new TypeError('"center" must be a [number, number] tuple');
    }
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.center[0], "center[0]");
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.center[1], "center[1]");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(params.center[0], "center[0]");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(params.center[1], "center[1]");
  }
  const r = resolve(params);
  if (!Number.isInteger(r.points) || r.points < 3 || r.points > 64) {
    throw new TypeError(`"points" must be an integer between 3 and 64, but got ${JSON.stringify(r.points)}`);
  }
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateNonNegative */ .XP)(r.outerRadius, "outerRadius");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateNonNegative */ .XP)(r.innerRadius, "innerRadius");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateNonNegative */ .XP)(r.feather, "feather");
};
var FRAGMENT_SHADER = `#version 300 es
precision highp float;
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .EFFECT_COORDINATES_GLSL */ .lI}

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform int uPoints;
uniform float uOuterRadius;
uniform bool uUseInnerRadius;
uniform float uInnerRadius;
uniform float uRotation;
uniform float uFeather;

const float TAU = 6.283185307179586;

float cross2d(vec2 a, vec2 b) {
	return a.x * b.y - a.y * b.x;
}

void main() {
	vec4 source = texture(uSource, vUv);
	if (uOuterRadius <= 0.0) {
		fragColor = source;
		return;
	}

	vec2 position = (textureUvToElementUv(vec2(vUv.x, 1.0 - vUv.y), uResolution) - uCenter) * uContentRect.zw;
	float radius = length(position);
	float innerRadius = uUseInnerRadius ? uInnerRadius : uOuterRadius;
	float boundary = min(uOuterRadius, innerRadius);
	if (radius > 0.000001) {
		float vertexCount = float(uPoints) * (uUseInnerRadius ? 2.0 : 1.0);
		float angleStep = TAU / vertexCount;
		float angle = mod(atan(position.x, -position.y) - uRotation, TAU);
		float index = min(floor(angle / angleStep), vertexCount - 1.0);
		float firstRadius = uUseInnerRadius && mod(index, 2.0) == 1.0
			? innerRadius : uOuterRadius;
		float secondRadius = uUseInnerRadius && mod(index + 1.0, 2.0) == 1.0
			? innerRadius : uOuterRadius;
		float firstAngle = uRotation + index * angleStep;
		float secondAngle = firstAngle + angleStep;
		vec2 first = firstRadius * vec2(sin(firstAngle), -cos(firstAngle));
		vec2 second = secondRadius * vec2(sin(secondAngle), -cos(secondAngle));
		vec2 edge = second - first;
		float denominator = cross2d(position / radius, edge);
		boundary = abs(denominator) < 0.000001
			? uOuterRadius : cross2d(first, edge) / denominator;
	}

	float mask = uFeather > 0.0
		? clamp((radius - boundary) / uFeather + 0.5, 0.0, 1.0)
		: step(boundary, radius);
	fragColor = source * mask;
}
`;
var WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
// Polygon and star geometry adapted from EffectCraft; see THIRD_PARTY_LICENSES.md.
struct Params { resolutionCenter: vec4f, radii: vec4f, controls: vec4f, }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
fn cross2d(a: vec2f, b: vec2f) -> f32 { return a.x * b.y - a.y * b.x; }
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	let color = textureSampleLevel(source, sourceSampler, input.uv, 0);
	let outerRadius = params.radii.y;
	if (outerRadius <= 0.0) { return color; }
	let position = (textureUvToElementUv(input.uv, params.resolutionCenter.xy) - params.resolutionCenter.zw) * effectGeometry.contentRect.zw;
	let radius = length(position);
	let useInnerRadius = params.radii.z != 0.0;
	let innerRadius = select(outerRadius, params.radii.w, useInnerRadius);
	var boundary = min(outerRadius, innerRadius);
	if (radius > 0.000001) {
		let vertexCount = params.radii.x * select(1.0, 2.0, useInnerRadius);
		let angleStep = 6.283185307179586 / vertexCount;
		// Avoid the implementation-dependent atan2 result at a signed-zero X argument.
		var polarAngle = atan2(position.x, -position.y);
		if (position.y == 0.0) { polarAngle = select(-1.5707963267948966, 1.5707963267948966, position.x >= 0.0); }
		let rawAngle = polarAngle - params.controls.x;
		let angle = rawAngle - 6.283185307179586 * floor(rawAngle / 6.283185307179586);
		let index = min(floor(angle / angleStep), vertexCount - 1.0);
		let firstRadius = select(outerRadius, innerRadius, useInnerRadius && index % 2.0 == 1.0);
		let secondRadius = select(outerRadius, innerRadius, useInnerRadius && (index + 1.0) % 2.0 == 1.0);
		let firstAngle = params.controls.x + index * angleStep;
		let secondAngle = firstAngle + angleStep;
		let first = firstRadius * vec2f(sin(firstAngle), -cos(firstAngle));
		let second = secondRadius * vec2f(sin(secondAngle), -cos(secondAngle));
		let edge = second - first;
		let denominator = cross2d(position / radius, edge);
		boundary = outerRadius;
		if (abs(denominator) >= 0.000001) { boundary = cross2d(first, edge) / denominator; }
	}
	var mask = step(boundary, radius);
	if (params.controls.y > 0.0) { mask = clamp((radius - boundary) / params.controls.y + 0.5, 0.0, 1.0); }
	return color * mask;
}
`;
var irisWipe = createEffect({
  type: "remotion/iris-wipe",
  label: "irisWipe()",
  documentationLink: "https://www.remotion.dev/effects/iris-wipe",
  calculateKey: (params) => {
    const r = resolve(params);
    return `iris-wipe-${r.center.join(":")}-${r.points}-${r.outerRadius}-${r.useInnerRadius}-${r.innerRadius}-${r.rotation}-${r.feather}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuSinglePass */ .DS)(target, "iris-wipe"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice) {
          throw new Error("A WebGPU device is required for the iris-wipe effect");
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
            width,
            height,
            r.center[0],
            r.center[1],
            r.points,
            r.outerRadius,
            r.useInnerRadius ? 1 : 0,
            r.innerRadius,
            r.rotation % 360 * Math.PI / 180,
            r.feather,
            0,
            0
          ])
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupSinglePass */ .zE)(target, FRAGMENT_SHADER, "iris wipe", [
        "uResolution",
        "uCenter",
        "uPoints",
        "uOuterRadius",
        "uUseInnerRadius",
        "uInnerRadius",
        "uRotation",
        "uFeather"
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
        if (uniforms.uResolution)
          gl.uniform2f(uniforms.uResolution, width, height);
        if (uniforms.uCenter)
          gl.uniform2f(uniforms.uCenter, r.center[0], r.center[1]);
        if (uniforms.uPoints)
          gl.uniform1i(uniforms.uPoints, r.points);
        if (uniforms.uOuterRadius)
          gl.uniform1f(uniforms.uOuterRadius, r.outerRadius);
        if (uniforms.uUseInnerRadius)
          gl.uniform1i(uniforms.uUseInnerRadius, r.useInnerRadius ? 1 : 0);
        if (uniforms.uInnerRadius)
          gl.uniform1f(uniforms.uInnerRadius, r.innerRadius);
        if (uniforms.uRotation)
          gl.uniform1f(uniforms.uRotation, r.rotation % 360 * Math.PI / 180);
        if (uniforms.uFeather)
          gl.uniform1f(uniforms.uFeather, r.feather);
        (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .drawSinglePass */ .CT)(state);
      },
      cleanup: _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupSinglePass */ .ww
    })
  },
  schema: irisWipeSchema,
  validateParams: validateIrisWipeParams
});



/***/ }

}]);
//# sourceMappingURL=708.bundle.js.map