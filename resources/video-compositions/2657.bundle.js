"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[2657],{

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

/***/ 2657
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   scale: () => (/* binding */ scale)
/* harmony export */ });
/* harmony import */ var _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(9361);
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(1961);
/* harmony import */ var _index_vhyajh3z_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(2241);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/scale/index.ts

var { createEffect } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var scaleSchema = {
  scale: {
    type: "number",
    min: 0.1,
    max: 10,
    step: 0.1,
    default: 1,
    description: "Factor",
    hiddenFromList: false,
    defaultKeyframeOutput: "perceptual-scale"
  },
  horizontal: {
    type: "boolean",
    default: true,
    description: "Horizontal"
  },
  vertical: {
    type: "boolean",
    default: true,
    description: "Vertical"
  }
};
var resolve = (p) => ({
  scale: p.scale,
  horizontal: p.horizontal ?? true,
  vertical: p.vertical ?? true
});
var validateScaleParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Scale");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.scale, "scale");
  if (typeof params.horizontal !== "undefined" && typeof params.horizontal !== "boolean") {
    throw new TypeError(`"horizontal" must be a boolean, but got ${JSON.stringify(params.horizontal)}`);
  }
  if (typeof params.vertical !== "undefined" && typeof params.vertical !== "boolean") {
    throw new TypeError(`"vertical" must be a boolean, but got ${JSON.stringify(params.vertical)}`);
  }
  const resolved = resolve(params);
  if (resolved.scale <= 0) {
    throw new TypeError(`"scale" must be greater than 0, but got ${JSON.stringify(resolved.scale)}`);
  }
};
var scale = createEffect({
  type: "dev.remotion.effects.scale",
  label: "scale()",
  documentationLink: "https://www.remotion.dev/effects/scale",
  calculateKey: (params) => {
    const r = resolve(params);
    return `scale-${r.scale}-${r.horizontal}-${r.vertical}`;
  },
  implementations: {
    ...(0,_index_vhyajh3z_mjs__WEBPACK_IMPORTED_MODULE_2__/* .createRectTransformImplementations */ .y)("scale", (params, width, height, contentRect) => {
      const r = resolve(params);
      const scaleX = r.horizontal ? r.scale : 1;
      const scaleY = r.vertical ? r.scale : 1;
      return {
        x: (contentRect.x + contentRect.width / 2) * (1 - scaleX),
        y: (contentRect.y + contentRect.height / 2) * (1 - scaleY),
        width: width * scaleX,
        height: height * scaleY
      };
    }),
    "2d": remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: () => null,
      apply: ({ source, target, width, height, contentRect, params }) => {
        const ctx = target.getContext("2d");
        if (!ctx) {
          throw new Error("Failed to acquire 2D context for scale effect. The canvas may have been assigned a different context type.");
        }
        const r = resolve(params);
        const scaleX = r.horizontal ? r.scale : 1;
        const scaleY = r.vertical ? r.scale : 1;
        if (scaleX === 1 && scaleY === 1) {
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(source, 0, 0, width, height);
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.save();
        const centerX = contentRect.x + contentRect.width / 2;
        const centerY = contentRect.y + contentRect.height / 2;
        ctx.translate(centerX, centerY);
        ctx.scale(scaleX, scaleY);
        ctx.translate(-centerX, -centerY);
        ctx.drawImage(source, 0, 0, width, height);
        ctx.restore();
      },
      cleanup: () => {
        return;
      }
    })
  },
  schema: scaleSchema,
  validateParams: validateScaleParams
});



/***/ }

}]);
//# sourceMappingURL=2657.bundle.js.map