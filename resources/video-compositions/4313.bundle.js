"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[4313],{

/***/ 4313
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

// ESM COMPAT FLAG
__webpack_require__.r(__webpack_exports__);

// EXPORTS
__webpack_require__.d(__webpack_exports__, {
  zigzag: () => (/* reexport */ zigzag2),
  zigzagSchema: () => (/* reexport */ zigzagSchema2)
});

// EXTERNAL MODULE: ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-h8garhk2.mjs
var index_h8garhk2 = __webpack_require__(1961);
// EXTERNAL MODULE: ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-1yjhgwxn.mjs
var index_1yjhgwxn = __webpack_require__(836);
// EXTERNAL MODULE: ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-wxhvgv2s.mjs
var index_wxhvgv2s = __webpack_require__(6021);
// EXTERNAL MODULE: ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-4fvp93ps.mjs
var index_4fvp93ps = __webpack_require__(1515);
// EXTERNAL MODULE: ../../node_modules/.bun/remotion@4.0.550+ab9c01e4ccdf52df/node_modules/remotion/dist/esm/index.mjs
var esm = __webpack_require__(6402);
;// ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-td9477ja.mjs





// src/zigzag.ts


// src/zigzag-webgpu-shader.ts
var ZIGZAG_WEBGPU_SHADER = `
${index_h8garhk2/* WEBGPU_SINGLE_PASS_VERTEX */.fH}
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
@group(0) @binding(3) var palette: texture_2d<f32>;
struct Params {
 geometry: vec4f,
 stripe: vec4f,
 flags: vec4f,
 wave: vec4f,
}
fn sampleSource(uv: vec2f) -> vec4f {
 return textureSampleLevel(sourceTexture, sourceSampler, vec2f(uv.x, 1.0 - uv.y), 0);
}
fn glslModulo(value: f32, divisor: f32) -> f32 { return value - divisor * floor(value / divisor); }
fn paletteColor(index: f32) -> vec4f { return textureLoad(palette, vec2i(i32(index), 0), 0); }

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
 let vUv = vec2f(input.uv.x, 1.0 - input.uv.y);

 let texColor = sampleSource(vUv);
 let thickness = max(params.stripe.x, 0.001);
 let spacing = max(params.stripe.y, 0.001);
 let cycle = spacing * params.geometry.z;
 let centered = texturePixelToElementPixelBottomLeft(vec2f(input.position.x, params.geometry.y - input.position.y), params.geometry.y) - effectGeometry.contentRect.zw * 0.5;
 let s = sin(params.stripe.z);
 let c = cos(params.stripe.z);
 let rotated = vec2f(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
 var axis = select(rotated.x, rotated.y, params.geometry.w == 0.0);
 let waveAxis = select(rotated.y, rotated.x, params.geometry.w == 0.0);
let phase = fract(waveAxis / max(params.wave.y, 0.001));
 axis += (1.0 - abs(phase * 2.0 - 1.0) * 2.0) * params.wave.x;

 var position = glslModulo(axis + params.stripe.w, cycle);
 if (position < 0.0) { position += cycle; }
 // Snap rounding noise at exact band boundaries before choosing the palette entry.
 var stripeIndex = position / spacing;
 let nearestIndex = floor(stripeIndex + 0.5);
 if (abs(stripeIndex - nearestIndex) < 0.00001) { stripeIndex = nearestIndex; }
 let colorIndex = glslModulo(floor(stripeIndex), params.geometry.z);
 let inStripe = glslModulo(position, spacing);
 if (inStripe > thickness) { return texColor; }

 let overlay = paletteColor(colorIndex);
 let premultiplied = overlay.rgb * overlay.a;
 if (params.flags.x != 0.0) {
  return vec4f(premultiplied * texColor.a + texColor.rgb * (1.0 - overlay.a), texColor.a);
 }
 return vec4f(premultiplied + texColor.rgb * (1.0 - overlay.a), overlay.a + texColor.a * (1.0 - overlay.a));

}
`;

