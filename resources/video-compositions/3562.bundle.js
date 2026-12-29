"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[3562],{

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

/***/ 3562
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   magnify: () => (/* binding */ magnify)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(9361);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/magnify.ts


// src/magnify/shader.ts
var MAGNIFY_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}

in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;
uniform vec2 uCenter;
uniform float uMagnification;
uniform float uSize;
uniform float uFeather;
uniform float uOpacity;
uniform bool uSquare;
uniform int uScaling;
uniform bool uIsolated;

vec4 pixelAt(ivec2 localPixel) {
	ivec2 p = localPixel + ivec2(floor(uContentRect.xy));
	if (any(lessThan(p, ivec2(0))) || any(greaterThanEqual(p, textureSize(uSource, 0)))) {
		return vec4(0.0);
	}
	return texelFetch(uSource, ivec2(p.x, textureSize(uSource, 0).y - 1 - p.y), 0);
}

vec4 cubicWeights(float t) {
	float t2 = t * t;
	float t3 = t2 * t;
	return vec4(-0.5 * t3 + t2 - 0.5 * t,
		1.5 * t3 - 2.5 * t2 + 1.0,
		-1.5 * t3 + 2.0 * t2 + 0.5 * t,
		0.5 * t3 - 0.5 * t2);
}

vec4 sampleMagnified(vec2 p, vec2 position) {
	if (uScaling == 0) return pixelAt(ivec2(floor(p)));
	if (uScaling == 2) {
		uvec2 xy = uvec2(ivec2(floor(position)));
		uvec2 h = (xy.x ^ (xy.y + uvec2(1048576u, 2097152u))) * 1664525u + 1013904223u;
		h = (h ^ (h >> 16u)) * 2246822519u;
		vec2 jitter = (vec2(h ^ (h >> 13u)) / 4294967295.0 - 0.5) * max(1.0 - 1.0 / uMagnification, 0.0);
		vec2 q = floor(p) + jitter;
		ivec2 base = ivec2(floor(q));
		vec2 f = fract(q);
		return mix(mix(pixelAt(base), pixelAt(base + ivec2(1, 0)), f.x),
			mix(pixelAt(base + ivec2(0, 1)), pixelAt(base + ivec2(1, 1)), f.x), f.y);
	}
	vec2 q = p - 0.5;
	ivec2 base = ivec2(floor(q));
	vec4 wx = cubicWeights(fract(q.x));
	vec4 wy = cubicWeights(fract(q.y));
	vec4 color = vec4(0.0);
	for (int y = 0; y < 4; y++) {
		for (int x = 0; x < 4; x++) {
			color += pixelAt(base + ivec2(x - 1, y - 1)) * wx[x] * wy[y];
		}
	}
	float alpha = clamp(color.a, 0.0, 1.0);
	return vec4(clamp(color.rgb, vec3(0.0), vec3(alpha)), alpha);
}

