"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[5633],{

/***/ 5633
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   halftoneLinearGradient: () => (/* binding */ halftoneLinearGradient),
/* harmony export */   halftoneLinearGradientSchema: () => (/* binding */ halftoneLinearGradientSchema)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(836);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/halftone-linear-gradient.ts


// src/halftone-linear-gradient-webgpu-shader.ts
var HALFTONE_LINEAR_GRADIENT_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
struct Params {
 geometry: vec4f,
 stops: vec4f,
 flags: vec4f,
 color: vec4f,
}
fn sampleSource(uv: vec2f) -> vec4f {
 return textureSampleLevel(sourceTexture, sourceSampler, vec2f(uv.x, 1.0 - uv.y), 0);
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
 let vUv = vec2f(input.uv.x, 1.0 - input.uv.y);

 let rect = effectGeometry.contentRect;
 let center = rect.zw * 0.5;
 let pixel = input.position.xy - rect.xy;
 let gridPos = vec2f(pixel.x, rect.w - pixel.y) - center;
 let gridSize = max(params.flags.x, 0.001);
 let cellIndex = floor(gridPos / gridSize + vec2f(0.5));
 let gridCenter = cellIndex * gridSize;
 let canvasCenter = center + gridCenter;
 let centerUv = canvasCenter / rect.zw;
 let gradientUv = vec2f(centerUv.x, 1.0 - centerUv.y);
 let stopVector = params.stops.zw - params.stops.xy;
 let stopDistance = dot(stopVector, stopVector);
 var progress = 0.0;
 if (stopDistance > 0.0) { progress = clamp(dot(gradientUv - params.stops.xy, stopVector) / stopDistance, 0.0, 1.0); }
 let dotSize = mix(params.geometry.z, params.geometry.w, progress);
 if (dotSize <= 0.01) { return vec4f(0); }
 let radius = dotSize * 0.5;
 let coverage = 1.0 - smoothstep(radius - 0.75, radius + 0.75, length(gridPos - gridCenter));
 let texColor = sampleSource(clamp(elementUvToTextureUvBottomLeft(centerUv, params.geometry.xy), vec2f(0), vec2f(1)));
 let dotColor = select(params.color, texColor, params.flags.y != 0.0) * coverage;
 if (params.flags.y != 0.0) { return dotColor; }
 if (params.flags.z != 0.0) { return vec4f(dotColor.rgb * texColor.a + texColor.rgb * (1.0 - dotColor.a), texColor.a); }
 return dotColor + texColor * (1.0 - dotColor.a);

}
`;

// src/halftone-linear-gradient.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var HALFTONE_LINEAR_GRADIENT_COLOR_MODES = ["solid", "source"];
var DEFAULT_FIRST_STOP_DOT_SIZE = 0;
var DEFAULT_SECOND_STOP_DOT_SIZE = 40;
var DEFAULT_FIRST_STOP_POSITION = [0, 0.5];
var DEFAULT_SECOND_STOP_POSITION = [1, 0.5];
var DEFAULT_GRID_SIZE = 24;
var DEFAULT_DOT_COLOR = "black";
var DEFAULT_MASK_TO_SOURCE_ALPHA = false;
var halftoneLinearGradientSchema = {
  firstStopDotSize: {
    type: "number",
    min: 0,
    max: 400,
    step: 1,
    default: DEFAULT_FIRST_STOP_DOT_SIZE,
    description: "First stop dot size",
    hiddenFromList: false
  },
  secondStopDotSize: {
    type: "number",
    min: 0,
    max: 400,
    step: 1,
    default: DEFAULT_SECOND_STOP_DOT_SIZE,
    description: "Second stop dot size",
    hiddenFromList: false
  },
  firstStopPosition: {
    type: "uv-coordinate",
    min: -1,
    max: 2,
    step: 0.01,
    default: DEFAULT_FIRST_STOP_POSITION,
    description: "First stop position",
    visual: {
      type: "line",
      to: "secondStopPosition"
    }
  },
  secondStopPosition: {
    type: "uv-coordinate",
    min: -1,
    max: 2,
    step: 0.01,
    default: DEFAULT_SECOND_STOP_POSITION,
    description: "Second stop position"
  },
  gridSize: {
    type: "number",
    min: 1,
    max: 400,
    step: 1,
    default: DEFAULT_GRID_SIZE,
    description: "Grid size",
    hiddenFromList: false
  },
  colorMode: {
    type: "enum",
    default: "solid",
    description: "Color mode",
    variants: {
      solid: {
        dotColor: {
          type: "color",
          default: DEFAULT_DOT_COLOR,
          description: "Dot color"
        }
      },
      source: {}
    }
  },
  maskToSourceAlpha: {
    type: "boolean",
    default: DEFAULT_MASK_TO_SOURCE_ALPHA,
    description: "Mask to source alpha"
  }
};
var formatEnum = (variants) => {
  if (variants.length === 2) {
    return `"${variants[0]}" or "${variants[1]}"`;
  }
  return `${variants.slice(0, -1).map((variant) => `"${variant}"`).join(", ")} or "${variants[variants.length - 1]}"`;
};
var assertOptionalEnum = (value, name, variants) => {
  if (value === undefined) {
    return;
  }
  if (typeof value !== "string" || !variants.includes(value)) {
    throw new TypeError(`"${name}" must be ${formatEnum(variants)}`);
  }
};
var resolve = (p) => ({
  firstStopDotSize: p.firstStopDotSize ?? DEFAULT_FIRST_STOP_DOT_SIZE,
  secondStopDotSize: p.secondStopDotSize ?? DEFAULT_SECOND_STOP_DOT_SIZE,
  firstStopPosition: [
    ...p.firstStopPosition ?? DEFAULT_FIRST_STOP_POSITION
  ],
  secondStopPosition: [
    ...p.secondStopPosition ?? DEFAULT_SECOND_STOP_POSITION
  ],
  gridSize: p.gridSize ?? DEFAULT_GRID_SIZE,
  colorMode: p.colorMode ?? "solid",
  dotColor: "dotColor" in p ? p.dotColor ?? DEFAULT_DOT_COLOR : DEFAULT_DOT_COLOR,
  maskToSourceAlpha: p.maskToSourceAlpha ?? DEFAULT_MASK_TO_SOURCE_ALPHA
});
var validateNonNegative = (value, name) => {
  if (value < 0) {
    throw new TypeError(`"${name}" must be >= 0, but got ${JSON.stringify(value)}`);
  }
};
var validatePositive = (value, name) => {
  if (value <= 0) {
    throw new TypeError(`"${name}" must be greater than 0, but got ${JSON.stringify(value)}`);
  }
};
var assertOptionalUvCoordinate = (value, name) => {
  if (value === undefined) {
    return;
  }
  if (!Array.isArray(value) || value.length !== 2 || value.some((item) => typeof item !== "number" || !Number.isFinite(item))) {
    throw new TypeError(`"${name}" must be a [number, number] tuple`);
  }
};
var validateHalftoneLinearGradientParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Halftone linear gradient");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.firstStopDotSize, "firstStopDotSize");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.secondStopDotSize, "secondStopDotSize");
  assertOptionalUvCoordinate(params.firstStopPosition, "firstStopPosition");
  assertOptionalUvCoordinate(params.secondStopPosition, "secondStopPosition");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.gridSize, "gridSize");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalBoolean */ .fX)(params.maskToSourceAlpha, "maskToSourceAlpha");
  assertOptionalEnum(params.colorMode, "colorMode", HALFTONE_LINEAR_GRADIENT_COLOR_MODES);
  if (params.colorMode === "source" && "dotColor" in params) {
    throw new TypeError('"dotColor" can only be set when "colorMode" is "solid"');
  }
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertOptionalColor */ .gu)("dotColor" in params ? params.dotColor : undefined, "dotColor");
  if (params.firstStopDotSize !== undefined) {
    validateNonNegative(params.firstStopDotSize, "firstStopDotSize");
  }
  if (params.secondStopDotSize !== undefined) {
    validateNonNegative(params.secondStopDotSize, "secondStopDotSize");
  }
  if (params.gridSize !== undefined) {
    validatePositive(params.gridSize, "gridSize");
  }
};
var HALFTONE_LINEAR_GRADIENT_VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;
void main() {
	vUv = aUv;
	gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var HALFTONE_LINEAR_GRADIENT_FS = `#version 300 es
