"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[7127],{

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

/***/ 7127
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   noiseDisplacement: () => (/* binding */ noiseDisplacement)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(6402);




// src/noise-displacement.ts


// src/noise-displacement-webgpu-shader.ts
var NOISE_DISPLACEMENT_WEBGPU_SHADER = `
${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .WEBGPU_SINGLE_PASS_VERTEX */ .fH}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;

struct Params { size: vec2f, center: vec2f, radius: f32, strength: f32, seed: f32, grainSize: f32, passes: f32, blur: f32, feather: f32, biasDirection: f32, biasAmount: f32, }
const DISC = array<vec2f,9>(vec2f(0),vec2f(1,0),vec2f(-1,0),vec2f(0,1),vec2f(0,-1),vec2f(0.707,0.707),vec2f(-0.707,0.707),vec2f(0.707,-0.707),vec2f(-0.707,-0.707));
const DISC_W = array<f32,9>(1.0,0.7,0.7,0.7,0.7,0.5,0.5,0.5,0.5);
fn hash12(p: vec2f) -> f32 {
  var p3=fract(p.xyx*0.1031+vec3f(params.seed*0.0973));
  p3 += vec3f(dot(p3,p3.yzx+vec3f(33.33)));
  return fract((p3.x+p3.y)*p3.z);
}
fn valueNoise(p: vec2f) -> f32 {
  let i=floor(p); let f=fract(p); let u=f*f*(vec2f(3.0)-2.0*f);
  return mix(mix(hash12(i),hash12(i+vec2f(1,0)),u.x),mix(hash12(i+vec2f(0,1)),hash12(i+vec2f(1,1)),u.x),u.y);
}
fn noiseVector(p: vec2f) -> vec2f { return vec2f(valueNoise(p+vec2f(17.13,71.79)),valueNoise(p+vec2f(83.41,29.67)))*2.0-vec2f(1.0); }
fn effectMask(pixel: vec2f) -> f32 {
  let radius=params.radius*min(effectGeometry.contentRect.z,effectGeometry.contentRect.w);
  let distance=length(pixel-params.center*effectGeometry.contentRect.zw);
  if(distance>=radius) { return 0.0; }
  if(params.feather<=0.0001) { return 1.0; }
  return 1.0-smoothstep(radius*(1.0-params.feather),radius,distance);
}
fn sampleSource(pixel: vec2f) -> vec4f { return textureSampleLevel(source,sourceSampler,clamp(pixel/params.size,vec2f(0),vec2f(1)),0); }
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
  let pixel=input.uv*params.size;
  let elementPixel=pixel-effectGeometry.contentRect.xy;
  let mask=effectMask(elementPixel);
  if(mask<=0.0 || params.strength<=0.0) { return textureSampleLevel(source,sourceSampler,input.uv,0); }
  let noiseCoord=elementPixel/max(params.grainSize,0.001);
  let direction=params.biasDirection*3.141592653589793/180.0;
  let displacement=(noiseVector(noiseCoord)+vec2f(cos(direction),sin(direction))*params.biasAmount)*params.strength*mask;
  let passes=max(i32(params.passes),1);
  let blurRadius=params.blur*mask;
  let blurTaps=select(1,9,blurRadius>0.5);
  var color=vec4f(0); var totalWeight=0.0;
  for(var s=0;s<12;s++) {
    if(s>=passes) { break; }
    let t=select(f32(s)/f32(max(passes-1,1)),1.0,passes==1);
    let samplePixel=pixel+displacement*t;
    let passWeight=1.0-t*0.6;
    for(var b=0;b<9;b++) {
      if(b>=blurTaps) { break; }
      let weight=passWeight*DISC_W[b];
      color += sampleSource(samplePixel+DISC[b]*blurRadius)*weight;
      totalWeight += weight;
    }
  }
  return color/totalWeight;
}

`;