// src/zigzag.ts
var { createEffect, createWebGL2ContextError } = esm.Internals;
var ZIGZAG_DIRECTIONS = ["horizontal", "vertical"];
var DEFAULT_COLORS = ["#dff4ff", "#7cc6ff"];
var DEFAULT_DIRECTION = "horizontal";
var DEFAULT_THICKNESS = 40;
var DEFAULT_GAP = 0;
var DEFAULT_ANGLE = 0;
var DEFAULT_OFFSET = 0;
var DEFAULT_AMPLITUDE = 40;
var DEFAULT_WAVELENGTH = 160;
var DEFAULT_MASK_TO_SOURCE_ALPHA = false;
var zigzagSchema2 = {
  colors: {
    type: "array",
    item: {
      type: "color"
    },
    default: DEFAULT_COLORS,
    minLength: 2,
    newItemDefault: "#ff0000",
    description: "Colors",
    keyframable: false
  },
  direction: {
    type: "enum",
    variants: {
      horizontal: {},
      vertical: {}
    },
    default: DEFAULT_DIRECTION,
    description: "Direction"
  },
  thickness: {
    type: "number",
    min: 0.1,
    max: 400,
    step: 0.1,
    default: DEFAULT_THICKNESS,
    description: "Thickness",
    hiddenFromList: false
  },
  gap: {
    type: "number",
    min: 0,
    max: 400,
    step: 0.1,
    default: DEFAULT_GAP,
    description: "Gap",
    hiddenFromList: false
  },
  angle: {
    type: "rotation-degrees",
    step: 1,
    default: DEFAULT_ANGLE,
    description: "Angle"
  },
  offset: {
    type: "number",
    step: 0.1,
    default: DEFAULT_OFFSET,
    description: "Offset",
    hiddenFromList: false
  },
  amplitude: {
    type: "number",
    min: 0,
    max: 500,
    step: 0.1,
    default: DEFAULT_AMPLITUDE,
    description: "Amplitude",
    hiddenFromList: false
  },
  wavelength: {
    type: "number",
    min: 1,
    max: 2000,
    step: 1,
    default: DEFAULT_WAVELENGTH,
    description: "Wavelength",
    hiddenFromList: false
  },
  maskToSourceAlpha: {
    type: "boolean",
    default: DEFAULT_MASK_TO_SOURCE_ALPHA,
    description: "Mask to source alpha"
  }
};
var resolve = (p) => {
  const thickness = p.thickness ?? DEFAULT_THICKNESS;
  const gap = p.gap ?? DEFAULT_GAP;
  return {
    colors: p.colors ?? DEFAULT_COLORS,
    direction: p.direction ?? DEFAULT_DIRECTION,
    thickness,
    spacing: thickness + gap,
    angle: p.angle ?? DEFAULT_ANGLE,
    offset: p.offset ?? DEFAULT_OFFSET,
    amplitude: p.amplitude ?? DEFAULT_AMPLITUDE,
    wavelength: p.wavelength ?? DEFAULT_WAVELENGTH,
    maskToSourceAlpha: p.maskToSourceAlpha ?? DEFAULT_MASK_TO_SOURCE_ALPHA
  };
};
var formatEnum = (variants) => {
  if (variants.length === 2) {
    return `"${variants[0]}" or "${variants[1]}"`;
  }
  return `${variants.slice(0, -1).map((variant) => `"${variant}"`).join(", ")} or "${variants[variants.length - 1]}"`;
};
var validatePositive = (value, name) => {
  if (value <= 0) {
    throw new TypeError(`"${name}" must be greater than 0, but got ${JSON.stringify(value)}`);
  }
};
var validateNonNegative = (value, name) => {
  if (value < 0) {
    throw new TypeError(`"${name}" must be greater than or equal to 0, but got ${JSON.stringify(value)}`);
  }
};
var validateColors = (colors) => {
  if (colors === undefined) {
    return;
  }
  if (!Array.isArray(colors) || colors.length < 2) {
    throw new TypeError(`"colors" must be an array with at least 2 colors, but got ${JSON.stringify(colors)}`);
  }
  for (let i = 0;i < colors.length; i++) {
    (0,index_4fvp93ps/* assertRequiredColor */.b3)(colors[i], `colors[${i}]`);
  }
};
var validateDirection = (direction) => {
  if (direction === undefined) {
    return;
  }
  if (typeof direction !== "string" || !ZIGZAG_DIRECTIONS.includes(direction)) {
    throw new TypeError(`"direction" must be ${formatEnum(ZIGZAG_DIRECTIONS)}, but got ${JSON.stringify(direction)}`);
  }
};
var validateZigzagParams = (params) => {
  (0,index_4fvp93ps/* assertEffectParamsObject */.db)(params, "Zigzag");
  validateColors(params.colors);
  validateDirection(params.direction);
  (0,index_wxhvgv2s/* assertOptionalFiniteNumber */.FC)(params.thickness, "thickness");
  (0,index_wxhvgv2s/* assertOptionalFiniteNumber */.FC)(params.gap, "gap");
  (0,index_wxhvgv2s/* assertOptionalFiniteNumber */.FC)(params.angle, "angle");
  (0,index_wxhvgv2s/* assertOptionalFiniteNumber */.FC)(params.offset, "offset");
  (0,index_wxhvgv2s/* assertOptionalFiniteNumber */.FC)(params.amplitude, "amplitude");
  (0,index_wxhvgv2s/* assertOptionalFiniteNumber */.FC)(params.wavelength, "wavelength");
  (0,index_4fvp93ps/* assertOptionalBoolean */.fX)(params.maskToSourceAlpha, "maskToSourceAlpha");
  const thickness = params.thickness ?? DEFAULT_THICKNESS;
  const gap = params.gap ?? DEFAULT_GAP;
  const amplitude = params.amplitude ?? DEFAULT_AMPLITUDE;
  const wavelength = params.wavelength ?? DEFAULT_WAVELENGTH;
  validatePositive(thickness, "thickness");
  validateNonNegative(gap, "gap");
  validateNonNegative(amplitude, "amplitude");
  validatePositive(wavelength, "wavelength");
};
var ZIGZAG_VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;