precision highp float;

${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform float uFirstStopDotSize;
uniform float uSecondStopDotSize;
uniform vec2 uFirstStopPosition;
uniform vec2 uSecondStopPosition;
uniform float uGridSize;
uniform vec4 uColor;
uniform bool uUseSourceColor;
uniform bool uMaskToSourceAlpha;

float gradientProgress(vec2 uv) {
	vec2 stopVector = uSecondStopPosition - uFirstStopPosition;
	float stopDistance = dot(stopVector, stopVector);
	if (stopDistance <= 0.0) {
		return 0.0;
	}

	return clamp(dot(uv - uFirstStopPosition, stopVector) / stopDistance, 0.0, 1.0);
}

vec4 sourceOver(vec4 backdrop, vec4 overlay) {
	return overlay + backdrop * (1.0 - overlay.a);
}

vec4 sourceAtop(vec4 backdrop, vec4 overlay) {
	return vec4(
		overlay.rgb * backdrop.a + backdrop.rgb * (1.0 - overlay.a),
		backdrop.a
	);
}

void main() {
	vec2 fragPos = texturePixelToElementPixelBottomLeft(gl_FragCoord.xy, uEffectTextureSize.y);
	vec2 center = uContentRect.zw * 0.5;
	vec2 gridPos = fragPos - center;

	float gridSize = max(uGridSize, 0.001);
	vec2 cellIndex = floor(gridPos / gridSize + 0.5);
	vec2 gridCenter = cellIndex * gridSize;
	vec2 canvasCenter = center + gridCenter;

	vec2 centerUv = canvasCenter / uContentRect.zw;
	// Flip Y so that (0,0) is top-left, matching CSS/canvas coordinate conventions.
	vec2 gradientUv = vec2(centerUv.x, 1.0 - centerUv.y);
	float progress = gradientProgress(gradientUv);
	float dotSize = mix(uFirstStopDotSize, uSecondStopDotSize, progress);

	if (dotSize <= 0.01) {
		fragColor = vec4(0.0);
		return;
	}

	vec2 diff = gridPos - gridCenter;
	float radius = dotSize * 0.5;
	float coverage = 1.0 - smoothstep(radius - 0.75, radius + 0.75, length(diff));

	vec2 sampleUv = clamp(elementUvToTextureUvBottomLeft(centerUv, uEffectTextureSize), vec2(0.0), vec2(1.0));
	vec4 texColor = texture(uSource, sampleUv);
	vec4 dotColor = (uUseSourceColor ? texColor : uColor) * coverage;
	fragColor = uUseSourceColor
		? dotColor
		: uMaskToSourceAlpha
			? sourceAtop(texColor, dotColor)
			: sourceOver(texColor, dotColor);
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
    throw new Error(`Halftone linear gradient shader compile failed: ${log ?? "(no log)"}`);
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
    throw new Error(`Halftone linear gradient program link failed: ${log ?? "(no log)"}`);
  }
  return program;
};
var halftoneLinearGradient = createEffect({
  type: "dev.remotion.effects.halftoneLinearGradient",
  label: "halftoneLinearGradient()",
  documentationLink: "https://www.remotion.dev/effects/halftone-linear-gradient",
  calculateKey: (params) => {
    const r = resolve(params);
    const maskSuffix = r.maskToSourceAlpha ? "-mask-to-source-alpha" : "";
    return `halftone-linear-gradient-${r.firstStopDotSize}-${r.secondStopDotSize}-${r.firstStopPosition.join(":")}-${r.secondStopPosition.join(":")}-${r.gridSize}-${r.colorMode}-${r.dotColor}${maskSuffix}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuColors */ .o)(target, "halftone-linear-gradient"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the halftone-linear-gradient effect");
        const r = resolve(params);
        const colors = (0,_index_1yjhgwxn_mjs__WEBPACK_IMPORTED_MODULE_1__/* .getWebGpuColors */ .B)(state, [r.dotColor]);
        const uniformData = new Float32Array([
          width,
          height,
          r.firstStopDotSize,
          r.secondStopDotSize,
          r.firstStopPosition[0],
          r.firstStopPosition[1],
          r.secondStopPosition[0],
          r.secondStopPosition[1],
          r.gridSize,
          r.colorMode === "source" ? 1 : 0,
          r.maskToSourceAlpha ? 1 : 0,
          0,
          colors[0] / 255 * (colors[3] / 255),
          colors[1] / 255 * (colors[3] / 255),
          colors[2] / 255 * (colors[3] / 255),
          colors[3] / 255
        ]);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: HALFTONE_LINEAR_GRADIENT_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => {
        const gl = target.getContext("webgl2", {
          premultipliedAlpha: true,
          alpha: true,
          preserveDrawingBuffer: true
        });
        if (!gl) {
          throw createWebGL2ContextError("halftone linear gradient effect");
        }
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        const vs = compileShader(gl, gl.VERTEX_SHADER, HALFTONE_LINEAR_GRADIENT_VS);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, HALFTONE_LINEAR_GRADIENT_FS);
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
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.bindTexture(gl.TEXTURE_2D, null);
        const colorCanvas = document.createElement("canvas");
        colorCanvas.width = 1;
        colorCanvas.height = 1;
        const colorCtx = colorCanvas.getContext("2d", {
          willReadFrequently: true
        });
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
          uContentRect: gl.getUniformLocation(program, "uContentRect"),
          uEffectTextureSize: gl.getUniformLocation(program, "uEffectTextureSize"),
          uFirstStopDotSize: gl.getUniformLocation(program, "uFirstStopDotSize"),
          uSecondStopDotSize: gl.getUniformLocation(program, "uSecondStopDotSize"),
          uFirstStopPosition: gl.getUniformLocation(program, "uFirstStopPosition"),
          uSecondStopPosition: gl.getUniformLocation(program, "uSecondStopPosition"),
          uGridSize: gl.getUniformLocation(program, "uGridSize"),
          uColor: gl.getUniformLocation(program, "uColor"),
          uUseSourceColor: gl.getUniformLocation(program, "uUseSourceColor"),
          uMaskToSourceAlpha: gl.getUniformLocation(program, "uMaskToSourceAlpha"),
          colorCtx,
          cachedColorStr: "",
          cachedColorRgba: [0, 0, 0, 255]
        };
      },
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
        const { gl, program, vao, texture } = state;
        if (state.cachedColorStr !== r.dotColor) {
          state.cachedColorStr = r.dotColor;
          state.cachedColorRgba = (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .parseColorRgba */ .zp)(state.colorCtx, r.dotColor);
        }
        const [cr, cg, cb, ca] = state.cachedColorRgba;
        const caNormalized = ca / 255;
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        if (state.uSource)
          gl.uniform1i(state.uSource, 0);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setEffectCoordinateUniforms */ .zl)(gl, state.uContentRect, state.uEffectTextureSize, contentRect, width, height);
        if (state.uFirstStopDotSize)
          gl.uniform1f(state.uFirstStopDotSize, r.firstStopDotSize);
        if (state.uSecondStopDotSize)
          gl.uniform1f(state.uSecondStopDotSize, r.secondStopDotSize);
        if (state.uFirstStopPosition)
          gl.uniform2f(state.uFirstStopPosition, r.firstStopPosition[0], r.firstStopPosition[1]);
        if (state.uSecondStopPosition)
          gl.uniform2f(state.uSecondStopPosition, r.secondStopPosition[0], r.secondStopPosition[1]);
        if (state.uGridSize)
          gl.uniform1f(state.uGridSize, r.gridSize);
        if (state.uColor)
          gl.uniform4f(state.uColor, cr / 255 * caNormalized, cg / 255 * caNormalized, cb / 255 * caNormalized, caNormalized);
        if (state.uUseSourceColor)
          gl.uniform1i(state.uUseSourceColor, r.colorMode === "source" ? 1 : 0);
        if (state.uMaskToSourceAlpha)
          gl.uniform1i(state.uMaskToSourceAlpha, r.maskToSourceAlpha ? 1 : 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.useProgram(null);
      },
      cleanup: ({ gl, program, vao, vbo, texture }) => {
        gl.deleteBuffer(vbo);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
        gl.deleteTexture(texture);
      }
    })
  },
  schema: halftoneLinearGradientSchema,
  validateParams: validateHalftoneLinearGradientParams
});



/***/ }

}]);
//# sourceMappingURL=5633.bundle.js.map