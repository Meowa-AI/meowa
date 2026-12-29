"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[3803],{

/***/ 1515
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   b3: () => (/* binding */ assertRequiredColor),
/* harmony export */   c1: () => (/* binding */ assertRequiredFiniteNumber),
/* harmony export */   db: () => (/* binding */ assertEffectParamsObject),
/* harmony export */   fX: () => (/* binding */ assertOptionalBoolean),
/* harmony export */   gu: () => (/* binding */ assertOptionalColor)
/* harmony export */ });
// src/validate-effect-param.ts
var assertEffectParamsObject = (params, effectLabel) => {
  if (params === null || typeof params !== "object") {
    throw new TypeError(`${effectLabel} effect requires a parameters object, but got ${JSON.stringify(params)}`);
  }
};
var assertRequiredFiniteNumber = (value, name) => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`"${name}" must be a finite number, but got ${JSON.stringify(value)}`);
  }
};
var assertRequiredColor = (value, name) => {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`"${name}" must be a non-empty string, but got ${JSON.stringify(value)}`);
  }
};
var assertOptionalColor = (value, name) => {
  if (value === undefined) {
    return;
  }
  assertRequiredColor(value, name);
};
var assertOptionalBoolean = (value, name) => {
  if (value === undefined) {
    return;
  }
  if (typeof value !== "boolean") {
    throw new TypeError(`"${name}" must be a boolean, but got ${JSON.stringify(value)}`);
  }
};




/***/ },

/***/ 1961
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   DS: () => (/* binding */ setupWebGpuSinglePass),
/* harmony export */   Gl: () => (/* binding */ cleanupWebGpuSinglePass),
/* harmony export */   JR: () => (/* binding */ getSharedWebGpuResources),
/* harmony export */   UI: () => (/* binding */ applyWebGpuSinglePass),
/* harmony export */   VM: () => (/* binding */ writeEffectGeometry),
/* harmony export */   c4: () => (/* binding */ createEffectGeometryBuffer),
/* harmony export */   fH: () => (/* binding */ WEBGPU_SINGLE_PASS_VERTEX),
/* harmony export */   lI: () => (/* binding */ EFFECT_COORDINATES_GLSL),
/* harmony export */   x7: () => (/* binding */ elementUvToTextureUv),
/* harmony export */   zl: () => (/* binding */ setEffectCoordinateUniforms)
/* harmony export */ });
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(6402);
// src/webgpu-single-pass-runtime.ts


