import * as THREE from 'three'
import { smoothstep } from '../core/math'
import { sandGLSL } from '../ocean/seabed'
import { airGLSL, outdoors } from './air'
import { noiseMapGLSL } from './noise'
import { GRID, inSight, landHeight, noise } from './terrain'

export type GroundMaps = { sand: THREE.Texture; wet: THREE.Texture; light: THREE.Texture; canopy: THREE.Texture; tone: THREE.Texture; cliff: THREE.Texture; ledges: THREE.Texture; creeper: THREE.Texture }

/** The part of the beach that long shadows of palms and driftwood are drawn on; see shade.ts. */
export const SHADE = { x: -180, z: 104, w: 360, h: 56 }

/** Which way the ground faces, finer than the mesh can say. Blue tells hill from beach. */
function reliefMap() {
  const { w, h, cell } = GRID
  const y = new Float32Array(w * h)
  for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) y[k] = landHeight(GRID.x + (i + 0.5) * cell, GRID.z + (j + 0.5) * cell)
  const data = new Uint8Array(w * h * 4)
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const k = j * w + i
    const gx = (y[k + 1] - y[k - 1]) / (2 * cell)
    const gz = (y[k + w] - y[k - w]) / (2 * cell)
    const l = 1 / Math.hypot(gx, 1, gz)
    data[k * 4] = 127.5 - gx * l * 127.5
    data[k * 4 + 1] = 127.5 - gz * l * 127.5
  }
  const t = new THREE.DataTexture(data, w, h)
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

/** One mesh from the shallows to the peaks, fine by the sea and coarse far off, without what can never be seen. */
function ground(detail: number) {
  const nx = Math.round(560 * detail)
  const front = Math.round(70 * detail)
  const nz = front + Math.round(330 * detail)
  const at = new Float32Array((nx + 1) * (nz + 1) * 3)
  const show = new Uint8Array((nx + 1) * (nz + 1))
  for (let j = 0, k = 0; j <= nz; j++) {
    const v = (j - front) / (nz - front)
    const z = j < front ? -158 + (j / front) * 250 : 92 + 200 * v + 1290 * v ** 2.3
    for (let i = 0; i <= nx; i++, k++) {
      const u = (i / nx) * 2 - 1
      const x = 520 * u + 870 * u ** 3
      const y = landHeight(x, z)
      // Tree tops give the far ridges a rough edge.
      const rough = smoothstep(12, 40, y) * smoothstep(300, 600, Math.hypot(x, z)) * 5 * (noise(x * 0.17, z * 0.17) - 0.4)
      at.set([x, y + rough, z], k * 3)
      show[k] = (y > -2.5 || Math.abs(x) < 300) && (z < 215 || inSight(x, z)) ? 1 : 0
    }
  }
  const index: number[] = []
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i
    const b = a + nx + 1
    if (show[a] || show[a + 1] || show[b] || show[b + 1]) index.push(a, b, a + 1, a + 1, b, b + 1)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(at, 3))
  geo.setIndex(index)
  return geo
}

const vertexShader = /* glsl */ `
  #include <common>
  #include <shadowmap_pars_vertex>
  varying vec3 vW;
  void main() {
    vW = position;
    vec3 transformedNormal = normalMatrix * vec3(0.0, 1.0, 0.0);
    vec4 worldPosition = vec4(position, 1.0);
    #include <shadowmap_vertex>
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }`

