"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[2101],{

/***/ 2241
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   y: () => (/* binding */ createRectTransformImplementations)
/* harmony export */ });
/* harmony import */ var _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(9361);
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(1961);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6402);



// src/rect-transform-runtime.ts

var WEBGL_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec4 uRect;
void main() {
	vec2 p = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
	vec2 coverage = clamp(min(p + 0.5, uRect.xy + uRect.zw) - max(p - 0.5, uRect.xy), 0.0, 1.0);
	vec2 uv = (p - uRect.xy) / uRect.zw;
	if (any(lessThanEqual(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { fragColor = vec4(0.0); return; }
	fragColor = texture(uSource, vec2(uv.x, 1.0 - uv.y)) * min(coverage.x, coverage.y);
}
`;
var WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
struct Params {
	resolution: vec2f,
	padding: vec2f,
	rect: vec4f,
}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	let p = input.position.xy;
	let coverage = clamp(min(p + vec2f(0.5), params.rect.xy + params.rect.zw) - max(p - vec2f(0.5), params.rect.xy), vec2f(0), vec2f(1));
	let uv = (p - params.rect.xy) / params.rect.zw;
	if (any(uv <= vec2f(0)) || any(uv > vec2f(1))) { return vec4f(0); }
	return textureSampleLevel(source, sourceSampler, uv, 0) * min(coverage.x, coverage.y);
}
`;
var createRectTransformImplementations = (label, getRect) => ({
  webgl2: remotion__WEBPACK_IMPORTED_MODULE_2__.Internals.createEffectImplementation({
    setup: (target) => (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupSinglePass */ .zE)(target, WEBGL_SHADER, label, ["uResolution", "uRect"]),
    apply: ({
      source,
      width,
      height,
      contentRect,
      params,
      state,
      flipSourceY
    }) => {
      const rect = getRect(params, width, height, contentRect);
      (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .prepareSinglePassSource */ .yc)({
        state,
        source,
        width,
        height,
        flipSourceY
      });
      state.gl.uniform2f(state.uniforms.uResolution, width, height);
      state.gl.uniform4f(state.uniforms.uRect, rect.x, rect.y, rect.width, rect.height);
      (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .drawSinglePass */ .CT)(state);
    },
    cleanup: _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupSinglePass */ .ww
  }),
  webgpu: remotion__WEBPACK_IMPORTED_MODULE_2__.Internals.createEffectImplementation({
    setup: (target) => (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuSinglePass */ .DS)(target, label),
    apply: ({ source, width, height, contentRect, params, state, gpuDevice }) => {
      if (!gpuDevice) {
        throw new Error(`A WebGPU device is required for the ${label} effect`);
      }
      const rect = getRect(params, width, height, contentRect);
      (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .applyWebGpuSinglePass */ .UI)({
        state,
        source,
        width,
        height,
        device: gpuDevice,
        shader: WEBGPU_SHADER,
        uniformData: new Float32Array([
          width,
          height,
          0,
          0,
          rect.x,
          rect.y,
          rect.width,
          rect.height
        ])
      });
    },
    cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__/* .cleanupWebGpuSinglePass */ .Gl
  })
});




/***/ },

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

/***/ 2101
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   uvTranslate: () => (/* binding */ uvTranslate),
/* harmony export */   xyTranslate: () => (/* binding */ xyTranslate)
/* harmony export */ });
/* harmony import */ var _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(9361);
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(1961);
/* harmony import */ var _index_vhyajh3z_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(2241);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_5__ = __webpack_require__(6402);






// src/translate/index.ts

var { createEffect } = remotion__WEBPACK_IMPORTED_MODULE_5__.Internals;
var xyTranslateSchema = {
  x: {
    type: "number",
    step: 1,
    default: 0,
    description: "X",
    hiddenFromList: false
  },
  y: {
    type: "number",
    step: 1,
    default: 0,
    description: "Y",
    hiddenFromList: false
  }
};
var uvTranslateSchema = {
  u: {
    type: "number",
    step: 0.01,
    default: 0,
    description: "U",
    hiddenFromList: false
  },
  v: {
    type: "number",
    step: 0.01,
    default: 0,
    description: "V",
    hiddenFromList: false
  }
};
var resolveXyTranslate = (params) => ({
  x: params.x ?? 0,
  y: params.y ?? 0
});
var resolveUvTranslate = (params) => ({
  u: params.u ?? 0,
  v: params.v ?? 0
});
var validateXyTranslateParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_4__/* .assertEffectParamsObject */ .db)(params, "xyTranslate");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalFiniteNumber */ .FC)(params.x, "x");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalFiniteNumber */ .FC)(params.y, "y");
};
var validateUvTranslateParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_4__/* .assertEffectParamsObject */ .db)(params, "uvTranslate");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalFiniteNumber */ .FC)(params.u, "u");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalFiniteNumber */ .FC)(params.v, "v");
};
var applyTranslate = ({
  source,
  target,
  width,
  height,
  x,
  y
}) => {
  const ctx = target.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D context for translate effect. The canvas may have been assigned a different context type.");
  }
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, x, y, width, height);
};
var xyTranslate = createEffect({
  type: "dev.remotion.effects.xyTranslate",
  label: "xyTranslate()",
  documentationLink: "https://www.remotion.dev/effects/xy-translate",
  calculateKey: (params) => {
    const r = resolveXyTranslate(params);
    return `xy-translate-${r.x}-${r.y}`;
  },
  implementations: {
    ...(0,_index_vhyajh3z_mjs__WEBPACK_IMPORTED_MODULE_2__/* .createRectTransformImplementations */ .y)("xyTranslate", (params, width, height) => {
      const r = resolveXyTranslate(params);
      return { x: r.x, y: r.y, width, height };
    }),
    "2d": remotion__WEBPACK_IMPORTED_MODULE_5__.Internals.createEffectImplementation({
      setup: () => null,
      apply: ({ source, target, width, height, params }) => {
        const r = resolveXyTranslate(params);
        applyTranslate({
          source,
          target,
          width,
          height,
          x: r.x,
          y: r.y
        });
      },
      cleanup: () => {
        return;
      }
    })
  },
  schema: xyTranslateSchema,
  validateParams: validateXyTranslateParams
});
var uvTranslate = createEffect({
  type: "dev.remotion.effects.uvTranslate",
  label: "uvTranslate()",
  documentationLink: "https://www.remotion.dev/effects/uv-translate",
  calculateKey: (params) => {
    const r = resolveUvTranslate(params);
    return `uv-translate-${r.u}-${r.v}`;
  },
  implementations: {
    ...(0,_index_vhyajh3z_mjs__WEBPACK_IMPORTED_MODULE_2__/* .createRectTransformImplementations */ .y)("uvTranslate", (params, width, height, contentRect) => {
      const r = resolveUvTranslate(params);
      return {
        x: r.u * contentRect.width,
        y: r.v * contentRect.height,
        width,
        height
      };
    }),
    "2d": remotion__WEBPACK_IMPORTED_MODULE_5__.Internals.createEffectImplementation({
      setup: () => null,
      apply: ({ source, target, width, height, contentRect, params }) => {
        const r = resolveUvTranslate(params);
        applyTranslate({
          source,
          target,
          width,
          height,
          x: r.u * contentRect.width,
          y: r.v * contentRect.height
        });
      },
      cleanup: () => {
        return;
      }
    })
  },
  schema: uvTranslateSchema,
  validateParams: validateUvTranslateParams
});



/***/ }

}]);
//# sourceMappingURL=2101.bundle.js.map