// src/effect-coordinates.ts
var elementUvToTextureUv = (uv, rect, width, height) => [
  uv[0] * (rect.width / width) + rect.x / width,
  uv[1] * (rect.height / height) + rect.y / height
];
var setEffectCoordinateUniforms = (gl, contentRectLocation, sizeLocation, rect, width, height) => {
  gl.uniform4f(contentRectLocation, rect.x, rect.y, rect.width, rect.height);
  gl.uniform2f(sizeLocation, width, height);
};
var EFFECT_COORDINATES_GLSL = `
uniform vec4 uContentRect;
uniform vec2 uEffectTextureSize;

vec2 textureUvToElementUv(vec2 uv, vec2 textureSize) {
	return uv * (textureSize / uContentRect.zw) - uContentRect.xy / uContentRect.zw;
}

vec2 elementUvToTextureUv(vec2 uv, vec2 textureSize) {
	return uv * (uContentRect.zw / textureSize) + uContentRect.xy / textureSize;
}

vec2 texturePixelToElementPixelBottomLeft(vec2 pixel, float textureHeight) {
	return pixel - vec2(uContentRect.x, textureHeight - (uContentRect.y + uContentRect.w));
}

vec2 textureUvToElementUvBottomLeft(vec2 uv, vec2 textureSize) {
	vec2 origin = vec2(uContentRect.x, textureSize.y - (uContentRect.y + uContentRect.w));
	return uv * (textureSize / uContentRect.zw) - origin / uContentRect.zw;
}

vec2 elementUvToTextureUvBottomLeft(vec2 uv, vec2 textureSize) {
	vec2 origin = vec2(uContentRect.x, textureSize.y - (uContentRect.y + uContentRect.w));
	return uv * (uContentRect.zw / textureSize) + origin / textureSize;
}
`;
var EFFECT_COORDINATES_WGSL = `
struct EffectGeometry {
	contentRect: vec4f,
	textureSize: vec2f,
}
@group(0) @binding(4) var<uniform> effectGeometry: EffectGeometry;

fn textureUvToElementUv(uv: vec2f, textureSize: vec2f) -> vec2f {
	let rect = effectGeometry.contentRect;
	return uv * (textureSize / rect.zw) - rect.xy / rect.zw;
}

fn elementUvToTextureUv(uv: vec2f, textureSize: vec2f) -> vec2f {
	let rect = effectGeometry.contentRect;
	return uv * (rect.zw / textureSize) + rect.xy / textureSize;
}

fn texturePixelToElementPixelBottomLeft(pixel: vec2f, textureHeight: f32) -> vec2f {
	let rect = effectGeometry.contentRect;
	return pixel - vec2f(rect.x, textureHeight - (rect.y + rect.w));
}

fn textureUvToElementUvBottomLeft(uv: vec2f, textureSize: vec2f) -> vec2f {
	let rect = effectGeometry.contentRect;
	let origin = vec2f(rect.x, textureSize.y - (rect.y + rect.w));
	return uv * (textureSize / rect.zw) - origin / rect.zw;
}

fn elementUvToTextureUvBottomLeft(uv: vec2f, textureSize: vec2f) -> vec2f {
	let rect = effectGeometry.contentRect;
	let origin = vec2f(rect.x, textureSize.y - (rect.y + rect.w));
	return uv * (rect.zw / textureSize) + origin / textureSize;
}
`;
var createEffectGeometryBuffer = (device) => ({
  buffer: device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
  }),
  data: new Float32Array(8),
  lastRect: null
});
var writeEffectGeometry = (device, geometry, contentRect, width, height) => {
  const { data } = geometry;
  if (geometry.lastRect === contentRect && data[4] === width && data[5] === height) {
    return;
  }
  data[0] = contentRect?.x ?? 0;
  data[1] = contentRect?.y ?? 0;
  data[2] = contentRect?.width ?? width;
  data[3] = contentRect?.height ?? height;
  data[4] = width;
  data[5] = height;
  device.queue.writeBuffer(geometry.buffer, 0, data);
  geometry.lastRect = contentRect;
};

// src/shared-webgpu-resources.ts
var deviceResources = new WeakMap;
var lostDevices = new WeakSet;
var getSharedWebGpuResources = ({
  device,
  key,
  create
}) => {
  if (lostDevices.has(device)) {
    throw new Error("Cannot create WebGPU resources with a lost device");
  }
  let resources = deviceResources.get(device);
  if (!resources) {
    resources = new Map;
    deviceResources.set(device, resources);
    const cached = resources;
    device.lost.then(() => {
      lostDevices.add(device);
      cached.clear();
      deviceResources.delete(device);
    });
  }
  if (resources.has(key)) {
    return resources.get(key);
  }
  const shared = create();
  resources.set(key, shared);
  return shared;
};