// src/noise-displacement.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_3__.Internals;
var DEFAULT_STRENGTH = 36;
var DEFAULT_SEED = 0;
var DEFAULT_GRAIN_SIZE = 8;
var DEFAULT_PASSES = 6;
var DEFAULT_BLUR = 0;
var DEFAULT_FEATHER = 0.25;
var DEFAULT_BIAS_DIRECTION = 0;
var DEFAULT_BIAS_AMOUNT = 0;
var MAX_PASSES = 12;
var noiseDisplacementSchema = {
  center: {
    type: "uv-coordinate",
    step: 0.01,
    default: undefined,
    description: "Center"
  },
  radius: {
    type: "number",
    min: 0.001,
    max: 1,
    step: 0.01,
    default: undefined,
    description: "Radius",
    hiddenFromList: false
  },
  strength: {
    type: "number",
    min: 0,
    max: 200,
    step: 0.1,
    default: DEFAULT_STRENGTH,
    description: "Strength",
    hiddenFromList: false
  },
  seed: {
    type: "number",
    step: 1,
    default: DEFAULT_SEED,
    description: "Seed",
    hiddenFromList: false
  },
  grainSize: {
    type: "number",
    min: 0.1,
    max: 100,
    step: 0.1,
    default: DEFAULT_GRAIN_SIZE,
    description: "Grain size",
    hiddenFromList: false
  },
  passes: {
    type: "number",
    min: 1,
    max: MAX_PASSES,
    step: 1,
    integer: true,
    default: DEFAULT_PASSES,
    description: "Passes",
    hiddenFromList: false
  },
  blur: {
    type: "number",
    min: 0,
    max: 100,
    step: 0.1,
    default: DEFAULT_BLUR,
    description: "Blur",
    hiddenFromList: false
  },
  feather: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_FEATHER,
    description: "Feather",
    hiddenFromList: false
  },
  biasDirection: {
    type: "rotation-degrees",
    step: 1,
    default: DEFAULT_BIAS_DIRECTION,
    description: "Bias direction"
  },
  biasAmount: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_BIAS_AMOUNT,
    description: "Bias amount",
    hiddenFromList: false
  }
};
var resolve = (p) => ({
  center: [...p.center],
  radius: p.radius,
  strength: p.strength ?? DEFAULT_STRENGTH,
  seed: p.seed ?? DEFAULT_SEED,
  grainSize: p.grainSize ?? DEFAULT_GRAIN_SIZE,
  passes: p.passes ?? DEFAULT_PASSES,
  blur: p.blur ?? DEFAULT_BLUR,
  feather: p.feather ?? DEFAULT_FEATHER,
  biasDirection: p.biasDirection ?? DEFAULT_BIAS_DIRECTION,
  biasAmount: p.biasAmount ?? DEFAULT_BIAS_AMOUNT
});
var assertRequiredUvCoordinate = (value, name) => {
  if (!Array.isArray(value) || value.length !== 2 || value.some((item) => typeof item !== "number" || !Number.isFinite(item))) {
    throw new TypeError(`"${name}" must be a [number, number] tuple`);
  }
};
var assertOptionalIntegerNumber = (value, name) => {
  if (value === undefined) {
    return;
  }
  if (!Number.isInteger(value)) {
    throw new TypeError(`"${name}" must be an integer, but got ${JSON.stringify(value)}`);
  }
};
var validatePositive = (value, name) => {
  if (value <= 0) {
    throw new TypeError(`"${name}" must be greater than 0, but got ${JSON.stringify(value)}`);
  }
};
var validateMax = (value, max, name) => {
  if (value > max) {
    throw new TypeError(`"${name}" must be <= ${max}, but got ${JSON.stringify(value)}`);
  }
};
var validateNoiseDisplacementParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertEffectParamsObject */ .db)(params, "Noise Displacement");
  assertRequiredUvCoordinate(params.center, "center");
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertRequiredFiniteNumber */ .c1)(params.radius, "radius");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.strength, "strength");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.seed, "seed");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.grainSize, "grainSize");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.passes, "passes");
  assertOptionalIntegerNumber(params.passes, "passes");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.blur, "blur");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.feather, "feather");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.biasDirection, "biasDirection");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params.biasAmount, "biasAmount");
  const r = resolve(params);
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .validateUnitInterval */ .yk)(r.center[0], "center[0]");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .validateUnitInterval */ .yk)(r.center[1], "center[1]");
  validatePositive(r.radius, "radius");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .validateUnitInterval */ .yk)(r.radius, "radius");
  if (r.strength < 0) {
    throw new TypeError(`"strength" must be >= 0, but got ${JSON.stringify(r.strength)}`);
  }
  validatePositive(r.grainSize, "grainSize");
  validatePositive(r.passes, "passes");
  validateMax(r.passes, MAX_PASSES, "passes");
  if (r.blur < 0) {
    throw new TypeError(`"blur" must be >= 0, but got ${JSON.stringify(r.blur)}`);
  }
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .validateUnitInterval */ .yk)(r.feather, "feather");
  if (r.biasAmount < 0) {
    throw new TypeError(`"biasAmount" must be >= 0, but got ${JSON.stringify(r.biasAmount)}`);
  }
};
var NOISE_DISPLACEMENT_VS = `#version 300 es
in vec2 aPos;
in vec2 aUv;
out vec2 vUv;

void main() {
	vUv = aUv;
	gl_Position = vec4(aPos, 0.0, 1.0);
}
`;
var NOISE_DISPLACEMENT_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

