"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[9655],{

/***/ 9655
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   flannel: () => (/* binding */ flannel)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(836);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/flannel.ts


// src/flannel-webgpu-shader.ts
var FLANNEL_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
struct Params {
 geometry: vec4f,
 values: vec4f,
 base: vec4f,
 stripe: vec4f,
}
fn sampleSource(uv: vec2f) -> vec4f {
 return textureSampleLevel(sourceTexture, sourceSampler, vec2f(uv.x, 1.0 - uv.y), 0);
}
fn stripe(coordinate: f32, center: f32, width: f32, softness: f32) -> f32 {
 let distanceFromCenter = abs(fract(coordinate) - center);
 let halfWidth = width * 0.5;
 return 1.0 - smoothstep(halfWidth, halfWidth + softness, distanceFromCenter);
}
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
 let vUv = vec2f(input.uv.x, 1.0 - input.uv.y);

 let source = sampleSource(vUv);
 if (source.a <= 0.001 || params.geometry.z <= 0.0) { return source; }
 let pixel = texturePixelToElementPixelBottomLeft(vec2f(input.position.x, params.geometry.y - input.position.y), params.geometry.y);
 let plaid = pixel / max(params.geometry.w, 0.001);
 let edge = mix(0.002, 0.08, params.values.x);
 let verticalWide = stripe(plaid.x, 0.5, 0.34, edge);
 let horizontalWide = stripe(plaid.y, 0.5, 0.34, edge);
 let verticalFine = stripe(plaid.x * 2.0, 0.5, 0.07, edge * 0.5);
 let horizontalFine = stripe(plaid.y * 2.0, 0.5, 0.07, edge * 0.5);
 let bands = max(max(verticalWide, horizontalWide), max(verticalFine, horizontalFine) * 0.72);
 let crossing = max(verticalWide * horizontalWide, verticalFine * horizontalFine);
 let threadX = 0.5 + 0.5 * sin(pixel.x * 3.14159265);
 let threadY = 0.5 + 0.5 * sin(pixel.y * 3.14159265);
 let weave = (threadX - 0.5) * (threadY - 0.5) * 0.12;
 let sourceRgb = source.rgb / source.a;
 let luminance = dot(sourceRgb, vec3f(0.2126, 0.7152, 0.0722));
 var plaidColor = mix(params.base.rgb, params.stripe.rgb, bands * params.stripe.a);
 plaidColor = mix(plaidColor, params.stripe.rgb * 0.72, crossing * params.stripe.a);
 plaidColor *= mix(0.58, 1.18, luminance) + weave;
 let result = mix(sourceRgb, clamp(plaidColor, vec3f(0), vec3f(1)), params.geometry.z);
 return vec4f(result * source.a, source.a);

}
`;

// src/flannel.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var DEFAULT_AMOUNT = 0.7;
var DEFAULT_SIZE = 96;
var DEFAULT_SOFTNESS = 0.18;
var DEFAULT_BASE_COLOR = "#c92f3d";
var DEFAULT_STRIPE_COLOR = "#241015";
var flannelSchema = {
  amount: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_AMOUNT,
    description: "Amount",
    hiddenFromList: false
  },
  size: {
    type: "number",
    min: 1,
    max: 500,
    step: 1,
    default: DEFAULT_SIZE,
    description: "Pattern size",
    hiddenFromList: false
  },
  softness: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_SOFTNESS,
    description: "Softness",
    hiddenFromList: false
  },
  baseColor: {
    type: "color",
    default: DEFAULT_BASE_COLOR,
    description: "Base color"
  },
  stripeColor: {
    type: "color",
    default: DEFAULT_STRIPE_COLOR,
    description: "Stripe color"
  }
};
var resolve = (params) => ({
  amount: params.amount ?? DEFAULT_AMOUNT,
  size: params.size ?? DEFAULT_SIZE,
  softness: params.softness ?? DEFAULT_SOFTNESS,
  baseColor: params.baseColor ?? DEFAULT_BASE_COLOR,
  stripeColor: params.stripeColor ?? DEFAULT_STRIPE_COLOR
});
var validateFlannelParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Flannel");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.amount, "amount");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.size, "size");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.softness, "softness");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalColor */ .gu)(params.baseColor, "baseColor");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalColor */ .gu)(params.stripeColor, "stripeColor");
  const resolved = resolve(params);
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(resolved.amount, "amount");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .validateUnitInterval */ .yk)(resolved.softness, "softness");
  if (resolved.size <= 0) {
    throw new TypeError(`"size" must be greater than 0, but got ${JSON.stringify(resolved.size)}`);
  }
};
var FLANNEL_VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;

void main() {
	vUv = aUv;
	gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var FLANNEL_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}
uniform float uAmount;
uniform float uSize;
uniform float uSoftness;
uniform vec4 uBaseColor;
uniform vec4 uStripeColor;

float stripe(float coordinate, float center, float width, float softness) {
	float distanceFromCenter = abs(fract(coordinate) - center);
	float halfWidth = width * 0.5;
	return 1.0 - smoothstep(halfWidth, halfWidth + softness, distanceFromCenter);
}

void main() {
	vec4 source = texture(uSource, vUv);
	if (source.a <= 0.001 || uAmount <= 0.0) {
		fragColor = source;
		return;
	}

	vec2 pixel = texturePixelToElementPixelBottomLeft(gl_FragCoord.xy, uEffectTextureSize.y);
	vec2 plaid = pixel / max(uSize, 0.001);
	float edge = mix(0.002, 0.08, uSoftness);

	float verticalWide = stripe(plaid.x, 0.5, 0.34, edge);
	float horizontalWide = stripe(plaid.y, 0.5, 0.34, edge);
	float verticalFine = stripe(plaid.x * 2.0, 0.5, 0.07, edge * 0.5);
	float horizontalFine = stripe(plaid.y * 2.0, 0.5, 0.07, edge * 0.5);
	float bands = max(max(verticalWide, horizontalWide), max(verticalFine, horizontalFine) * 0.72);
	float crossing = max(verticalWide * horizontalWide, verticalFine * horizontalFine);

	float threadX = 0.5 + 0.5 * sin(pixel.x * 3.14159265);
	float threadY = 0.5 + 0.5 * sin(pixel.y * 3.14159265);
	float weave = (threadX - 0.5) * (threadY - 0.5) * 0.12;

	vec3 sourceRgb = source.rgb / source.a;
	float luminance = dot(sourceRgb, vec3(0.2126, 0.7152, 0.0722));
	vec3 plaidColor = mix(uBaseColor.rgb, uStripeColor.rgb, bands * uStripeColor.a);
	plaidColor = mix(plaidColor, uStripeColor.rgb * 0.72, crossing * uStripeColor.a);
	plaidColor *= mix(0.58, 1.18, luminance) + weave;
	vec3 result = mix(sourceRgb, clamp(plaidColor, 0.0, 1.0), uAmount);

	fragColor = vec4(result * source.a, source.a);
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
    throw new Error(`Flannel shader compile failed: ${log ?? "(no log)"}`);
  }
  return shader;
};
var setupFlannel = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl) {
    throw createWebGL2ContextError("flannel effect");
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, FLANNEL_VS);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FLANNEL_FS);
  const program = gl.createProgram();
  if (!program) {
    throw new Error("Failed to create WebGL program");
  }
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Flannel program link failed: ${log ?? "(no log)"}`);
  }
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  if (!vao || !vbo) {
    throw new Error("Failed to create WebGL geometry");
  }
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1]), gl.STATIC_DRAW);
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
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, null);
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
    texture,
    uSource: gl.getUniformLocation(program, "uSource"),
    uEffectTextureSize: gl.getUniformLocation(program, "uEffectTextureSize"),
    uContentRect: gl.getUniformLocation(program, "uContentRect"),
    uAmount: gl.getUniformLocation(program, "uAmount"),
    uSize: gl.getUniformLocation(program, "uSize"),
    uSoftness: gl.getUniformLocation(program, "uSoftness"),
    uBaseColor: gl.getUniformLocation(program, "uBaseColor"),
    uStripeColor: gl.getUniformLocation(program, "uStripeColor"),
    colorCtx,
    cachedBaseColor: "",
    cachedBaseColorRgba: [0, 0, 0, 255],
    cachedStripeColor: "",
    cachedStripeColorRgba: [0, 0, 0, 255]
  };
};
var normalizedRgba = (color) => [
  color[0] / 255,
  color[1] / 255,
  color[2] / 255,
  color[3] / 255
];
var flannel = createEffect({
  type: "dev.remotion.effects.flannel",
  label: "flannel()",
  documentationLink: "https://www.remotion.dev/effects/flannel",
  calculateKey: (params) => {
    const resolved = resolve(params);
    return `flannel-${resolved.amount}-${resolved.size}-${resolved.softness}-${resolved.baseColor}-${resolved.stripeColor}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuColors */ .o)(target, "flannel"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the flannel effect");
        const r = resolve(params);
        const colors = (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .getWebGpuColors */ .B)(state, [r.baseColor, r.stripeColor]);
        const uniformData = new Float32Array([
          width,
          height,
          r.amount,
          r.size,
          r.softness,
          0,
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
          shader: FLANNEL_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: setupFlannel,
      apply: ({
        source,
        width,
        height,
        contentRect,
        params,
        state,
        flipSourceY
      }) => {
        const resolved = resolve(params);
        if (state.cachedBaseColor !== resolved.baseColor) {
          state.cachedBaseColor = resolved.baseColor;
          state.cachedBaseColorRgba = (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .parseColorRgba */ .zp)(state.colorCtx, resolved.baseColor);
        }
        if (state.cachedStripeColor !== resolved.stripeColor) {
          state.cachedStripeColor = resolved.stripeColor;
          state.cachedStripeColorRgba = (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .parseColorRgba */ .zp)(state.colorCtx, resolved.stripeColor);
        }
        const base = normalizedRgba(state.cachedBaseColorRgba);
        const stripe = normalizedRgba(state.cachedStripeColorRgba);
        const { gl } = state;
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(state.program);
        gl.bindVertexArray(state.vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, state.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        if (state.uSource)
          gl.uniform1i(state.uSource, 0);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setEffectCoordinateUniforms */ .zl)(gl, state.uContentRect, state.uEffectTextureSize, contentRect, width, height);
        if (state.uAmount)
          gl.uniform1f(state.uAmount, resolved.amount);
        if (state.uSize)
          gl.uniform1f(state.uSize, resolved.size);
        if (state.uSoftness)
          gl.uniform1f(state.uSoftness, resolved.softness);
        if (state.uBaseColor)
          gl.uniform4f(state.uBaseColor, ...base);
        if (state.uStripeColor)
          gl.uniform4f(state.uStripeColor, ...stripe);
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
  schema: flannelSchema,
  validateParams: validateFlannelParams
});



/***/ }

}]);
//# sourceMappingURL=9655.bundle.js.map