// src/webgpu-single-pass-runtime.ts
var FRAGMENT_ENTRY = "@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {";
var FLOAT_OUTPUT = `
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	return clamp(effectFragment(input), vec4f(0.0), vec4f(1.0));
}
`;
var DITHERED_OUTPUT = `
fn ditherHash(pixel: vec2u) -> f32 {
	var value = pixel.x * 1664525u + pixel.y * 1013904223u;
	value = value ^ (value >> 16u);
	value = value * 2246822519u;
	value = value ^ (value >> 13u);
	return f32(value & 65535u) / 65535.0;
}

@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
	let color = effectFragment(input);
	let alpha = clamp(color.a, 0.0, 1.0);
	// +/- 0.36 of an 8-bit step, so values that are exact 8-bit codes still
	// round back to themselves after float16 storage.
	let pixel = vec2i(floor(input.position.xy - effectGeometry.contentRect.xy));
	let noise = (ditherHash(bitcast<vec2u>(pixel)) - 0.5) * (0.72 / 255.0);
	return vec4f(clamp(color.rgb + vec3f(noise), vec3f(0.0), vec3f(alpha)), alpha);
}
`;
var shaderForVariant = (shader, variant) => variant === "plain" ? shader : shader.replace(FRAGMENT_ENTRY, "fn effectFragment(input: VertexOutput) -> vec4f {") + (variant === "float" ? FLOAT_OUTPUT : DITHERED_OUTPUT);
var floatRejected = new WeakSet;
var releasePrecise = (resources) => {
  if (!resources.precise)
    return;
  resources.precise.destroyed = true;
  resources.precise.texture.destroy();
  resources.precise = null;
};
var WEBGPU_SINGLE_PASS_VERTEX = `
${EFFECT_COORDINATES_WGSL}
struct VertexOutput {
	@builtin(position) position: vec4f,
	@location(0) uv: vec2f,
}

@vertex fn vertex(@builtin(vertex_index) index: u32) -> VertexOutput {
	let positions = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
	let position = positions[index];
	var output: VertexOutput;
	output.position = vec4f(position, 0, 1);
	output.uv = vec2f(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
	return output;
}
`;
var setupWebGpuSinglePass = (target, label) => {
  const context = target.getContext("webgpu");
  if (!context) {
    throw new Error(`WebGPU is not available for the ${label} effect`);
  }
  return { context, label, resources: null };
};
var cleanupWebGpuSinglePass = (state) => {
  state.resources?.source?.texture.destroy();
  state.resources?.uniforms.destroy();
  state.resources?.geometry.buffer.destroy();
  state.resources?.auxiliary?.texture.destroy();
  if (state.resources)
    releasePrecise(state.resources);
  state.resources = null;
  state.context.unconfigure();
};
var applyWebGpuSinglePass = ({
  state,
  source,
  device,
  width: outputWidth,
  height: outputHeight,
  shader,
  uniformData
}, options = null, contentRect = null) => {
  const sourceFilter = options?.sourceFilter ?? "linear";
  const auxiliaryTexture = options?.auxiliaryTexture ?? null;
  const width = "displayWidth" in source ? source.displayWidth : ("videoWidth" in source) ? source.videoWidth : ("naturalWidth" in source) ? source.naturalWidth : typeof source.width === "number" ? source.width : source.width.baseVal.value;
  const height = "displayHeight" in source ? source.displayHeight : ("videoHeight" in source) ? source.videoHeight : ("naturalHeight" in source) ? source.naturalHeight : typeof source.height === "number" ? source.height : source.height.baseVal.value;
  const uniformBufferSize = Math.max(16, Math.ceil(uniformData.byteLength / 16) * 16);
  const target = state.context.canvas;
  const link = remotion__WEBPACK_IMPORTED_MODULE_0__.Internals.getEffectChainLink(target);
  const floatCapable = link !== null && shader.split(FRAGMENT_ENTRY).length === 2 && !floatRejected.has(device);
  const upstreamCandidate = floatCapable ? remotion__WEBPACK_IMPORTED_MODULE_0__.Internals.getEffectChainLink(source)?.precise : null;
  const upstream = upstreamCandidate && !upstreamCandidate.destroyed && upstreamCandidate.device === device ? upstreamCandidate : null;
  const float = floatCapable && (!link.final || upstream !== null);
  const variant = !float ? "plain" : link.final ? "dither" : "float";
  if (state.resources && (state.resources.device !== device || state.resources.shader !== shader || state.resources.uniformBufferSize !== uniformBufferSize || state.resources.sourceFilter !== sourceFilter || (state.resources.auxiliary?.width ?? null) !== (auxiliaryTexture?.width ?? null) || (state.resources.auxiliary?.height ?? null) !== (auxiliaryTexture?.height ?? null) || (state.resources.auxiliary?.format ?? null) !== (auxiliaryTexture?.format ?? null))) {
    cleanupWebGpuSinglePass(state);
  }
  if (!state.resources) {
    const format = navigator.gpu.getPreferredCanvasFormat();
    state.context.configure({ device, format, alphaMode: "premultiplied" });
    const shared = getSharedWebGpuResources({
      device,
      key: JSON.stringify([
        "single-pass-layout",
        sourceFilter,
        auxiliaryTexture?.format ?? null
      ]),
      create: () => {
        const bindGroupLayout = device.createBindGroupLayout({
          entries: [
            ...auxiliaryTexture ? [
              {
                binding: 3,
                visibility: GPUShaderStage.FRAGMENT,
                texture: {
                  sampleType: auxiliaryTexture.format === "rgba32float" ? "unfilterable-float" : "float"
                }
              }
            ] : [],
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
            {
              binding: 2,
              visibility: GPUShaderStage.FRAGMENT,
              buffer: { type: "uniform" }
            },
            {
              binding: 4,
              visibility: GPUShaderStage.FRAGMENT,
              buffer: { type: "uniform" }
            }
          ]
        });
        const pipelineLayout = device.createPipelineLayout({
          bindGroupLayouts: [bindGroupLayout]
        });
        const sampler = device.createSampler({
          addressModeU: "clamp-to-edge",
          addressModeV: "clamp-to-edge",
          magFilter: sourceFilter,
          minFilter: sourceFilter
        });
        return { sampler, bindGroupLayout, pipelineLayout };
      }
    });
    const uniforms = device.createBuffer({
      size: uniformBufferSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    const auxiliary = auxiliaryTexture ? {
      texture: device.createTexture({
        size: [auxiliaryTexture.width, auxiliaryTexture.height],
        format: auxiliaryTexture.format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
      }),
      width: auxiliaryTexture.width,
      height: auxiliaryTexture.height,
      format: auxiliaryTexture.format,
      uploadedData: null
    } : null;
    state.resources = {
      device,
      shader,
      uniformBufferSize,
      sourceFilter,
      auxiliary,
      format,
      pipelines: new Map,
      pipelineLayout: shared.pipelineLayout,
      uniforms,
      geometry: createEffectGeometryBuffer(device),
      sampler: shared.sampler,
      bindGroupLayout: shared.bindGroupLayout,
      source: null,
      upstreamBindGroups: new WeakMap,
      precise: null
    };
  }
  const { resources } = state;
  const pipelineFor = (pipelineVariant, targetFormat) => {
    const cached = resources.pipelines.get(pipelineVariant);
    if (cached)
      return cached;
    const pipeline = getSharedWebGpuResources({
      device,
      key: JSON.stringify([
        "single-pass",
        shader,
        targetFormat,
        pipelineVariant
      ]),
      create: () => {
        const module = device.createShaderModule({
          code: shaderForVariant(shader, pipelineVariant),
          label: state.label
        });
        return device.createRenderPipeline({
          label: state.label,
          layout: resources.pipelineLayout,
          vertex: { module, entryPoint: "vertex" },
          fragment: {
            module,
            entryPoint: "fragment",
            targets: [{ format: targetFormat }]
          },
          primitive: { topology: "triangle-list" }
        });
      }
    });
    resources.pipelines.set(pipelineVariant, pipeline);
    return pipeline;
  };
  const createBindGroup = (view) => device.createBindGroup({
    layout: resources.bindGroupLayout,
    entries: [
      ...resources.auxiliary ? [{ binding: 3, resource: resources.auxiliary.texture.createView() }] : [],
      { binding: 0, resource: view },
      { binding: 1, resource: resources.sampler },
      { binding: 2, resource: { buffer: resources.uniforms } },
      { binding: 4, resource: { buffer: resources.geometry.buffer } }
    ]
  });
  const sourceFormat = float ? "rgba16float" : "rgba8unorm";
  if (!upstream && resources.source && (resources.source.width !== width || resources.source.height !== height || resources.source.format !== sourceFormat)) {
    resources.source.texture.destroy();
    resources.source = null;
  }
  if (resources.precise && (!float || resources.precise.width !== target.width || resources.precise.height !== target.height)) {
    releasePrecise(resources);
  }
  const upstreamBindGroup = upstream ? resources.upstreamBindGroups.get(upstream) ?? null : null;
  const canvasVariant = variant === "dither" ? "dither" : "plain";
  const validationLink = float && ((upstream ? upstreamBindGroup === null : resources.source === null) || variant === "float" && (resources.precise === null || !resources.pipelines.has("float")) || !resources.pipelines.has(canvasVariant)) ? link : null;
  if (validationLink) {
    device.pushErrorScope("out-of-memory");
    device.pushErrorScope("validation");
  }
  try {
    let bindGroup;
    if (upstream) {
      bindGroup = upstreamBindGroup ?? createBindGroup(upstream.view);
      if (!upstreamBindGroup) {
        resources.upstreamBindGroups.set(upstream, bindGroup);
      }
    } else {
      if (!resources.source) {
        const texture = device.createTexture({
          size: [width, height],
          format: sourceFormat,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
        });
        resources.source = {
          texture,
          bindGroup: createBindGroup(texture.createView()),
          width,
          height,
          format: sourceFormat
        };
      }
      device.queue.copyExternalImageToTexture({ source }, { texture: resources.source.texture, premultipliedAlpha: true }, [width, height]);
      bindGroup = resources.source.bindGroup;
    }
    if (auxiliaryTexture && resources.auxiliary && resources.auxiliary.uploadedData !== auxiliaryTexture.data) {
      device.queue.writeTexture({ texture: resources.auxiliary.texture }, auxiliaryTexture.data, {
        bytesPerRow: auxiliaryTexture.width * 4 * auxiliaryTexture.data.BYTES_PER_ELEMENT
      }, [auxiliaryTexture.width, auxiliaryTexture.height]);
      resources.auxiliary.uploadedData = auxiliaryTexture.data;
    }
    device.queue.writeBuffer(resources.uniforms, 0, uniformData);
    writeEffectGeometry(device, resources.geometry, contentRect ?? link?.contentRect ?? null, outputWidth, outputHeight);
    const encoder = device.createCommandEncoder();
    const draw = (view, pipeline) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: "clear",
            storeOp: "store"
          }
        ]
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3);
      pass.end();
    };
    if (variant === "float" && link) {
      if (!resources.precise) {
        const texture = device.createTexture({
          size: [target.width, target.height],
          format: "rgba16float",
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
        });
        resources.precise = {
          texture,
          view: texture.createView(),
          device,
          width: target.width,
          height: target.height,
          destroyed: false
        };
      }
      draw(resources.precise.view, pipelineFor("float", "rgba16float"));
      link.precise = resources.precise;
    }
    draw(state.context.getCurrentTexture().createView(), pipelineFor(canvasVariant, resources.format));
    device.queue.submit([encoder.finish()]);
  } finally {
    if (validationLink) {
      validationLink.check = Promise.allSettled([
        device.popErrorScope(),
        device.popErrorScope()
      ]).then((results) => {
        const valid = results.every((result) => result.status === "fulfilled" && result.value === null);
        if (!valid)
          floatRejected.add(device);
        return valid;
      });
    }
  }
};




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

