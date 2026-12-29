"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[7935],{

/***/ 7935
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

// ESM COMPAT FLAG
__webpack_require__.r(__webpack_exports__);

// EXPORTS
__webpack_require__.d(__webpack_exports__, {
  tile: () => (/* reexport */ tile2)
});

// EXTERNAL MODULE: ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-zqvy14tj.mjs
var index_zqvy14tj = __webpack_require__(9361);
// EXTERNAL MODULE: ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-h8garhk2.mjs
var index_h8garhk2 = __webpack_require__(1961);
// EXTERNAL MODULE: ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-4fvp93ps.mjs
var index_4fvp93ps = __webpack_require__(1515);
// EXTERNAL MODULE: ../../node_modules/.bun/remotion@4.0.550+ab9c01e4ccdf52df/node_modules/remotion/dist/esm/index.mjs
var esm = __webpack_require__(6402);
;// ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/index-mghkesp3.mjs




// src/tile.ts


// src/tile-gpu-runtime.ts

var WEBGL_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;
uniform vec4 uBounds;
uniform vec4 uOptions;
void main() {
	vec2 p = vec2(gl_FragCoord.x, uOptions.y - gl_FragCoord.y);
	if (uOptions.z == 0.0 && uOptions.w == 0.0) {
		fragColor = texture(uSource, vUv);
		return;
	}
	if (uBounds.z <= 0.0 || uBounds.w <= 0.0) { fragColor = vec4(0.0); return; }
	vec2 q = (p - uBounds.xy) / uBounds.zw;
	if ((uOptions.z == 0.0 && (q.x < 0.0 || q.x >= 1.0)) || (uOptions.w == 0.0 && (q.y < 0.0 || q.y >= 1.0))) { fragColor = vec4(0.0); return; }
	vec2 local = mix(fract(q), 1.0 - fract(q), mod(floor(q), 2.0));
	vec2 samplePosition = uBounds.xy + local * uBounds.zw;
	vec2 sourceSize = vec2(textureSize(uSource, 0));
	if (any(lessThan(samplePosition, vec2(0.0))) || any(greaterThanEqual(samplePosition, sourceSize))) { fragColor = vec4(0.0); return; }
	vec2 uv = samplePosition / sourceSize;
	fragColor = texture(uSource, vec2(uv.x, 1.0 - uv.y));
}
`;
var WEBGPU_SHADER = `
${index_h8garhk2/* WEBGPU_SINGLE_PASS_VERTEX */.fH}
struct Params { bounds: vec4f, options: vec4f }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	let p = input.position.xy;
	if (params.options.z == 0.0 && params.options.w == 0.0) {
		return textureSampleLevel(source, sourceSampler, input.uv, 0);
	}
	if (params.bounds.z <= 0.0 || params.bounds.w <= 0.0) { return vec4f(0); }
	let q = (p - params.bounds.xy) / params.bounds.zw;
	if ((params.options.z == 0.0 && (q.x < 0.0 || q.x >= 1.0)) || (params.options.w == 0.0 && (q.y < 0.0 || q.y >= 1.0))) { return vec4f(0); }
	let tile = floor(q);
	let mirror = tile - 2.0 * floor(tile / 2.0);
	let local = mix(fract(q), vec2f(1) - fract(q), mirror);
	let samplePosition = params.bounds.xy + local * params.bounds.zw;
	let sourceSize = vec2f(textureDimensions(source));
	if (any(samplePosition < vec2f(0)) || any(samplePosition >= sourceSize)) { return vec4f(0); }
	return textureSampleLevel(source, sourceSampler, samplePosition / sourceSize, 0);
}
`;
var createTileGpuImplementations = ({
  setupBounds,
  getBounds,
  resolve
}) => ({
  webgl2: esm.Internals.createEffectImplementation({
    setup: (target) => ({
      bounds: setupBounds(target),
      render: (0,index_zqvy14tj/* setupSinglePass */.zE)(target, WEBGL_SHADER, "tile", [
        "uBounds",
        "uOptions"
      ])
    }),
    apply: ({ source, width, height, params, state, flipSourceY }) => {
      const r = resolve(params);
      const bounds = r.horizontal || r.vertical ? getBounds({ source, width, height, params, state: state.bounds }) : null;
      (0,index_zqvy14tj/* prepareSinglePassSource */.yc)({
        state: state.render,
        source,
        width,
        height,
        flipSourceY
      });
      const { gl, uniforms } = state.render;
      gl.uniform4f(uniforms.uBounds, bounds?.left ?? 0, bounds?.top ?? 0, bounds?.width ?? 0, bounds?.height ?? 0);
      gl.uniform4f(uniforms.uOptions, width, height, Number(r.horizontal), Number(r.vertical));
      (0,index_zqvy14tj/* drawSinglePass */.CT)(state.render);
    },
    cleanup: (state) => (0,index_zqvy14tj/* cleanupSinglePass */.ww)(state.render)
  }),
  webgpu: esm.Internals.createEffectImplementation({
    setup: (target) => ({
      bounds: setupBounds(target),
      render: (0,index_h8garhk2/* setupWebGpuSinglePass */.DS)(target, "tile")
    }),
    apply: ({ source, width, height, params, state, gpuDevice }) => {
      if (!gpuDevice) {
        throw new Error("A WebGPU device is required for the tile effect");
      }
      const r = resolve(params);
      const bounds = r.horizontal || r.vertical ? getBounds({ source, width, height, params, state: state.bounds }) : null;
      (0,index_h8garhk2/* applyWebGpuSinglePass */.UI)({
        state: state.render,
        source,
        width,
        height,
        device: gpuDevice,
        shader: WEBGPU_SHADER,
        uniformData: new Float32Array([
          bounds?.left ?? 0,
          bounds?.top ?? 0,
          bounds?.width ?? 0,
          bounds?.height ?? 0,
          width,
          height,
          Number(r.horizontal),
          Number(r.vertical)
        ])
      });
    },
    cleanup: (state) => (0,index_h8garhk2/* cleanupWebGpuSinglePass */.Gl)(state.render)
  })
});

// src/tile.ts
var { createEffect } = esm.Internals;
var DEFAULT_HORIZONTAL = true;
var DEFAULT_VERTICAL = true;
var tileSchema = {
  horizontal: {
    type: "boolean",
    default: DEFAULT_HORIZONTAL,
    description: "Horizontal"
  },
  vertical: {
    type: "boolean",
    default: DEFAULT_VERTICAL,
    description: "Vertical"
  }
};
var resolve = (params) => ({
  horizontal: params.horizontal ?? DEFAULT_HORIZONTAL,
  vertical: params.vertical ?? DEFAULT_VERTICAL
});
var validateTileParams = (params) => {
  (0,index_4fvp93ps/* assertEffectParamsObject */.db)(params, "Tile");
  (0,index_4fvp93ps/* assertOptionalBoolean */.fX)(params.horizontal, "horizontal");
  (0,index_4fvp93ps/* assertOptionalBoolean */.fX)(params.vertical, "vertical");
};
var setupTile = (target) => {
  const boundsCanvas = target.ownerDocument.createElement("canvas");
  const boundsContext = boundsCanvas.getContext("2d", {
    colorSpace: "srgb",
    willReadFrequently: true
  });
  if (!boundsContext) {
    throw new Error("Failed to acquire 2D context for tile effect.");
  }
  const tileCanvas = target.ownerDocument.createElement("canvas");
  const tileContext = tileCanvas.getContext("2d");
  if (!tileContext) {
    throw new Error("Failed to acquire 2D context for tile effect.");
  }
  return { boundsCanvas, boundsContext, tileCanvas, tileContext };
};
var getTileBounds = ({
  source,
  width,
  height,
  params,
  state
}) => {
  const r = resolve(params);
  if (state.boundsCanvas.width !== width || state.boundsCanvas.height !== height) {
    state.boundsCanvas.width = width;
    state.boundsCanvas.height = height;
  }
  state.boundsContext.clearRect(0, 0, width, height);
  state.boundsContext.drawImage(source, 0, 0, width, height);
  const pixels = state.boundsContext.getImageData(0, 0, width, height).data;
  const rowMaximumAlpha = (y) => {
    let maximumAlpha = 0;
    for (let x = 0;x < width; x++) {
      maximumAlpha = Math.max(maximumAlpha, pixels[(y * width + x) * 4 + 3]);
    }
    return maximumAlpha;
  };
  const columnMaximumAlpha = (x, visibleTop, visibleBottom) => {
    let maximumAlpha = 0;
    for (let y = visibleTop;y <= visibleBottom; y++) {
      maximumAlpha = Math.max(maximumAlpha, pixels[(y * width + x) * 4 + 3]);
    }
    return maximumAlpha;
  };
  let top = 0;
  while (top < height && rowMaximumAlpha(top) === 0) {
    top++;
  }
  if (top === height) {
    return null;
  }
  let bottom = height - 1;
  while (bottom > top && rowMaximumAlpha(bottom) === 0) {
    bottom--;
  }
  let left = 0;
  while (left < width && columnMaximumAlpha(left, top, bottom) === 0) {
    left++;
  }
  let right = width - 1;
  while (right > left && columnMaximumAlpha(right, top, bottom) === 0) {
    right--;
  }
  if (r.vertical && top < bottom) {
    if (rowMaximumAlpha(top) < rowMaximumAlpha(top + 1)) {
      top++;
    }
    if (rowMaximumAlpha(bottom) < rowMaximumAlpha(bottom - 1)) {
      bottom--;
    }
  }
  if (r.horizontal && left < right) {
    if (columnMaximumAlpha(left, top, bottom) < columnMaximumAlpha(left + 1, top, bottom)) {
      left++;
    }
    if (columnMaximumAlpha(right, top, bottom) < columnMaximumAlpha(right - 1, top, bottom)) {
      right--;
    }
  }
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
};
var tile2 = createEffect({
  type: "dev.remotion.effects.tile",
  label: "tile()",
  documentationLink: "https://www.remotion.dev/effects/tile",
  calculateKey: (params) => {
    const r = resolve(params);
    return `tile-${r.horizontal}-${r.vertical}`;
  },
  implementations: {
    ...createTileGpuImplementations({
      setupBounds: setupTile,
      getBounds: getTileBounds,
      resolve
    }),
    "2d": esm.Internals.createEffectImplementation({
      setup: setupTile,
      apply: ({ source, target, width, height, params, state }) => {
        const context = target.getContext("2d");
        if (!context) {
          throw new Error("Failed to acquire 2D context for tile effect. The canvas may have been assigned a different context type.");
        }
        const r = resolve(params);
        context.clearRect(0, 0, width, height);
        if (!r.horizontal && !r.vertical) {
          context.drawImage(source, 0, 0, width, height);
          return;
        }
        const bounds = getTileBounds({ source, width, height, params, state });
        if (!bounds)
          return;
        const { left, top } = bounds;
        const tileWidth = bounds.width;
        const tileHeight = bounds.height;
        state.tileCanvas.width = tileWidth;
        state.tileCanvas.height = tileHeight;
        state.tileContext.clearRect(0, 0, tileWidth, tileHeight);
        state.tileContext.drawImage(source, left, top, tileWidth, tileHeight, 0, 0, tileWidth, tileHeight);
        context.clearRect(0, 0, width, height);
        const startX = r.horizontal ? left - Math.ceil(left / tileWidth) * tileWidth : left;
        const startY = r.vertical ? top - Math.ceil(top / tileHeight) * tileHeight : top;
        const endX = r.horizontal ? width : left + tileWidth;
        const endY = r.vertical ? height : top + tileHeight;
        for (let y = startY;y < endY; y += tileHeight) {
          const tileY = Math.round((y - top) / tileHeight);
          const mirrorY = r.vertical && Math.abs(tileY) % 2 === 1;
          for (let x = startX;x < endX; x += tileWidth) {
            const tileX = Math.round((x - left) / tileWidth);
            const mirrorX = r.horizontal && Math.abs(tileX) % 2 === 1;
            context.save();
            context.translate(mirrorX ? x + tileWidth : x, mirrorY ? y + tileHeight : y);
            context.scale(mirrorX ? -1 : 1, mirrorY ? -1 : 1);
            context.drawImage(state.tileCanvas, 0, 0);
            context.restore();
          }
        }
      },
      cleanup: () => {
        return;
      }
    })
  },
  schema: tileSchema,
  validateParams: validateTileParams
});



;// ../../node_modules/.bun/@remotion+effects@4.0.550+ab9c01e4ccdf52df/node_modules/@remotion/effects/dist/esm/preview/tile.mjs






/***/ }

}]);
//# sourceMappingURL=7935.bundle.js.map