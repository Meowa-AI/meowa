"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[9226],{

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

/***/ 7065
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   Ai: () => (/* binding */ setupWebGlProjection),
/* harmony export */   Ms: () => (/* binding */ applyWebGpuProjection),
/* harmony export */   RA: () => (/* binding */ applyWebGlProjection),
/* harmony export */   VO: () => (/* binding */ cleanupWebGlProjection),
/* harmony export */   YM: () => (/* binding */ SAMPLE_LONGITUDE_GLSL),
/* harmony export */   o6: () => (/* binding */ cleanupWebGpuProjection),
/* harmony export */   vc: () => (/* binding */ setupWebGpuProjection),
/* harmony export */   z: () => (/* binding */ SAMPLE_LONGITUDE_WGSL)
/* harmony export */ });
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(6402);
// src/webgl-projection-runtime.ts

var SAMPLE_LONGITUDE_GLSL = `
vec4 sampleLongitude(vec2 uv) {
  vec4 rect = uParams[3];
  vec2 resolution = uParams[0].xy;
  vec2 textureUv = (rect.xy + uv * rect.zw) / resolution;
  textureUv.y = 1.0 - textureUv.y;
  float texel = 1.0 / float(textureSize(uSource, 0).x);
  float left = rect.x / resolution.x;
  float right = (rect.x + rect.z) / resolution.x;
  float fromLeft = (textureUv.x - left) / texel;
  float fromRight = (right - textureUv.x) / texel;
  if ((left > 0.0 || right < 1.0) && min(fromLeft, fromRight) < 0.5) {
    vec4 first = textureLod(uSource, vec2(left + texel * 0.5, textureUv.y), 0.0);
    vec4 last = textureLod(uSource, vec2(right - texel * 0.5, textureUv.y), 0.0);
    return mix(last, first, fromLeft < fromRight ? 0.5 + fromLeft : 0.5 - fromRight);
  }
  return textureLod(uSource, textureUv, 0.0);
}
`;
var setupWebGlProjection = (target, shader) => {
  const gl = target.getContext("webgl2");
  if (!gl)
    throw remotion__WEBPACK_IMPORTED_MODULE_0__.Internals.createWebGL2ContextError("projection effect");
  const program = gl.createProgram();
  const shaders = [];
  try {
    for (const [type, code] of [
      [
        gl.VERTEX_SHADER,
        `#version 300 es
void main() {
 vec2 positions[3] = vec2[3](vec2(-1, -1), vec2(3, -1), vec2(-1, 3));
 gl_Position = vec4(positions[gl_VertexID], 0, 1);
}`
      ],
      [gl.FRAGMENT_SHADER, shader]
    ]) {
      const compiled = gl.createShader(type);
      shaders.push(compiled);
      gl.shaderSource(compiled, code);
      gl.compileShader(compiled);
      if (!gl.getShaderParameter(compiled, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(compiled) ?? "Projection shader compilation failed");
      gl.attachShader(program, compiled);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program) ?? "Projection program linking failed");
  } catch (err) {
    gl.deleteProgram(program);
    throw err;
  } finally {
    for (const compiled of shaders)
      gl.deleteShader(compiled);
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return {
    gl,
    program,
    texture,
    vao: gl.createVertexArray(),
    uniforms: gl.getUniformLocation(program, "uParams"),
    source: gl.getUniformLocation(program, "uSource")
  };
};
var applyWebGlProjection = ({
  state,
  source,
  width,
  height,
  flipSourceY,
  uniformData
}) => {
  const { gl } = state;
  gl.viewport(0, 0, width, height);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.SCISSOR_TEST);
  gl.useProgram(state.program);
  gl.bindVertexArray(state.vao);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, state.texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.uniform1i(state.source, 0);
  gl.uniform4fv(state.uniforms, uniformData);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
};
var cleanupWebGlProjection = ({
  gl,
  program,
  texture,
  vao
}) => {
  gl.deleteTexture(texture);
  gl.deleteProgram(program);
  gl.deleteVertexArray(vao);
};