/***/ 3803
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   thermalVision: () => (/* binding */ thermalVision),
/* harmony export */   thermalVisionSchema: () => (/* binding */ thermalVisionSchema)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(6402);




// src/thermal-vision.ts


// src/thermal-vision-webgpu-shader.ts
var THERMAL_VISION_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;

struct Params { amount: f32, paletteLength: f32, }
@group(0) @binding(3) var palette: texture_2d<f32>;
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let color=textureSampleLevel(source,sourceSampler,input.uv,0);
  if(color.a<=0.001) { return vec4f(0); }
  let rgb=color.rgb/color.a;
  let luminance=dot(rgb,vec3f(0.299,0.587,0.114));
  let position=clamp(luminance,0.0,1.0)*(max(params.paletteLength,2.0)-1.0);
  let index=i32(floor(position));
  let first=textureLoad(palette,vec2i(index,0),0).rgb;
  let last=textureLoad(palette,vec2i(min(index+1,i32(params.paletteLength)-1),0),0).rgb;
  let thermal=mix(first,last,fract(position));
  return vec4f(mix(rgb,thermal,clamp(params.amount,0.0,1.0))*color.a,color.a);
}

`;

// src/thermal-vision.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_3__.Internals;
var DEFAULT_AMOUNT = 1;
var DEFAULT_PALETTE = [
  "#020617",
  "#1238ff",
  "#00a6ff",
  "#00c853",
  "#d6f542",
  "#ffb000",
  "#ff2f00",
  "#ffffff"
];
var thermalVisionSchema = {
  amount: _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .colorAmountSchema */ .HQ,
  palette: {
    type: "array",
    item: {
      type: "color"
    },
    default: DEFAULT_PALETTE,
    minLength: 2,
    newItemDefault: "#00c853",
    description: "Palette",
    keyframable: false
  }
};
var resolve = (p) => ({
  amount: p.amount ?? DEFAULT_AMOUNT,
  palette: p.palette ?? DEFAULT_PALETTE
});
var validatePalette = (palette) => {
  if (palette === undefined) {
    return;
  }
  if (!Array.isArray(palette) || palette.length < 2) {
    throw new TypeError(`"palette" must be an array with at least 2 colors, but got ${JSON.stringify(palette)}`);
  }
  for (let i = 0;i < palette.length; i++) {
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertRequiredColor */ .b3)(palette[i], `palette[${i}]`);
  }
};
var validateThermalVisionParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertEffectParamsObject */ .db)(params, "Thermal vision");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.amount, "amount");
  validatePalette(params.palette);
  const { amount } = resolve(params);
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .validateUnitInterval */ .yk)(amount, "amount");
};
var THERMAL_VISION_VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;

void main() {
	vUv = aUv;
	gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var THERMAL_VISION_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform sampler2D uPalette;
uniform float uPaletteLength;
uniform float uAmount;

vec3 paletteColor(float luminance) {
	float length = max(uPaletteLength, 2.0);
	float texCoord = (clamp(luminance, 0.0, 1.0) * (length - 1.0) + 0.5) / length;
	return texture(uPalette, vec2(texCoord, 0.5)).rgb;
}

void main() {
	vec4 texColor = texture(uSource, vUv);
	float alpha = texColor.a;

	if (alpha <= 0.001) {
		fragColor = vec4(0.0);
		return;
	}

	vec3 rgb = texColor.rgb / alpha;
	float luminance = dot(rgb, vec3(0.299, 0.587, 0.114));
	vec3 thermalRgb = paletteColor(luminance);
	vec3 mixedRgb = mix(rgb, thermalRgb, clamp(uAmount, 0.0, 1.0));

	fragColor = vec4(mixedRgb * alpha, alpha);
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
    throw new Error(`Thermal vision shader compile failed: ${log ?? "(no log)"}`);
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
    throw new Error(`Thermal vision program link failed: ${log ?? "(no log)"}`);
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
var setupThermalVision = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl) {
    throw createWebGL2ContextError("thermal vision effect");
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const program = createProgram(gl, THERMAL_VISION_VS, THERMAL_VISION_FS);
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
    paletteTexture: createTexture(gl, gl.LINEAR),
    colorCtx,
    uniforms: {
      uSource: gl.getUniformLocation(program, "uSource"),
      uPalette: gl.getUniformLocation(program, "uPalette"),
      uPaletteLength: gl.getUniformLocation(program, "uPaletteLength"),
      uAmount: gl.getUniformLocation(program, "uAmount")
    },
    cachedPaletteKey: "",
    palettePixelData: new Uint8Array(0)
  };
};
var updatePalette = (state, palette) => {
  const paletteKey = palette.join("|");
  const paletteDirty = state.cachedPaletteKey !== paletteKey;
  if (!paletteDirty) {
    return false;
  }
  state.cachedPaletteKey = paletteKey;
  const len = palette.length * 4;
  state.palettePixelData = new Uint8Array(len);
  const { palettePixelData } = state;
  for (let i = 0;i < palette.length; i++) {
    const color = (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .parseColorRgba */ .zp)(state.colorCtx, palette[i]);
    palettePixelData[i * 4] = color[0];
    palettePixelData[i * 4 + 1] = color[1];
    palettePixelData[i * 4 + 2] = color[2];
    palettePixelData[i * 4 + 3] = color[3];
  }
  return true;
};
var thermalVision = createEffect({
  type: "remotion/thermal-vision",
  label: "thermalVision()",
  documentationLink: "https://www.remotion.dev/effects/thermal-vision",
  calculateKey: (params) => {
    const r = resolve(params);
    return `thermal-vision-${r.amount}-${r.palette.join("|")}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_3__.Internals.createEffectImplementation({
      setup: (target) => {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const colorCtx = canvas.getContext("2d", { willReadFrequently: true });
        if (!colorCtx)
          throw new Error("Failed to acquire 2D context for color parsing");
        return {
          ...(0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupWebGpuSinglePass */ .DS)(target, "thermal-vision"),
          colorCtx,
          cachedPaletteKey: "",
          palettePixelData: new Uint8Array(0)
        };
      },
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the thermal-vision effect");
        const r = resolve(params);
        const uniformData = new Float32Array([
          r.amount,
          r.palette.length,
          0,
          0
        ]);
        updatePalette(state, r.palette);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: THERMAL_VISION_WEBGPU_SHADER,
          uniformData
        }, {
          sourceFilter: null,
          auxiliaryTexture: {
            data: state.palettePixelData,
            width: r.palette.length,
            height: 1,
            format: "rgba8unorm"
          }
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_3__.Internals.createEffectImplementation({
      setup: (target) => setupThermalVision(target),
      apply: ({ source, width, height, params, state, flipSourceY }) => {
        const r = resolve(params);
        const paletteDirty = updatePalette(state, r.palette);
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
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, r.palette.length, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, state.palettePixelData);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        }
        gl.useProgram(program);
        if (uniforms.uSource)
          gl.uniform1i(uniforms.uSource, 0);
        if (uniforms.uPalette)
          gl.uniform1i(uniforms.uPalette, 1);
        if (uniforms.uPaletteLength)
          gl.uniform1f(uniforms.uPaletteLength, r.palette.length);
        if (uniforms.uAmount)
          gl.uniform1f(uniforms.uAmount, r.amount);
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.useProgram(null);
      },
      cleanup: ({ gl, program, vao, vbo, sourceTexture, paletteTexture }) => {
        gl.deleteTexture(sourceTexture);
        gl.deleteTexture(paletteTexture);
        gl.deleteBuffer(vbo);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
      }
    })
  },
  schema: thermalVisionSchema,
  validateParams: validateThermalVisionParams
});



/***/ }

}]);
//# sourceMappingURL=3803.bundle.js.map