void main() {
	vUv = aUv;
	gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var ZIGZAG_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform sampler2D uPalette;
${index_h8garhk2/* EFFECT_COORDINATES_GLSL */.lI}
uniform float uNumColors;
uniform int uDirection;
uniform float uThickness;
uniform float uSpacing;
uniform float uAngle;
uniform float uOffset;
uniform float uAmplitude;
uniform float uWavelength;
uniform bool uMaskToSourceAlpha;

void main() {
	vec4 texColor = texture(uSource, vUv);
	float thickness = max(uThickness, 0.001);
	float spacing = max(uSpacing, 0.001);
	float cycle = spacing * uNumColors;
	vec2 centered = texturePixelToElementPixelBottomLeft(gl_FragCoord.xy, uEffectTextureSize.y) - uContentRect.zw * 0.5;
	float s = sin(uAngle);
	float c = cos(uAngle);
	vec2 rotated = vec2(
		centered.x * c - centered.y * s,
		centered.x * s + centered.y * c
	);
	float baseAxis = uDirection == 0 ? rotated.y : rotated.x;
	float zigzagAxis = uDirection == 0 ? rotated.x : rotated.y;
	float wavePhase = fract(zigzagAxis / max(uWavelength, 0.001));
	float zigzagOffset = (1.0 - abs(wavePhase * 2.0 - 1.0) * 2.0) * uAmplitude;
	float position = mod(baseAxis + zigzagOffset + uOffset, cycle);
	if (position < 0.0) {
		position += cycle;
	}

	// Snap rounding noise at exact band boundaries before choosing the palette entry.
	float stripeIndex = position / spacing;
	float nearestIndex = floor(stripeIndex + 0.5);
	if (abs(stripeIndex - nearestIndex) < 0.00001) stripeIndex = nearestIndex;
	float colorIndex = mod(floor(stripeIndex), uNumColors);
	float inStripe = mod(position, spacing);
	if (inStripe > thickness) {
		fragColor = texColor;
		return;
	}

	float texCoord = (colorIndex + 0.5) / uNumColors;
	vec4 lineColor = texture(uPalette, vec2(texCoord, 0.5));
	float lineAlpha = lineColor.a;
	vec3 premultipliedLine = lineColor.rgb * lineAlpha;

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
    throw new Error(`Zigzag shader compile failed: ${log ?? "(no log)"}`);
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
    throw new Error(`Zigzag program link failed: ${log ?? "(no log)"}`);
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
var createTexture = (gl, filter) => {
  const texture = gl.createTexture();
  if (!texture) {
    throw new Error("Failed to create WebGL texture");
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
};
var setupZigzag = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl) {
    throw createWebGL2ContextError("zigzag effect");
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const program = createProgram(gl, ZIGZAG_VS, ZIGZAG_FS);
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
    sourceTexture: createTexture(gl, gl.LINEAR),
    paletteTexture: createTexture(gl, gl.NEAREST),
    colorCtx,
    uniforms: {
      uSource: gl.getUniformLocation(program, "uSource"),
      uPalette: gl.getUniformLocation(program, "uPalette"),
      uEffectTextureSize: gl.getUniformLocation(program, "uEffectTextureSize"),
      uContentRect: gl.getUniformLocation(program, "uContentRect"),
      uNumColors: gl.getUniformLocation(program, "uNumColors"),
      uDirection: gl.getUniformLocation(program, "uDirection"),
      uThickness: gl.getUniformLocation(program, "uThickness"),
      uSpacing: gl.getUniformLocation(program, "uSpacing"),
      uAngle: gl.getUniformLocation(program, "uAngle"),
      uOffset: gl.getUniformLocation(program, "uOffset"),
      uAmplitude: gl.getUniformLocation(program, "uAmplitude"),
      uWavelength: gl.getUniformLocation(program, "uWavelength"),
      uMaskToSourceAlpha: gl.getUniformLocation(program, "uMaskToSourceAlpha")
    },
    cachedPaletteKey: "",
    palettePixelData: new Uint8Array(0)
  };
};
var updatePalette = (state, colors) => {
  const paletteKey = colors.join("|");
  const paletteDirty = state.cachedPaletteKey !== paletteKey;
  if (!paletteDirty) {
    return false;
  }
  state.cachedPaletteKey = paletteKey;
  const len = colors.length * 4;
  if (state.palettePixelData.length !== len) {
    state.palettePixelData = new Uint8Array(len);
  }
  const { palettePixelData } = state;
  for (let i = 0;i < colors.length; i++) {
    const color = (0,index_wxhvgv2s/* parseColorRgba */.zp)(state.colorCtx, colors[i]);
    palettePixelData[i * 4] = color[0];
    palettePixelData[i * 4 + 1] = color[1];
    palettePixelData[i * 4 + 2] = color[2];
    palettePixelData[i * 4 + 3] = color[3];
  }
  return true;
};
var zigzag2 = createEffect({
  type: "dev.remotion.effects.zigzag",
  label: "zigzag()",
  documentationLink: "https://www.remotion.dev/effects/zigzag",
  calculateKey: (params) => {
    const r = resolve(params);
    const maskSuffix = r.maskToSourceAlpha ? "-mask-to-source-alpha" : "";
    return `zigzag-${r.colors.join("|")}-${r.direction}-${r.thickness}-${r.spacing}-${r.angle}-${r.offset}-${r.amplitude}-${r.wavelength}${maskSuffix}`;
  },
  implementations: {
    webgpu: esm.Internals.createEffectImplementation({
      setup: (target) => (0,index_1yjhgwxn/* setupWebGpuColors */.o)(target, "zigzag"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the zigzag effect");
        const r = resolve(params);
        const colors = (0,index_1yjhgwxn/* getWebGpuColors */.B)(state, r.colors);
        const uniformData = new Float32Array([
          width,
          height,
          r.colors.length,
          r.direction === "horizontal" ? 0 : 1,
          r.thickness,
          r.spacing,
          r.angle * Math.PI / 180,
          r.offset,
          r.maskToSourceAlpha ? 1 : 0,
          0,
          0,
          0,
          r.amplitude,
          r.wavelength,
          0,
          0
        ]);
        (0,index_h8garhk2/* applyWebGpuSinglePass */.UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: ZIGZAG_WEBGPU_SHADER,
          uniformData
        }, {
          sourceFilter: null,
          auxiliaryTexture: {
            data: colors,
            width: r.colors.length,
            height: 1,
            format: "rgba8unorm"
          }
        });
      },
      cleanup: index_h8garhk2/* cleanupWebGpuSinglePass */.Gl
    }),
    webgl2: esm.Internals.createEffectImplementation({
      setup: (target) => setupZigzag(target),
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
        const paletteDirty = updatePalette(state, r.colors);
        const { gl, program, sourceTexture, paletteTexture, uniforms, vao } = state;
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sourceTexture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, paletteTexture);
        if (paletteDirty) {
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, r.colors.length, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, state.palettePixelData);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        gl.useProgram(program);
        if (uniforms.uSource)
          gl.uniform1i(uniforms.uSource, 0);
        if (uniforms.uPalette)
          gl.uniform1i(uniforms.uPalette, 1);
        (0,index_h8garhk2/* setEffectCoordinateUniforms */.zl)(gl, uniforms.uContentRect, uniforms.uEffectTextureSize, contentRect, width, height);
        if (uniforms.uNumColors)
          gl.uniform1f(uniforms.uNumColors, r.colors.length);
        if (uniforms.uDirection)
          gl.uniform1i(uniforms.uDirection, r.direction === "horizontal" ? 0 : 1);
        if (uniforms.uThickness)
          gl.uniform1f(uniforms.uThickness, r.thickness);
        if (uniforms.uSpacing)
          gl.uniform1f(uniforms.uSpacing, r.spacing);
        if (uniforms.uAngle)
          gl.uniform1f(uniforms.uAngle, r.angle * Math.PI / 180);
        if (uniforms.uOffset)
          gl.uniform1f(uniforms.uOffset, r.offset);
        if (uniforms.uAmplitude)
          gl.uniform1f(uniforms.uAmplitude, r.amplitude);
        if (uniforms.uWavelength)
          gl.uniform1f(uniforms.uWavelength, r.wavelength);
        if (uniforms.uMaskToSourceAlpha)
          gl.uniform1i(uniforms.uMaskToSourceAlpha, r.maskToSourceAlpha ? 1 : 0);
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.useProgram(null);
      },
      cleanup: ({
        gl,
        program,
        vao,
        vbo,
        sourceTexture,
        paletteTexture
      }) => {
        gl.deleteTexture(sourceTexture);
        gl.deleteTexture(paletteTexture);
        gl.deleteBuffer(vbo);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
      }
    })
  },
  schema: zigzagSchema2,
  validateParams: validateZigzagParams
});



;// ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/zigzag.mjs






/***/ }

}]);
//# sourceMappingURL=4313.bundle.js.map