const fragmentShader = /* glsl */ `
  #include <common>
  #include <packing>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  ${noiseMapGLSL}
  ${airGLSL}
  ${sandGLSL}
  uniform sampler2D uSand; uniform sampler2D uWet; uniform sampler2D uRelief; uniform sampler2D uLight; uniform sampler2D uCanopy; uniform sampler2D uTone;
  uniform sampler2D uCliff; uniform sampler2D uLedges; uniform sampler2D uCreeper; uniform sampler2D uShade;
  varying vec3 vW;
  const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);

  /** Rock is laid on from the side it faces, so it never smears down a steep face. */
  vec3 onFace(sampler2D map, vec3 p, vec3 n, float size) {
    vec2 w = pow(abs(n.xz), vec2(3.0)); w /= w.x + w.y + 1e-4;
    return texture2D(map, vec2(p.z, p.y) / size).rgb * w.x + texture2D(map, vec2(p.x, p.y) / size + 0.37).rgb * w.y;
  }

  void main() {
    vec3 L = uSunDir, V = cameraPosition - vW; float dist = length(V); V /= dist;
    vec2 q = vW.xz, m = (q - vec2(${GRID.x.toFixed(1)}, ${GRID.z.toFixed(1)})) / vec2(${(GRID.w * GRID.cell).toFixed(1)}, ${(GRID.h * GRID.cell).toFixed(1)});
    vec3 baked = texture2D(uLight, m).rgb;
    vec2 r = texture2D(uRelief, m).xy * 2.0 - 1.0;
    vec3 N = normalize(vec3(r.x, sqrt(max(1.0 - dot(r, r), 0.04)), r.y));
    float mid = fbm(q * 0.13), big = vnoise(q * 0.011 + 3.0);
    // How far this is above the plain beach: that is where the hills start.
    float rise = vW.y - sandHeight(q);
    float hill = max(smoothstep(2.0, 3.6, rise + (mid - 0.5) * 2.4), smoothstep(0.25, 0.8, rise + (mid - 0.5) * 0.5) * smoothstep(185.0, 205.0, abs(q.x)));
    vec3 col = vec3(0.0);

    if (hill < 1.0) {
      // --- sand ---
      float near = 1.0 - smoothstep(6.0, 40.0, dist), d0 = dist;
      vec3 s1 = texture2D(uSand, q / 2.3).rgb, s2 = texture2D(uSand, TURN * q / 6.7).rgb, s3 = texture2D(uWet, q / 3.1).rgb;
      float patchy = smoothstep(0.35, 0.65, fbm(q * 0.22 + 5.0)), fine = fbm(q * 0.9);
      // The last wave up the beach left it dark and shining; higher up it dries in patches.
      float reach = vW.y + (fine - 0.5) * 0.14 - 0.13 * sin(uClock * 0.62 + sin(q.x * 0.045) * 2.2 + sin(q.x * 0.16) * 0.5) * 0.6;
      float gloss = (1.0 - smoothstep(0.10, 0.30, reach)) * smoothstep(-0.5, -0.2, vW.y), damp = 1.0 - smoothstep(0.25, 0.85, reach + (patchy - 0.5) * 0.2);
      vec2 tilt = (s1.xy - 0.5) * mix(0.7, 1.7, patchy) + ((s2.xy - 0.5) * TURN) * 1.5;
      // Wind combs dry sand into long low ripples, seen best where the sun rakes across it.
      float ripple = sin(dot(q, vec2(1.9, 7.4)) + 3.0 * fine + 2.0 * mid) * smoothstep(1.9, 2.6, vW.y);
      tilt += vec2(0.25, 0.97) * ripple * 0.16 * (1.0 - smoothstep(10.0, 60.0, dist));
      tilt = mix(tilt, (s3.xy - 0.5) * 0.5, damp) * (1.0 - smoothstep(25.0, 130.0, dist));
      // Tracks along the beach and hollows between: large soft shapes that read from far off.
      vec2 e = vec2(0.6, 0.0); float h0 = fbm(q * 0.34), hollow = (fbm(q * 0.34 + e.xy * 0.34) - h0) * 1.1, across = (fbm(q * 0.34 + e.yx * 0.34) - h0) * 1.1;
      vec3 n = normalize(N - vec3(tilt.x + hollow * (1.0 - damp), 0.0, tilt.y + across * (1.0 - damp)));
      float grain = mix(0.5, s1.b * 0.6 + s2.b * 0.4, 0.4 + 0.6 * near);
      vec3 dry = mix(vec3(0.47, 0.355, 0.225), vec3(0.62, 0.50, 0.345), 0.35 + 0.65 * big) * (0.60 + 0.28 * fine + 0.52 * grain) * (0.86 + 0.28 * h0);
      vec3 sand = dry * mix(vec3(1.0), vec3(0.45, 0.42, 0.40), damp);
      if (vW.y < -0.3) {
        // Under the sea: waves comb the sand into ridges, with weed and coral rubble in patches.
        float down = smoothstep(-0.3, -0.9, vW.y), ridge = sin(q.y * 9.0 + 2.6 * sin(q.x * 0.7 + 3.0 * h0) + 5.0 * mid);
        n = normalize(n - vec3(0.0, 0.0, ridge * 0.34 * down * (1.0 - smoothstep(6.0, 22.0, dist))));
        float rubble = smoothstep(0.50, 0.62, fbm(q * 0.16 + 21.0)) * down, knob = fbm(q * 2.4);
        sand = mix(vec3(0.58, 0.52, 0.40) * (0.72 + 0.4 * fine) * (0.93 + 0.07 * ridge * down), mix(vec3(0.085, 0.095, 0.055), vec3(0.24, 0.17, 0.13), smoothstep(0.4, 0.7, knob)) * (0.5 + knob), rubble * smoothstep(0.32, 0.5, knob + rubble * 0.25));
      }
      // Seaweed, sticks and broken shell in a wandering line where the tide turned, and a fainter one from last week.
      float tide = vW.y + (vnoise(vec2(q.x * 0.09, 2.0)) - 0.5) * 0.5 + (vnoise(vec2(q.x * 0.6, 5.0)) - 0.5) * 0.12, bits = fbm(q * 7.0 + 4.0 * mid);
      float line = (1.0 - smoothstep(0.02, 0.12, abs(tide - 1.02))) * smoothstep(0.52, 0.60, bits) + (1.0 - smoothstep(0.02, 0.22, abs(tide - 1.72))) * smoothstep(0.58, 0.66, bits) * 0.6;
      sand = mix(sand, vec3(0.060, 0.042, 0.024) * (0.6 + bits), clamp(line, 0.0, 1.0) * 0.9);
      // Vines creep out of the dunes over the sand.
      vec3 vine = texture2D(uCreeper, q / 3.4).rgb, vine2 = texture2D(uCreeper, TURN * q / 7.9).rgb;
      float grown = smoothstep(2.75, 4.1, vW.y + (mid - 0.5) * 2.6 + (big - 0.5) * 1.2);
      float leaf = smoothstep(0.0, 0.05, max(vine.g - vine.r, vine2.g - vine2.r) + (grown - 0.75) * 0.16) * smoothstep(0.02, 0.3, grown);
      vec3 plant = mix(vec3(0.060, 0.085, 0.022), vec3(0.13, 0.135, 0.045), vnoise(q * 0.5)) * (0.35 + 2.4 * vine.g);
      sand = mix(mix(sand, sand * vec3(0.66, 0.60, 0.50), grown), plant, leaf);

      float sun = baked.r * getShadowMask() * texture2D(uShade, (q - vec2(${SHADE.x.toFixed(1)}, ${SHADE.z.toFixed(1)})) / vec2(${SHADE.w.toFixed(1)}, ${SHADE.h.toFixed(1)})).r;
      // Rough grains catch a low sun better than a smooth plate would.
      float lit = clamp(dot(n, L) * 0.86 + 0.09, 0.0, 1.0);
      col = sand * (uSunCol * lit * sun * 1.35 + uSkyCol * (0.62 + 0.38 * n.y) * 1.25 + vec3(0.16, 0.13, 0.09));
      // Wet sand is a mirror at a low angle.
      vec3 nw = normalize(vec3(-s3.x * 0.05 + 0.025, 1.0, -s3.y * 0.05 + 0.025)), R = reflect(-V, nw);
      float fres = 0.03 + 0.97 * pow(1.0 - max(dot(nw, V), 0.0), 5.0);
      col = mix(col, min(textureLod(uSky, vec3(R.x, abs(R.y), R.z), 1.5 + 3.0 * (1.0 - gloss)).rgb, vec3(2.0)), fres * gloss * 0.9);
      vec3 H = normalize(L + V); col += uSunCol * pow(max(dot(nw, H), 0.0), 260.0) * gloss * sun * 2.0;
    }

    if (hill > 0.0) {
      // --- forest and rock ---
      float cloud = cloudShade(vW), sun = baked.r * cloud, sky = baked.g, fine = 1.0 - smoothstep(0.4, 5.0, max(length(dFdx(q)), length(dFdy(q))));
      vec3 crown = texture2D(uCanopy, q / 80.0).rgb; float tone = texture2D(uTone, q / 80.0).r;
      // A second, turned layer hides the repeat over the kilometres.
      float swap = smoothstep(0.42, 0.58, vnoise(q * 0.017 + 9.0));
      vec3 crown2 = texture2D(uCanopy, TURN * q / 97.0).rgb; crown2.xy = (crown2.xy - 0.5) * TURN + 0.5;
      crown = mix(crown, crown2, swap); tone = mix(tone, texture2D(uTone, TURN * q / 97.0).r, swap);
      vec3 n = normalize(N + vec3(crown.x - 0.5, 0.0, crown.y - 0.5) * 2.3);
      float gaps = smoothstep(0.1, 0.85, crown.b);
      vec3 green = mix(vec3(0.018, 0.034, 0.012), vec3(0.056, 0.070, 0.020), clamp(tone * 0.7 + big * 0.55 - 0.1, 0.0, 1.0));
      green = mix(green, vec3(0.085, 0.072, 0.030), smoothstep(0.93, 1.0, tone) * 0.5); // here and there one in flower, or dying
      // Dry ridges are lighter and grassy, gullies dark and full.
      green = mix(green, vec3(0.075, 0.092, 0.026), smoothstep(0.10, 0.0, baked.b) * smoothstep(60.0, 200.0, vW.y) * 0.55);

      // Under the nearest trees you see the forest floor: fallen leaves and creepers in the gloom.
      float floorNear = (1.0 - smoothstep(45.0, 120.0, dist)) * smoothstep(0.72, 0.85, N.y);
      vec3 litter = texture2D(uCreeper, q / 3.4).rgb * 0.6 + texture2D(uCreeper, TURN * q / 7.9).rgb * 0.4;
      green = mix(green, litter * vec3(0.42, 0.40, 0.30), floorNear); gaps = mix(gaps, 0.45, floorNear); n = normalize(mix(n, N, floorNear));

      float bare = N.y + (mid - 0.5) * 0.26 + (big - 0.5) * 0.10;
      float steep = 1.0 - smoothstep(0.60, 0.76, bare);
      vec3 rockN = n; float rockAo = 1.0;
      if (steep > 0.0) {
        vec3 a = onFace(uCliff, vW, N, 62.0), b = onFace(uCliff, vW * vec3(1.0, 0.8, 1.0) + 11.0, N, 19.0);
        float lum = dot(mix(a, b, 0.4), vec3(0.3, 0.6, 0.1)), moss = smoothstep(0.01, 0.10, mix(a.g - a.b, b.g - b.b, 0.45)) * smoothstep(0.15, 0.55, bare + 0.12);
        vec3 bed = onFace(uLedges, vW + vec3(0.0, 9.0 * mid, 0.0), N, 34.0);
        vec3 rock = mix(vec3(lum) * vec3(1.02, 0.92, 0.82), bed * vec3(0.62, 0.60, 0.62), 0.45) * 0.72;
        // Rain draws dark stains down the face.
        rock *= 0.62 + 0.55 * vnoise(vec2(dot(q, vec2(N.z, -N.x)) * 0.55, vW.y * 0.022));
        // Soaked black along the waterline.
        rock *= mix(0.32, 1.0, smoothstep(0.8, 4.5, vW.y + 2.0 * (mid - 0.5)));
        vec3 velvet = mix(vec3(0.036, 0.062, 0.016), vec3(0.090, 0.108, 0.028), lum * 2.0) * (0.55 + 1.6 * lum);
        moss *= smoothstep(3.0, 9.0, vW.y);
        green = mix(green, mix(rock, velvet, moss), steep);
        rockN = normalize(N + vec3(a.r - b.g, (b.r - a.g) * 0.5, b.b - a.r + 0.12) * 0.55);
        rockAo = smoothstep(0.02, 0.22, lum);
        n = normalize(mix(n, rockN, steep)); gaps = mix(gaps, rockAo, steep);
      }
      float lit = max(dot(n, L), 0.0) * 0.92 + 0.05;
      vec3 light = uSunCol * lit * sun * mix(1.0, gaps, 0.75) + uSkyCol * sky * (0.55 + 0.45 * n.y) * mix(0.35, 1.0, gaps) + uSunCol * vec3(0.012, 0.018, 0.007) * cloud;
      col = mix(col, green * light * 1.15, hill);
    }
    gl_FragColor = vec4(haze(col, vW), 1.0);
  }`

export function makeGround(scene: THREE.Object3D, maps: GroundMaps, detail: number, shade: THREE.Texture) {
  for (const t of Object.values(maps)) {
    if (t !== maps.light) t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = 8
  }
  maps.light.flipY = false
  maps.cliff.colorSpace = maps.ledges.colorSpace = maps.creeper.colorSpace = THREE.SRGBColorSpace
  const mesh = new THREE.Mesh(
    ground(detail),
    new THREE.ShaderMaterial({
      lights: true,
      vertexShader,
      fragmentShader,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...outdoors,
        uSand: { value: maps.sand }, uWet: { value: maps.wet }, uRelief: { value: reliefMap() }, uLight: { value: maps.light }, uCanopy: { value: maps.canopy },
        uTone: { value: maps.tone }, uCliff: { value: maps.cliff }, uLedges: { value: maps.ledges }, uCreeper: { value: maps.creeper }, uShade: { value: shade },
      },
    }),
  )
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  scene.add(mesh)
  return mesh
}