${_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .EFFECT_COORDINATES_GLSL */ .lI}
uniform sampler2D uSource;
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uRadius;
uniform float uStrength;
uniform float uSeed;
uniform float uGrainSize;
uniform int uPasses;
uniform float uBlur;
uniform float uFeather;
uniform float uBiasDirection;
uniform float uBiasAmount;

const float PI = 3.141592653589793;
const vec2 DISC[9] = vec2[9](
	vec2(0.0, 0.0),
	vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
	vec2(0.707, 0.707), vec2(-0.707, 0.707),
	vec2(0.707, -0.707), vec2(-0.707, -0.707)
);
const float DISC_W[9] = float[9](1.0, 0.7, 0.7, 0.7, 0.7, 0.5, 0.5, 0.5, 0.5);

float hash12(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.0973);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
		mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
		u.y
	);
}

vec2 noiseVector(vec2 p) {
	return vec2(
		valueNoise(p + vec2(17.13, 71.79)),
		valueNoise(p + vec2(83.41, 29.67))
	) * 2.0 - 1.0;
}

float effectMask(vec2 pixel) {
	vec2 centerPx = uCenter * uContentRect.zw;
	float radiusPx = uRadius * min(uContentRect.z, uContentRect.w);
	float dist = length(pixel - centerPx);

	if (dist >= radiusPx) {
		return 0.0;
	}

	if (uFeather <= 0.0001) {
		return 1.0;
	}

	float inner = radiusPx * (1.0 - uFeather);
	return 1.0 - smoothstep(inner, radiusPx, dist);
}

vec4 sampleSource(vec2 pixel) {
	vec2 uv = clamp(
		vec2(pixel.x / uResolution.x, 1.0 - pixel.y / uResolution.y),
		vec2(0.0),
		vec2(1.0)
	);
	return texture(uSource, uv);
}

