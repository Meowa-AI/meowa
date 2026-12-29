"use strict";
(self["webpackChunk_meowa_video_compositions"] = self["webpackChunk_meowa_video_compositions"] || []).push([[5193],{

/***/ 5193
(__unused_webpack___webpack_module__, __webpack_exports__, __webpack_require__) {

__webpack_require__.r(__webpack_exports__);
/* harmony export */ __webpack_require__.d(__webpack_exports__, {
/* harmony export */   tear: () => (/* binding */ tear)
/* harmony export */ });
/* harmony import */ var _index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__ = __webpack_require__(1961);
/* harmony import */ var _index_dxpmbyng_mjs__WEBPACK_IMPORTED_MODULE_1__ = __webpack_require__(4435);
/* harmony import */ var _index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__ = __webpack_require__(6021);
/* harmony import */ var _index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__ = __webpack_require__(1515);
/* harmony import */ var remotion__WEBPACK_IMPORTED_MODULE_4__ = __webpack_require__(6402);





// src/tear.ts


// src/tear-webgpu-shader.ts
var TEAR_WEBGPU_SHADER = `
struct Params {resolution: vec2f, angle: f32, progress: f32, rotation: f32, jaggedness: f32, contentRect: vec4f,}
struct VertexOutput {@builtin(position) position: vec4f, @location(0) uv: vec2f,}
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<uniform> params: Params;
@vertex fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> VertexOutput {
 let aPos=vec2f(f32(index%2u),(f32(index/2u)-1.0)/192.0);
 let padded=any(params.contentRect.zw!=params.resolution);
 let side=select(-1.0,1.0,select(instance!=0u,instance>=2u,padded));
 let paddingStrip=padded && instance%2u==0u;
 let direction=radians(params.angle);let dc=cos(direction);let ds=sin(direction);
 let toCanvas=mat2x2f(vec2f(dc,-ds),vec2f(ds,dc));
 let projectedSize=mat2x2f(vec2f(abs(dc),abs(ds)),vec2f(abs(ds),abs(dc)));
 let extent=projectedSize*params.contentRect.zw;
 let center=params.contentRect.xy+params.contentRect.zw*0.5;
 let textureExtent=projectedSize*params.resolution;
 let textureMid=extent*0.5+transpose(toCanvas)*(params.resolution*0.5-center);
 let low=textureMid-textureExtent*0.5;
 let high=textureMid+textureExtent*0.5;
 let row=select(select(aPos.y,high.y/extent.y,aPos.y>1.0),low.y/extent.y,aPos.y<0.0);
 let elementEdge=select(0.0,extent.x,side>=0.0);
 let textureEdge=select(low.x,high.x,side>=0.0);
 let outerEdge=select(elementEdge,textureEdge,paddingStrip);
 let zigzag=1.0-4.0*abs(fract(row*6.0+0.25)-0.5);
 let seam=extent.x*0.5+zigzag*min(params.jaggedness,extent.x*0.45);
 let source=vec2f(mix(outerEdge,select(seam,elementEdge,paddingStrip),aPos.x),row*extent.y);
 let sourceCanvas=toCanvas*(source-extent*0.5)+center;
 let tearProgress=min(params.progress,1.0);
 let tipY=tearProgress*extent.y;
 let pivot=vec2f(extent.x*0.5,tipY);
 let fullAngle=radians(params.rotation)*tearProgress;
 let bendHeight=max(extent.y*0.15,fullAngle*extent.x*1.5);
 let bend=smoothstep(0.0,bendHeight,tipY-source.y);
 let angle=side*fullAngle*bend;let c=cos(angle);let s=sin(angle);
 let delta=source-pivot;
 var position=pivot+vec2f(c*delta.x-s*delta.y,s*delta.x+c*delta.y);
 position.x+=side*max(params.progress-1.0,0.0)*extent.x*0.5;
 position=toCanvas*(position-extent*0.5)+center;
 var output: VertexOutput;
 // Mesh runtime restores orientation after resolving WebGL-compatible samples.
 output.position=vec4f(position.x/params.resolution.x*2.0-1.0,position.y/params.resolution.y*2.0-1.0,0,1);
 output.uv=sourceCanvas/params.resolution;
 return output;
}
@fragment fn fragment(input: VertexOutput) -> @location(0) vec4f {
 if (any(input.uv<vec2f(0)) || any(input.uv>vec2f(1))) {discard;}
 return textureSample(sourceTexture,sourceSampler,input.uv);
}
`;

// src/tear.ts
var { createEffect, createWebGL2ContextError } = remotion__WEBPACK_IMPORTED_MODULE_4__.Internals;
var DEFAULT_PROGRESS = 0.5;
var DEFAULT_ANGLE = 0;
var DEFAULT_ROTATION = 20;
var DEFAULT_JAGGEDNESS = 20;
var MESH_ROWS = 192;
var tearSchema = {
  progress: {
    type: "number",
    min: 0,
    step: 0.01,
    default: DEFAULT_PROGRESS,
    description: "Progress",
    hiddenFromList: false
  },
  angle: {
    type: "number",
    step: 1,
    default: DEFAULT_ANGLE,
    description: "Angle",
    hiddenFromList: false
  },
  rotation: {
    type: "number",
    min: 0,
    max: 90,
    step: 1,
    default: DEFAULT_ROTATION,
    description: "Rotation",
    hiddenFromList: false
  },
  jaggedness: {
    type: "number",
    min: 0,
    max: 100,
    step: 1,
    default: DEFAULT_JAGGEDNESS,
    description: "Jaggedness",
    hiddenFromList: false
  }
};
var resolve = (p) => ({
  progress: p.progress ?? DEFAULT_PROGRESS,
  angle: p.angle ?? DEFAULT_ANGLE,
  rotation: p.rotation ?? DEFAULT_ROTATION,
  jaggedness: p.jaggedness ?? DEFAULT_JAGGEDNESS
});
var validateTearParams = (params) => {
  (0,_index_4fvp93ps_mjs__WEBPACK_IMPORTED_MODULE_3__/* .assertEffectParamsObject */ .db)(params, "Tear");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.progress, "progress");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.angle, "angle");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.rotation, "rotation");
  (0,_index_wxhvgv2s_mjs__WEBPACK_IMPORTED_MODULE_2__/* .assertOptionalFiniteNumber */ .FC)(params.jaggedness, "jaggedness");
  const r = resolve(params);
  if (r.progress < 0) {
    throw new Error('"progress" must be >= 0');
  }
  if (r.rotation < 0 || r.rotation > 90) {
    throw new Error('"rotation" must be between 0 and 90');
  }
  if (r.jaggedness < 0) {
    throw new Error('"jaggedness" must be >= 0');
  }
};
var VERTEX_SHADER = `#version 300 es
in vec2 aPos;
out vec2 vUv;
uniform vec4 uContentRect;
uniform vec2 uResolution;
uniform float uAngle;
uniform float uProgress;
uniform float uRotation;
uniform float uJaggedness;
uniform float uSide;

float seam(float y, float width) {
	// Six zigzags, with matching edges on both pieces. Limit the amplitude
	// to keep the tear inside the source, even on very narrow canvases.
	float zigzag = 1.0 - 4.0 * abs(fract(y * 6.0 + 0.25) - 0.5);
	return width * 0.5 + zigzag * min(uJaggedness, width * 0.45);
}

void main() {
	// Work in a rectangle aligned with the rip, large enough to cover the
	// original canvas at every angle. Rotate UVs back to the source so the
	// image itself keeps its orientation.
	float direction = radians(uAngle);
	float dc = cos(direction);
	float ds = sin(direction);
	mat2 toCanvas = mat2(dc, -ds, ds, dc);
	mat2 projectedSize = mat2(abs(dc), abs(ds), abs(ds), abs(dc));
	vec2 extent = projectedSize * uContentRect.zw;
	vec2 center = uContentRect.xy + uContentRect.zw * 0.5;
	vec2 textureExtent = projectedSize * uResolution;
	vec2 textureMid = extent * 0.5 + transpose(toCanvas) * (uResolution * 0.5 - center);
	vec2 low = textureMid - textureExtent * 0.5;
	vec2 high = textureMid + textureExtent * 0.5;
	// Keep the original mesh rows on the sheet, with one extra row on each side
	// to carry any upstream pixels in the padding through the same deformation.
	float row = aPos.y < 0.0 ? low.y / extent.y : aPos.y > 1.0 ? high.y / extent.y : aPos.y;
	float elementEdge = uSide < 0.0 ? 0.0 : extent.x;
	float textureEdge = uSide < 0.0 ? low.x : high.x;
	bool paddingStrip = abs(uSide) > 1.0;
	float outerEdge = paddingStrip ? textureEdge : elementEdge;
	float innerEdge = paddingStrip ? elementEdge : seam(row, extent.x);
	vec2 source = vec2(mix(outerEdge, innerEdge, aPos.x), row * extent.y);
	vec2 sourceCanvas = toCanvas * (source - extent * 0.5) + center;
	vUv = vec2(sourceCanvas.x / uResolution.x, 1.0 - sourceCanvas.y / uResolution.y);

	float tearProgress = min(uProgress, 1.0);
	float tipY = tearProgress * extent.y;
	// Keep the motion independent of the jagged edge. Following the seam
	// with the pivot would rock the entire image at every zigzag.
	vec2 pivot = vec2(extent.x * 0.5, tipY);
	// The short bend near the tip joins the rotating portion continuously
	// to the untouched area below it. Work in pixels to preserve angles
	// at different aspect ratios.
	float fullAngle = radians(uRotation) * tearProgress;
	// Widen the bend for larger rotations / wider sheets so neighboring
	// rows cannot fold over each other at the outside edges.
	float bendHeight = max(extent.y * 0.15, fullAngle * extent.x * 1.5);
	float bend = smoothstep(0.0, bendHeight, tipY - source.y);
	float angle = sign(uSide) * fullAngle * bend;
	float c = cos(angle);
	float s = sin(angle);
	vec2 delta = source - pivot;
	vec2 position = pivot + vec2(c * delta.x - s * delta.y, s * delta.x + c * delta.y);
	// After the tear reaches the bottom, keep the rotation stable and
	// move each piece outward by half a canvas width per unit of progress.
	position.x += sign(uSide) * max(uProgress - 1.0, 0.0) * extent.x * 0.5;
	position = toCanvas * (position - extent * 0.5) + center;
	gl_Position = vec4(position.x / uResolution.x * 2.0 - 1.0, 1.0 - position.y / uResolution.y * 2.0, 0.0, 1.0);
}
`;
var FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSource;

void main() {
	// The rotated mesh extends beyond the original image. Those parts
	// must remain transparent instead of smearing clamped border pixels.
	if (any(lessThan(vUv, vec2(0.0))) || any(greaterThan(vUv, vec2(1.0)))) {
		discard;
	}
	fragColor = texture(uSource, vUv);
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
    throw new Error(`Tear shader compile failed: ${log ?? "(no log)"}`);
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
    throw new Error(`Tear program link failed: ${log ?? "(no log)"}`);
  }
  return program;
};
var createTearState = (gl) => {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = linkProgram(gl, vs, fs);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  const vao = gl.createVertexArray();
  if (!vao) {
    throw new Error("Failed to create WebGL vertex array");
  }
  gl.bindVertexArray(vao);
  const data = new Float32Array((MESH_ROWS + 3) * 4);
  for (let row = -1;row <= MESH_ROWS + 1; row++) {
    data.set([0, row / MESH_ROWS, 1, row / MESH_ROWS], (row + 1) * 4);
  }
  const vbo = gl.createBuffer();
  if (!vbo) {
    throw new Error("Failed to create WebGL buffer");
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 8, 0);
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
  return {
    gl,
    program,
    vao,
    vbo,
    texture,
    uSource: gl.getUniformLocation(program, "uSource"),
    uContentRect: gl.getUniformLocation(program, "uContentRect"),
    uResolution: gl.getUniformLocation(program, "uResolution"),
    uAngle: gl.getUniformLocation(program, "uAngle"),
    uProgress: gl.getUniformLocation(program, "uProgress"),
    uRotation: gl.getUniformLocation(program, "uRotation"),
    uJaggedness: gl.getUniformLocation(program, "uJaggedness"),
    uSide: gl.getUniformLocation(program, "uSide")
  };
};
var tear = createEffect({
  type: "dev.remotion.effects.tear",
  label: "tear()",
  documentationLink: "https://www.remotion.dev/effects/tear",
  calculateKey: (params) => {
    const r = resolve(params);
    return `tear-${r.progress}-${r.rotation}-${r.jaggedness}-${r.angle}`;
  },
  implementations: {
    webgpu: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => (0,_index_dxpmbyng_mjs__WEBPACK_IMPORTED_MODULE_1__/* .setupWebGpuMesh */ .pr)(target, "tear"),
      apply: ({
        source,
        width,
        height,
        contentRect,
        params,
        state,
        gpuDevice
      }) => {
        if (!gpuDevice)
          throw new Error("A WebGPU device is required for tear");
        const r = resolve(params);
        (0,_index_dxpmbyng_mjs__WEBPACK_IMPORTED_MODULE_1__/* .applyWebGpuMesh */ .wQ)({
          state,
          source,
          width,
          height,
          device: gpuDevice,
          shader: TEAR_WEBGPU_SHADER,
          uniformData: new Float32Array([
            width,
            height,
            r.angle % 360,
            r.progress,
            r.rotation,
            r.jaggedness,
            0,
            0,
            contentRect.x,
            contentRect.y,
            contentRect.width,
            contentRect.height
          ]),
          vertices: null,
          topology: "triangle-strip",
          blend: false,
          vertexCount: (MESH_ROWS + 3) * 2,
          instanceCount: contentRect.width === width && contentRect.height === height ? 2 : 4
        });
      },
      cleanup: _index_dxpmbyng_mjs__WEBPACK_IMPORTED_MODULE_1__/* .cleanupWebGpuMesh */ .KX
    }),
    webgl2: remotion__WEBPACK_IMPORTED_MODULE_4__.Internals.createEffectImplementation({
      setup: (target) => {
        const gl = target.getContext("webgl2", {
          premultipliedAlpha: true,
          alpha: true,
          preserveDrawingBuffer: true
        });
        if (!gl) {
          throw createWebGL2ContextError("tear effect");
        }
        return createTearState(gl);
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
        state.gl.viewport(0, 0, width, height);
        state.gl.bindFramebuffer(state.gl.FRAMEBUFFER, null);
        state.gl.clearColor(0, 0, 0, 0);
        state.gl.clear(state.gl.COLOR_BUFFER_BIT);
        state.gl.useProgram(state.program);
        state.gl.bindVertexArray(state.vao);
        state.gl.activeTexture(state.gl.TEXTURE0);
        state.gl.bindTexture(state.gl.TEXTURE_2D, state.texture);
        state.gl.pixelStorei(state.gl.UNPACK_FLIP_Y_WEBGL, flipSourceY);
        state.gl.pixelStorei(state.gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        state.gl.texImage2D(state.gl.TEXTURE_2D, 0, state.gl.RGBA, state.gl.RGBA, state.gl.UNSIGNED_BYTE, source);
        (0,_index_h8garhk2_mjs__WEBPACK_IMPORTED_MODULE_0__/* .setEffectCoordinateUniforms */ .zl)(state.gl, state.uContentRect, null, contentRect, width, height);
        if (state.uSource)
          state.gl.uniform1i(state.uSource, 0);
        if (state.uAngle)
          state.gl.uniform1f(state.uAngle, r.angle % 360);
        if (state.uProgress)
          state.gl.uniform1f(state.uProgress, r.progress);
        if (state.uRotation)
          state.gl.uniform1f(state.uRotation, r.rotation);
        if (state.uJaggedness)
          state.gl.uniform1f(state.uJaggedness, r.jaggedness);
        if (state.uResolution)
          state.gl.uniform2f(state.uResolution, width, height);
        const sides = contentRect.width === width && contentRect.height === height ? [-1, 1] : [-2, -1, 2, 1];
        for (const side of sides) {
          if (state.uSide)
            state.gl.uniform1f(state.uSide, side);
          state.gl.drawArrays(state.gl.TRIANGLE_STRIP, 0, (MESH_ROWS + 3) * 2);
        }
        state.gl.bindVertexArray(null);
        state.gl.bindTexture(state.gl.TEXTURE_2D, null);
        state.gl.useProgram(null);
      },
      cleanup: ({ gl, program, vao, vbo, texture }) => {
        gl.deleteTexture(texture);
        gl.deleteBuffer(vbo);
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
      }
    })
  },
  schema: tearSchema,
  validateParams: validateTearParams
});



/***/ }

}]);
//# sourceMappingURL=5193.bundle.js.map