// src/webgpu-projection-runtime.ts
var SAMPLE_LONGITUDE_WGSL = `
fn sampleLongitude(uv: vec2f) -> vec4f {
  let rect = params.contentRect;
  let textureUv = (rect.xy + uv * rect.zw) / params.resolution;
  let texel = 1.0 / f32(textureDimensions(source).x);
  let left = rect.x / params.resolution.x;
  let right = (rect.x + rect.z) / params.resolution.x;
  let fromLeft = (textureUv.x - left) / texel;
  let fromRight = (right - textureUv.x) / texel;
  if ((left > 0 || right < 1) && min(fromLeft, fromRight) < 0.5) {
    let first = textureSampleLevel(source, sourceSampler, vec2f(left + texel * 0.5, textureUv.y), 0);
    let last = textureSampleLevel(source, sourceSampler, vec2f(right - texel * 0.5, textureUv.y), 0);
    return mix(last, first, select(0.5 - fromRight, 0.5 + fromLeft, fromLeft < fromRight));
  }
  return textureSampleLevel(source, sourceSampler, textureUv, 0);
}
`;
var deviceResources = new WeakMap;
var lostDevices = new WeakSet;
var cleanupWebGpuProjection = (state) => {
  state.resources?.source?.texture.destroy();
  state.resources?.uniforms.destroy();
  state.resources = null;
  state.context.unconfigure();
};
var setupWebGpuProjection = (target, label) => {
  const context = target.getContext("webgpu");
  if (!context) {
    throw new Error(`WebGPU is not available for the ${label} effect`);
  }
  return { context, resources: null };
};
var applyWebGpuProjection = ({
  state,
  source,
  device,
  shader,
  uniformData
}) => {
  if (lostDevices.has(device)) {
    throw new Error("Cannot apply a WebGPU projection with a lost device");
  }
  const width = "displayWidth" in source ? source.displayWidth : ("videoWidth" in source) ? source.videoWidth : ("naturalWidth" in source) ? source.naturalWidth : typeof source.width === "number" ? source.width : source.width.baseVal.value;
  const height = "displayHeight" in source ? source.displayHeight : ("videoHeight" in source) ? source.videoHeight : ("naturalHeight" in source) ? source.naturalHeight : typeof source.height === "number" ? source.height : source.height.baseVal.value;
  const format = navigator.gpu.getPreferredCanvasFormat();
  if (state.resources && (state.resources.device !== device || state.resources.shader !== shader || state.resources.format !== format || state.resources.uniforms.size !== uniformData.byteLength)) {
    cleanupWebGpuProjection(state);
  }
  if (!state.resources) {
    let shared = deviceResources.get(device);
    if (!shared) {
      const pipelines = new Map;
      shared = {
        pipelines,
        sampler: device.createSampler({
          addressModeU: "repeat",
          magFilter: "linear",
          minFilter: "linear"
        })
      };
      deviceResources.set(device, shared);
      device.lost.then(() => {
        lostDevices.add(device);
        pipelines.clear();
        deviceResources.delete(device);
      });
    }
    let pipelinesByFormat = shared.pipelines.get(shader);
    if (!pipelinesByFormat) {
      pipelinesByFormat = new Map;
      shared.pipelines.set(shader, pipelinesByFormat);
    }
    let pipeline = pipelinesByFormat.get(format);
    if (!pipeline) {
      const module = device.createShaderModule({ code: shader });
      pipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: { module, entryPoint: "vertex" },
        fragment: { module, entryPoint: "fragment", targets: [{ format }] },
        primitive: { topology: "triangle-list" }
      });
      pipelinesByFormat.set(format, pipeline);
    }
    state.context.configure({ device, format, alphaMode: "premultiplied" });
    const uniforms = device.createBuffer({
      size: uniformData.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    state.resources = {
      device,
      shader,
      format,
      pipeline,
      uniforms,
      sampler: shared.sampler,
      source: null
    };
  }
  const { resources } = state;
  if (!resources.source || resources.source.width !== width || resources.source.height !== height) {
    const texture = device.createTexture({
      size: [width, height],
      format: "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
    });
    try {
      const bindGroup = device.createBindGroup({
        layout: resources.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: resources.sampler },
          { binding: 2, resource: { buffer: resources.uniforms } }
        ]
      });
      resources.source?.texture.destroy();
      resources.source = { texture, bindGroup, width, height };
    } catch (err) {
      texture.destroy();
      throw err;
    }
  }
  device.queue.copyExternalImageToTexture({ source }, { texture: resources.source.texture, premultipliedAlpha: true }, [width, height]);
  device.queue.writeBuffer(resources.uniforms, 0, uniformData);
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: state.context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: "clear",
        storeOp: "store"
      }
    ]
  });
  pass.setPipeline(resources.pipeline);
  pass.setBindGroup(0, resources.source.bindGroup);
  pass.draw(3);
  pass.end();
  device.queue.submit([encoder.finish()]);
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

