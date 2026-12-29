"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[8307],{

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

/***/ 6279
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   I: () => (/* binding */ VALUE_NOISE_WEBGPU_SHADER),
/* harmony export */   t: () => (/* binding */ VALUE_NOISE_SHADER)
/* harmony export */ });
// src/value-noise-shader.ts
var VALUE_NOISE_SHADER = `
float lattice(ivec3 point, uint seed) {
  // Wrap lattice indices as well as coordinates so interpolation stays continuous
  // across the period boundary, including negative coordinates.
  uvec3 p = uvec3(point) & uvec3(65535u);
  uint h = p.x * 0x27d4eb2du ^ p.y * 0x165667b1u ^ p.z * 0x9e3779b9u ^ seed * 0x85ebca6bu;
  h ^= h >> 15;
  h *= 0x2c1b3c6du;
  h ^= h >> 12;
  h *= 0x297a2d39u;
  h ^= h >> 15;
  return float(h & 65535u) / 65535.0;
}

float catmull(vec4 p, float t) {
  return 0.5 * (2.0 * p.y + (p.z - p.x) * t
    + (2.0 * p.x - 5.0 * p.y + 4.0 * p.z - p.w) * t * t
    + (3.0 * p.y - p.x - 3.0 * p.z + p.w) * t * t * t);
}

vec3 bspline(float t) {
  return vec3(0.5 * (1.0-t) * (1.0-t), 0.5 + t * (1.0-t), 0.5 * t * t);
}

float sliceNoise(ivec3 p, vec2 t, uint seed) {
  if (uNoiseType == 0) return lattice(p, seed);
  if (uNoiseType == 1) {
    return mix(mix(lattice(p, seed), lattice(p + ivec3(1,0,0), seed), t.x),
      mix(lattice(p + ivec3(0,1,0), seed), lattice(p + ivec3(1,1,0), seed), t.x), t.y);
  }
  if (uNoiseType == 2) {
    vec3 wx = bspline(t.x);
    vec3 wy = bspline(t.y);
    float result = 0.0;
    for (int y = 0; y < 3; y++) {
      for (int x = 0; x < 3; x++) {
        result += wx[x] * wy[y] * lattice(p + ivec3(x-1, y-1, 0), seed);
      }
    }
    return result;
  }
  vec4 rows;
  for (int y = 0; y < 4; y++) {
    vec4 row;
    for (int x = 0; x < 4; x++) {
      row[x] = lattice(p + ivec3(x-1, y-1, 0), seed);
    }
    rows[y] = catmull(row, t.x);
  }
  return catmull(rows, t.y);
}

float valueNoise(vec3 point, uint seed) {
  // A large period keeps conversion to integer coordinates defined at extreme scales.
  vec3 p = mod(point + vec3(uNoiseType == 2 ? 0.5 : 0.0, uNoiseType == 2 ? 0.5 : 0.0, 0.0), 65536.0);
  ivec3 cell = ivec3(floor(p));
  vec3 t = fract(p);
  float fz = t.z * t.z * t.z * (t.z * (t.z * 6.0 - 15.0) + 10.0);
  float n = mix(sliceNoise(cell, t.xy, seed), sliceNoise(cell + ivec3(0,0,1), t.xy, seed), fz);
  return uNoiseType == 2 ? 0.5 + (n - 0.5) * (181.0 / 231.0) / 0.55 : n;
}
`;

// src/value-noise-webgpu-shader.ts
var VALUE_NOISE_WEBGPU_SHADER = `
fn lattice(point: vec3i, seed: u32) -> f32 {
  let p = bitcast<vec3u>(point) & vec3u(65535u);
  var h = (p.x*0x27d4eb2du) ^ (p.y*0x165667b1u) ^ (p.z*0x9e3779b9u) ^ (seed*0x85ebca6bu);
  h ^= h >> 15u; h *= 0x2c1b3c6du; h ^= h >> 12u; h *= 0x297a2d39u; h ^= h >> 15u;
  return f32(h & 65535u)/65535.0;
}
fn catmull(p: vec4f, t: f32) -> f32 {
  return 0.5*(2.0*p.y+(p.z-p.x)*t+(2.0*p.x-5.0*p.y+4.0*p.z-p.w)*t*t+(3.0*p.y-p.x-3.0*p.z+p.w)*t*t*t);
}
fn bspline(t: f32) -> vec3f { return vec3f(0.5*(1.0-t)*(1.0-t),0.5+t*(1.0-t),0.5*t*t); }
fn sliceNoise(p: vec3i,t: vec2f,seed: u32) -> f32 {
  if(noiseType()==0) { return lattice(p,seed); }
  if(noiseType()==1) { return mix(mix(lattice(p,seed),lattice(p+vec3i(1,0,0),seed),t.x),mix(lattice(p+vec3i(0,1,0),seed),lattice(p+vec3i(1,1,0),seed),t.x),t.y); }
  if(noiseType()==2) {
    let wx=bspline(t.x); let wy=bspline(t.y); var result=0.0;
    for(var y=0;y<3;y++) { for(var x=0;x<3;x++) { result += wx[x]*wy[y]*lattice(p+vec3i(x-1,y-1,0),seed); } }
    return result;
  }
  var rows: vec4f;
  for(var y=0;y<4;y++) {
    var row: vec4f;
    for(var x=0;x<4;x++) { row[x]=lattice(p+vec3i(x-1,y-1,0),seed); }
    rows[y]=catmull(row,t.x);
  }
  return catmull(rows,t.y);
}
fn valueNoise(point: vec3f,seed: u32) -> f32 {
  let offset=select(0.0,0.5,noiseType()==2);
  let shifted=point+vec3f(offset,offset,0.0);
  let p=shifted-floor(shifted/65536.0)*65536.0;
  let cell=vec3i(floor(p)); let t=fract(p);
  let fz=t.z*t.z*t.z*(t.z*(t.z*6.0-15.0)+10.0);
  let n=mix(sliceNoise(cell,t.xy,seed),sliceNoise(cell+vec3i(0,0,1),t.xy,seed),fz);
  return select(n,0.5+(n-0.5)*(181.0/231.0)/0.55,noiseType()==2);
}
`;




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




/***/ }

}]);
//# sourceMappingURL=8307.bundle.js.map