void main() {
	vec2 pixel = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
	vec2 elementPixel = pixel - uContentRect.xy;
	float mask = effectMask(elementPixel);

	if (mask <= 0.0 || uStrength <= 0.0) {
		fragColor = texture(uSource, vUv);
		return;
	}

	vec2 noiseCoord = elementPixel / max(uGrainSize, 0.001);
	vec2 biasDir = vec2(
		cos(uBiasDirection * PI / 180.0),
		sin(uBiasDirection * PI / 180.0)
	);
	vec2 displacement = (noiseVector(noiseCoord) + biasDir * uBiasAmount) * uStrength * mask;
	int passes = max(uPasses, 1);
	float blurRadius = uBlur * mask;
	int blurTaps = blurRadius > 0.5 ? 9 : 1;

	vec4 color = vec4(0.0);
	float totalWeight = 0.0;
	for (int s = 0; s < 12; s++) {
		if (s >= passes) {
			break;
		}

		float t = passes == 1 ? 1.0 : float(s) / float(passes - 1);
		vec2 samplePixel = pixel + displacement * t;
		float passWeight = 1.0 - t * 0.6;

		for (int b = 0; b < 9; b++) {
			if (b >= blurTaps) {
				break;
			}

			float weight = passWeight * DISC_W[b];
			color += sampleSource(samplePixel + DISC[b] * blurRadius) * weight;
			totalWeight += weight;
		}
	}

	fragColor = color / totalWeight;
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
    throw new Error(`Noise displacement shader compile failed: ${log ?? "(no log)"}`);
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
    throw new Error(`Noise displacement program link failed: ${log ?? "(no log)"}`);
  }
  return program;
};
var setupNoiseDisplacement = (target) => {
  const gl = target.getContext("webgl2", {
    premultipliedAlpha: true,
    alpha: true,
    preserveDrawingBuffer: true
  });
  if (!gl) {
    throw createWebGL2ContextError("noise displacement effect");
  }
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const vs = compileShader(gl, gl.VERTEX_SHADER, NOISE_DISPLACEMENT_VS);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, NOISE_DISPLACEMENT_FS);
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
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return {
    gl,
    program,
    vao,
    vbo,
    texture,
    uniforms: {
      uSource: gl.getUniformLocation(program, "uSource"),
      uContentRect: gl.getUniformLocation(program, "uContentRect"),
      uResolution: gl.getUniformLocation(program, "uResolution"),
      uCenter: gl.getUniformLocation(program, "uCenter"),
      uRadius: gl.getUniformLocation(program, "uRadius"),
      uStrength: gl.getUniformLocation(program, "uStrength"),
      uSeed: gl.getUniformLocation(program, "uSeed"),
      uGrainSize: gl.getUniformLocation(program, "uGrainSize"),
      uPasses: gl.getUniformLocation(program, "uPasses"),
      uBlur: gl.getUniformLocation(program, "uBlur"),
      uFeather: gl.getUniformLocation(program, "uFeather"),
      uBiasDirection: gl.getUniformLocation(program, "uBiasDirection"),
      uBiasAmount: gl.getUniformLocation(program, "uBiasAmount")
    }
  };
};
var noiseDisplacement = createEffect({
  type: "dev.remotion.effects.noiseDisplacement",
  label: "noiseDisplacement()",
  documentationLink: "https://www.remotion.dev/effects/noise-displacement",
  calculateKey: (params) => {
    const r = resolve(params);
    return `noise-displacement-${r.center.join(":")}-${r.radius}-${r.strength}-${r.seed}-${r.grainSize}-${r.passes}-${r.blur}-${r.feather}-${r.biasDirection}-${r.biasAmount}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_3__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupWebGpuSinglePass */ .DS)(target, "noise-displacement"),
      apply: ({ source, width, height, params, state, gpuDevice }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for the noise-displacement effect");
        const r = resolve(params);
        const uniformData = new Float32Array([
          width,
          height,
          r.center[0],
          r.center[1],
          r.radius,
          r.strength,
          r.seed,
          r.grainSize,
          r.passes,
          r.blur,
          r.feather,
          r.biasDirection,
          r.biasAmount,
          0,
          0,
          0
        ]);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuSinglePass */ .UI)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: NOISE_DISPLACEMENT_WEBGPU_SHADER,
          uniformData
        });
      },
      cleanup: _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuSinglePass */ .Gl
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_3__.Internals.createEffectImplementation({
      setup: (target) => setupNoiseDisplacement(target),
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
        const { gl, program, texture, vao, uniforms } = state;
        gl.viewport(0, 0, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.useProgram(program);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setEffectCoordinateUniforms */ .zl)(gl, uniforms.uContentRect, null, contentRect, width, height);
        if (uniforms.uSource)
          gl.uniform1i(uniforms.uSource, 0);
        if (uniforms.uResolution)
          gl.uniform2f(uniforms.uResolution, width, height);
        if (uniforms.uCenter)
          gl.uniform2f(uniforms.uCenter, r.center[0], r.center[1]);
        if (uniforms.uRadius)
          gl.uniform1f(uniforms.uRadius, r.radius);
        if (uniforms.uStrength)
          gl.uniform1f(uniforms.uStrength, r.strength);
        if (uniforms.uSeed)
          gl.uniform1f(uniforms.uSeed, r.seed);
        if (uniforms.uGrainSize)
          gl.uniform1f(uniforms.uGrainSize, r.grainSize);
        if (uniforms.uPasses)
          gl.uniform1i(uniforms.uPasses, r.passes);
        if (uniforms.uBlur)
          gl.uniform1f(uniforms.uBlur, r.blur);
        if (uniforms.uFeather)
          gl.uniform1f(uniforms.uFeather, r.feather);
        if (uniforms.uBiasDirection)
          gl.uniform1f(uniforms.uBiasDirection, r.biasDirection);
        if (uniforms.uBiasAmount)
          gl.uniform1f(uniforms.uBiasAmount, r.biasAmount);
        gl.bindVertexArray(vao);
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
  schema: noiseDisplacementSchema,
  validateParams: validateNoiseDisplacementParams
});



/***/ }

}]);
//# sourceMappingURL=7127.bundle.js.map