/***/ 9226
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   sphere: () => (/* binding */ sphere)
/* harmony export */ });
/* harmony import */ var _index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(7065);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(6402);




// src/sphere/index.ts


// src/sphere/shader.ts
var SPHERE_SHADER = `
struct Params {
  resolution: vec2f,
  center: vec2f,
  radius: f32,
  padding: f32,
  shading: f32,
  faces: f32,
  rotation: vec4f,
  contentRect: vec4f,
}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;

@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let positions = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(positions[index], 0, 1);
}

${_index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .SAMPLE_LONGITUDE_WGSL */ .z}
fn sampleFace(normal: vec3f, inverse: mat3x3f) -> vec4f {
  let local = inverse * normal;
  // Longitude wraps at the seam; latitude spans the complete image height.
  let uv = vec2f(fract(atan2(local.x, local.z) / 6.28318530718 + 0.5), asin(clamp(local.y, -1.0, 1.0)) / 3.14159265359 + 0.5);
  let color = sampleLongitude(uv);
  let shade = mix(1.0, abs(normal.z), params.shading);
  return vec4f(color.rgb * shade, color.a);
}

@fragment fn fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let p = (position.xy - params.center) / params.radius;
  let distanceSquared = dot(p, p);
  // Evaluate the antialiasing footprint on the element's original 2x2 fragment grid.
  let localPixel = position.xy - params.contentRect.xy;
  let quadCenter = params.contentRect.xy + 2.0 * floor(localPixel * 0.5) + 1.0;
  let footprint = 2.0 * dot(abs(quadCenter - params.center), vec2f(1)) / (params.radius * params.radius);
  let coverage = 1.0 - smoothstep(1.0 - footprint, 1.0, distanceSquared);
  if (distanceSquared >= 1.0) { return vec4f(0); }
  let z = sqrt(1.0 - distanceSquared);
  let s = sin(params.rotation.xyz);
  let c = cos(params.rotation.xyz);
  let rx = mat3x3f(vec3f(1, 0, 0), vec3f(0, c.x, s.x), vec3f(0, -s.x, c.x));
  let ry = mat3x3f(vec3f(c.y, 0, -s.y), vec3f(0, 1, 0), vec3f(s.y, 0, c.y));
  let rz = mat3x3f(vec3f(c.z, s.z, 0), vec3f(-s.z, c.z, 0), vec3f(0, 0, 1));
  let inverse = transpose(rz * ry * rx);
  let front = sampleFace(vec3f(p, z), inverse);
  let back = sampleFace(vec3f(p, -z), inverse);
  if (params.faces == 1) { return front * coverage; }
  if (params.faces == 2) { return back * coverage; }
  return (front + back * (1.0 - front.a)) * coverage;
}
`;