void main() {
	vec4 original = texture(uSource, vUv);
	vec2 pixel = vec2(gl_FragCoord.x, uEffectTextureSize.y - gl_FragCoord.y) - uContentRect.xy;
	vec2 center = uCenter * uContentRect.zw;
	vec2 offset = pixel - center;
	float distance = uSquare ? max(abs(offset.x), abs(offset.y)) : length(offset);
	float weight = 0.0;
	if (uSize > 0.0) {
		weight = uFeather > 0.0
			? 1.0 - smoothstep(uSize - uFeather, uSize, distance)
			: clamp(uSize - distance + 0.5, 0.0, 1.0);
	}
	weight *= uOpacity;
	if (weight <= 0.0) {
		fragColor = uIsolated ? vec4(0.0) : original;
		return;
	}
	// Resolve filtering in element pixels before adding the integer texture origin.
	vec2 sourcePixel = fract(uContentRect.xy) + center + offset / uMagnification;
	vec4 magnified = uMagnification == 1.0 ? original
		: sampleMagnified(sourcePixel, pixel);
	fragColor = uIsolated ? magnified * weight : mix(original, magnified, weight);
}
`;

// src/magnify/webgpu-shader.ts
var MAGNIFY_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
struct Params {
	center: vec4f,
	lens: vec4f,
	modes: vec4f,
}

fn pixelAt(localPixel: vec2i) -> vec4f {
	let p = localPixel + vec2i(floor(effectGeometry.contentRect.xy));
	if (any(p < vec2i(0)) || any(p >= vec2i(textureDimensions(source)))) {
		return vec4f(0);
	}
	return textureLoad(source, p, 0);
}

fn cubicWeights(t: f32) -> vec4f {
	let t2 = t * t;
	let t3 = t2 * t;
	return vec4f(-0.5 * t3 + t2 - 0.5 * t,
		1.5 * t3 - 2.5 * t2 + 1.0,
		-1.5 * t3 + 2.0 * t2 + 0.5 * t,
		0.5 * t3 - 0.5 * t2);
}

fn sampleMagnified(p: vec2f, position: vec2f) -> vec4f {
	if (params.modes.y == 0) { return pixelAt(vec2i(floor(p))); }
	if (params.modes.y == 2) {
		let xy = bitcast<vec2u>(vec2i(floor(position)));
		var h = (vec2u(xy.x) ^ (vec2u(xy.y) + vec2u(1048576u, 2097152u))) * 1664525u + 1013904223u;
		h = (h ^ (h >> vec2u(16u))) * 2246822519u;
		let jitter = (vec2f(h ^ (h >> vec2u(13u))) / 4294967295.0 - 0.5) * max(1.0 - 1.0 / params.lens.x, 0.0);
		let q = floor(p) + jitter;
		let base = vec2i(floor(q));
		let f = fract(q);
		return mix(mix(pixelAt(base), pixelAt(base + vec2i(1, 0)), f.x),
			mix(pixelAt(base + vec2i(0, 1)), pixelAt(base + vec2i(1, 1)), f.x), f.y);
	}
	let q = p - 0.5;
	let base = vec2i(floor(q));
	let wx = cubicWeights(fract(q.x));
	let wy = cubicWeights(fract(q.y));
	var color = vec4f(0);
	for (var y = 0; y < 4; y++) {
		for (var x = 0; x < 4; x++) {
			color += pixelAt(base + vec2i(x - 1, y - 1)) * wx[x] * wy[y];
		}
	}
	let alpha = clamp(color.a, 0.0, 1.0);
	return vec4f(clamp(color.rgb, vec3f(0), vec3f(alpha)), alpha);
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	let original = textureSampleLevel(source, sourceSampler, input.uv, 0);
	let pixel = input.position.xy - effectGeometry.contentRect.xy;
	let center = params.center.xy * effectGeometry.contentRect.zw;
	let offset = pixel - center;
	let distance = select(length(offset), max(abs(offset.x), abs(offset.y)), params.modes.x == 1);
	let size = params.lens.y;
	let feather = params.lens.z;
	var weight = 0.0;
	if (size > 0) {
		if (feather > 0) {
			weight = 1.0 - smoothstep(size - feather, size, distance);
		} else {
			weight = clamp(size - distance + 0.5, 0.0, 1.0);
		}
	}
	weight *= params.lens.w;
	if (weight <= 0) {
		return select(original, vec4f(0), params.modes.z == 1);
	}
	var magnified = original;
	if (params.lens.x != 1) {
		let sourcePixel = fract(effectGeometry.contentRect.xy) + center + offset / params.lens.x;
		magnified = sampleMagnified(sourcePixel, pixel);
	}
	return select(mix(original, magnified, weight), magnified * weight, params.modes.z == 1);
}
`;