// src/sphere/webgl-shader.ts
var SPHERE_WEBGL_SHADER = `#version 300 es
precision highp float;
uniform sampler2D uSource;
uniform vec4 uParams[4];
out vec4 fragColor;
${_index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .SAMPLE_LONGITUDE_GLSL */ .YM}
vec4 sampleFace(vec3 normal, mat3 inverseRotation) {
  vec3 local = inverseRotation * normal;
  // Longitude wraps at the seam; latitude spans the complete image height.
  vec2 uv = vec2(fract(atan(local.x, local.z) / 6.28318530718 + 0.5), asin(clamp(local.y, -1.0, 1.0)) / 3.14159265359 + 0.5);
  vec4 color = sampleLongitude(uv);
  float shade = mix(1.0, abs(normal.z), uParams[1].z);
  return vec4(color.rgb * shade, color.a);
}

vec4 project(vec2 position) {
  vec2 p = (position - uParams[0].zw) / uParams[1].x;
  float distanceSquared = dot(p, p);
  // WebGL fragment quads start at the bottom-left of the original element.
  vec2 localPixel = position - uParams[3].xy;
  localPixel.y = uParams[3].w - localPixel.y;
  vec2 quadCenter = 2.0 * floor(localPixel * 0.5) + 1.0;
  quadCenter.y = uParams[3].w - quadCenter.y;
  quadCenter += uParams[3].xy;
  float footprint = 2.0 * dot(abs(quadCenter - uParams[0].zw), vec2(1)) / (uParams[1].x * uParams[1].x);
  float coverage = 1.0 - smoothstep(1.0 - footprint, 1.0, distanceSquared);
  if (distanceSquared >= 1.0) { return vec4(0); }
  float z = sqrt(1.0 - distanceSquared);
  vec3 s = sin(uParams[2].xyz);
  vec3 c = cos(uParams[2].xyz);
  mat3 rx = mat3(vec3(1, 0, 0), vec3(0, c.x, s.x), vec3(0, -s.x, c.x));
  mat3 ry = mat3(vec3(c.y, 0, -s.y), vec3(0, 1, 0), vec3(s.y, 0, c.y));
  mat3 rz = mat3(vec3(c.z, s.z, 0), vec3(-s.z, c.z, 0), vec3(0, 0, 1));
  mat3 inverseRotation = transpose(rz * ry * rx);
  vec4 front = sampleFace(vec3(p, z), inverseRotation);
  vec4 back = sampleFace(vec3(p, -z), inverseRotation);
  if (uParams[1].w == 1.0) { return front * coverage; }
  if (uParams[1].w == 2.0) { return back * coverage; }
  return (front + back * (1.0 - front.a)) * coverage;
}

void main() { fragColor = project(vec2(gl_FragCoord.x, uParams[0].y - gl_FragCoord.y)); }
`;