// src/magnify.ts
var DEFAULT_SHAPE = "circle";
var DEFAULT_CENTER = [0.5, 0.5];
var DEFAULT_MAGNIFICATION = 200;
var DEFAULT_LINK = "none";
var DEFAULT_SIZE = 100;
var DEFAULT_FEATHER = 0;
var DEFAULT_OPACITY = 1;
var DEFAULT_SCALING = "standard";
var DEFAULT_BLENDING_MODE = "normal";
var magnifySchema = {
  shape: {
    type: "enum",
    variants: { circle: {}, square: {} },
    default: DEFAULT_SHAPE,
    description: "Shape"
  },
  center: {
    type: "uv-coordinate",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_CENTER,
    description: "Center"
  },
  magnification: {
    type: "number",
    min: 1,
    max: 1e4,
    step: 1,
    default: DEFAULT_MAGNIFICATION,
    description: "Magnification (%)",
    hiddenFromList: false
  },
  link: {
    type: "enum",
    variants: { none: {}, size: {}, "size-and-feather": {} },
    default: DEFAULT_LINK,
    description: "Link"
  },
  size: {
    type: "number",
    min: 0,
    max: 4000,
    step: 1,
    default: DEFAULT_SIZE,
    description: "Size",
    hiddenFromList: false
  },
  feather: {
    type: "number",
    min: 0,
    max: 4000,
    step: 1,
    default: DEFAULT_FEATHER,
    description: "Feather",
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
  scaling: {
    type: "enum",
    variants: { standard: {}, soft: {}, scatter: {} },
    default: DEFAULT_SCALING,
    description: "Scaling"
  },
  blendingMode: {
    type: "enum",
    variants: { normal: {}, none: {} },
    default: DEFAULT_BLENDING_MODE,
    description: "Blending mode"
  }
};
var resolve = (params) => ({
  shape: params.shape ?? DEFAULT_SHAPE,
  center: params.center ?? DEFAULT_CENTER,
  magnification: params.magnification ?? DEFAULT_MAGNIFICATION,
  link: params.link ?? DEFAULT_LINK,
  size: params.size ?? DEFAULT_SIZE,
  feather: params.feather ?? DEFAULT_FEATHER,
  opacity: params.opacity ?? DEFAULT_OPACITY,
  scaling: params.scaling ?? DEFAULT_SCALING,
  blendingMode: params.blendingMode ?? DEFAULT_BLENDING_MODE
});
var magnify = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffect({
  type: "dev.remotion.effects.magnify",
  label: "magnify()",
  documentationLink: "https://www.remotion.dev/effects/magnify",
  calculateKey: (params) => {
    const r = resolve(params);
    return `magnify-${r.shape}-${r.center.join(":")}-${r.magnification}-${r.link}-${r.size}-${r.feather}-${r.opacity}-${r.scaling}-${r.blendingMode}`;
  },
  implementations: {
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupSinglePass */ .zE)(target, MAGNIFY_FRAGMENT_SHADER, "magnify", [
        "uCenter",
        "uMagnification",
        "uSize",
        "uFeather",
        "uOpacity",
        "uSquare",
        "uScaling",
        "uIsolated"
      ]),
      apply: ({ source, width, height, params, state, flipSourceY }) => {
        const r = resolve(params);
        const scale = r.magnification / 100;
        const { gl, uniforms } = state;
        (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_1__/* .prepareSinglePassSource */ .yc)({
          state,
          source,
          width,
          height,
          flipSourceY
        });
        gl.uniform2f(uniforms.uCenter, r.center[0], r.center[1]);
        gl.uniform1f(uniforms.uMagnification, scale);
        gl.uniform1f(uniforms.uSize, r.size * (r.link === "none" ? 1 : scale));
        gl.uniform1f(uniforms.uFeather, r.feather * (r.link === "size-and-feather" ? scale : 1));
        gl.uniform1f(uniforms.uOpacity, r.opacity);
        gl.uniform1i(uniforms.uSquare, r.shape === "square" ? 1 : 0);
        gl.uniform1i(uniforms.uScaling, ["standard", "soft", "scatter"].indexOf(r.scaling));
        gl.uniform1i(uniforms.uIsolated, r.blendingMode === "none" ? 1 : 0);
        (0,_index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_1__/* .drawSinglePass */ .CT)(state);
      },
      cleanup: _index_zqvy14tj_mjs__WEBPACK_IMPORTED_MODULE_1__/* .cleanupSinglePass */ .ww
    }),
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupWebGpuSinglePass */ .DS)(target, "magnify"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice) {
          throw new Error("A WebGPU device is required for the magnify effect");
        }
        const r = resolve(params);
        const scale = r.magnification / 100;
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: MAGNIFY_WEBGPU_SHADER,
          uniformData: new Float32Array([
            r.center[0],
            r.center[1],
            0,
            0,
            scale,
            r.size * (r.link === "none" ? 1 : scale),
            r.feather * (r.link === "size-and-feather" ? scale : 1),
            r.opacity,
            r.shape === "square" ? 1 : 0,
            ["standard", "soft", "scatter"].indexOf(r.scaling),
            r.blendingMode === "none" ? 1 : 0,
            0
          ])
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    })
  },
  schema: magnifySchema,
  validateParams: (params) => {
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Magnify");
    for (const name of [
      "magnification",
      "size",
      "feather",
      "opacity"
    ]) {
      (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params[name], name);
    }
    if (params.center !== undefined) {
      if (!Array.isArray(params.center) || params.center.length !== 2) {
        throw new TypeError('"center" must be a [number, number] tuple');
      }
      (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.center[0], "center[0]");
      (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertRequiredFiniteNumber */ .c1)(params.center[1], "center[1]");
    }
    const r = resolve(params);
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.center[0], "center[0]");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.center[1], "center[1]");
    if (r.magnification < 1 || r.magnification > 1e4) {
      throw new TypeError('"magnification" must be between 1 and 10000');
    }
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateNonNegative */ .XP)(r.size, "size");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateNonNegative */ .XP)(r.feather, "feather");
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(r.opacity, "opacity");
    for (const name of ["shape", "link", "scaling", "blendingMode"]) {
      if (!Object.hasOwn(magnifySchema[name].variants, r[name])) {
        throw new TypeError(`Invalid "${name}": ${JSON.stringify(r[name])}`);
      }
    }
  }
});



/***/ }

}]);
//# sourceMappingURL=3562.bundle.js.map