// src/sphere/index.ts
var DEFAULT_RADIUS = 250;
var DEFAULT_ROTATION = 0;
var DEFAULT_POSITION = [0.5, 0.5];
var DEFAULT_RENDER = "both";
var DEFAULT_SHADING = 0.35;
var sphereSchema = {
  radius: {
    type: "number",
    min: 1,
    max: 1000,
    step: 1,
    default: DEFAULT_RADIUS,
    description: "Radius",
    hiddenFromList: false
  },
  rotationX: {
    type: "rotation-degrees",
    default: DEFAULT_ROTATION,
    description: "X rotation"
  },
  rotationY: {
    type: "rotation-degrees",
    default: DEFAULT_ROTATION,
    description: "Y rotation"
  },
  rotationZ: {
    type: "rotation-degrees",
    default: DEFAULT_ROTATION,
    description: "Z rotation"
  },
  position: {
    type: "uv-coordinate",
    default: DEFAULT_POSITION,
    description: "Position"
  },
  render: {
    type: "enum",
    variants: { both: {}, front: {}, back: {} },
    default: DEFAULT_RENDER,
    description: "Faces"
  },
  shading: {
    type: "number",
    min: 0,
    max: 1,
    step: 0.01,
    default: DEFAULT_SHADING,
    description: "Shading",
    hiddenFromList: false
  }
};
var resolve = (params) => ({
  radius: params.radius ?? DEFAULT_RADIUS,
  rotationX: params.rotationX ?? DEFAULT_ROTATION,
  rotationY: params.rotationY ?? DEFAULT_ROTATION,
  rotationZ: params.rotationZ ?? DEFAULT_ROTATION,
  position: params.position ?? DEFAULT_POSITION,
  render: params.render ?? DEFAULT_RENDER,
  shading: params.shading ?? DEFAULT_SHADING
});
var getUniformData = (params, width, height, contentRect) => {
  const r = resolve(params);
  const radians = Math.PI / 180;
  return new Float32Array([
    width,
    height,
    contentRect.x + r.position[0] * contentRect.width,
    contentRect.y + r.position[1] * contentRect.height,
    r.radius,
    0,
    r.shading,
    r.render === "front" ? 1 : r.render === "back" ? 2 : 0,
    r.rotationX % 360 * radians,
    r.rotationY % 360 * radians,
    r.rotationZ % 360 * radians,
    0,
    contentRect.x,
    contentRect.y,
    contentRect.width,
    contentRect.height
  ]);
};
var sphere = remotion__WEBPACK_IMPORTED_MODULE_3__.Internals.createEffect({
  type: "remotion/sphere",
  label: "sphere()",
  documentationLink: "https://www.remotion.dev/effects/sphere",
  schema: sphereSchema,
  validateParams: (params) => {
    (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertEffectParamsObject */ .db)(params, "Sphere");
    for (const key of [
      "radius",
      "rotationX",
      "rotationY",
      "rotationZ",
      "shading"
    ]) {
      (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .assertOptionalFiniteNumber */ .FC)(params[key], key);
    }
    const r = resolve(params);
    if (r.radius <= 0) {
      throw new TypeError('"radius" must be greater than 0');
    }
    (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_1__/* .validateUnitInterval */ .yk)(r.shading, "shading");
    if (params.position !== undefined && (!Array.isArray(params.position) || params.position.length !== 2 || !Number.isFinite(params.position[0]) || !Number.isFinite(params.position[1]))) {
      throw new TypeError('"position" must contain two finite numbers');
    }
    if (params.render !== undefined && params.render !== "both" && params.render !== "front" && params.render !== "back") {
      throw new TypeError('"render" must be "both", "front", or "back"');
    }
  },
  calculateKey: (params) => {
    const r = resolve(params);
    return `sphere-${r.radius}-${r.rotationX}-${r.rotationY}-${r.rotationZ}-${r.position.join(",")}-${r.render}-${r.shading}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_3__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupWebGpuProjection */ .vc)(target, "sphere"),
      apply: ({
        source,
        width,
        height,
        contentRect,
        params,
        state,
        gpuDevice
      }) => {
        if (!gpuDevice) {
          throw new Error("A WebGPU device is required for the sphere effect");
        }
        (0,_index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGpuProjection */ .Ms)({
          source,
          width,
          height,
          state,
          device: gpuDevice,
          shader: SPHERE_SHADER,
          uniformData: getUniformData(params, width, height, contentRect)
        });
      },
      cleanup: _index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGpuProjection */ .o6
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_3__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setupWebGlProjection */ .Ai)(target, SPHERE_WEBGL_SHADER),
      apply: ({
        source,
        width,
        height,
        contentRect,
        params,
        state,
        flipSourceY
      }) => (0,_index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .applyWebGlProjection */ .RA)({
        source,
        width,
        height,
        state,
        flipSourceY,
        uniformData: getUniformData(params, width, height, contentRect)
      }),
      cleanup: _index_k8pza892_mjs__WEBPACK_IMPORTED_MODULE_0__/* .cleanupWebGlProjection */ .VO
    })
  }
});



/***/ }

}]);
//# sourceMappingURL=9226.bundle.js.map