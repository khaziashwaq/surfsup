import * as THREE from 'three'
import { waveSize, type Wave } from './sim'
import { shared } from './light'
import { noiseGLSL, sandGLSL } from './shore'

const MAX_WAVES = 5
const FOAM_SIZE = 72 // metres of sea remembered around the player
const FOAM_RES = 640

/** Everything a shader needs to know about where the waves are. Height matches waveHeight() in sim.ts. */
const wavesGLSL = /* glsl */ `
  uniform vec4 uWaves[${MAX_WAVES}]; // z, peakX, out, size
  uniform float uTime;
  float openFace(vec4 w, float x) { float dx = x - w.y; return sqrt(dx * dx + 4.0) - 2.0 - w.z; }
  float sech2(float v) { float c = 1.0 / cosh(clamp(v, -18.0, 18.0)); return c * c; }
`

// --- Small waves: a real wind-sea spectrum, summed on the GPU into tiling slope maps ---
const TILES = [21, 4.7]
const COMPONENTS = 44

class Chop {
  readonly maps: THREE.Texture[]
  private targets: THREE.WebGLRenderTarget[]
  private quads: FullQuad[]

  constructor() {
    let seed = 5
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    this.targets = TILES.map(() => {
      const t = new THREE.WebGLRenderTarget(256, 256, {
        type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false,
      })
      t.texture.anisotropy = 8
      return t
    })
    this.maps = this.targets.map((t) => t.texture)
    this.quads = TILES.map((tile, c) => {
      const waves: THREE.Vector4[] = []
      const [lo, hi] = c === 0 ? [2, 17] : [4, 40]
      while (waves.length < COMPONENTS) {
        const r = lo * Math.pow(hi / lo, rnd())
        // Mostly rolling in with the swell, with a little offshore texture against it.
        const a = Math.PI / 2 + (rnd() + rnd() + rnd() - 1.5) * 1.5 + (rnd() < 0.25 ? Math.PI : 0)
        const kx = Math.round(Math.cos(a) * r)
        const ky = Math.round(Math.sin(a) * r)
        const n = Math.hypot(kx, ky)
        if (!n) continue
        const k = (n * Math.PI * 2) / tile
        const slope = (c === 0 ? 0.021 : 0.026) * Math.pow(n / lo, -0.12)
        waves.push(new THREE.Vector4(kx, ky, slope / k, rnd() * Math.PI * 2))
      }
      return new FullQuad(
        { uC: { value: waves }, uTime: { value: 0 }, uTile: { value: tile } },
        /* glsl */ `
        uniform vec4 uC[${COMPONENTS}]; uniform float uTime; uniform float uTile; varying vec2 vUv;
        void main() {
          float h = 0.0; vec2 s = vec2(0.0);
          for (int i = 0; i < ${COMPONENTS}; i++) {
            vec2 k = uC[i].xy * 6.28318 / uTile; float m = length(k);
            float ph = dot(uC[i].xy, vUv) * 6.28318 - sqrt(9.81 * m + 7.4e-5 * m * m * m) * uTime + uC[i].w;
            h += uC[i].z * sin(ph); s += uC[i].z * k * cos(ph);
          }
          gl_FragColor = vec4(h, s, dot(s, s));
        }`,
      )
    })
  }

  update(renderer: THREE.WebGLRenderer, time: number) {
    this.quads.forEach((q, i) => {
      q.uniforms.uTime.value = time
      q.render(renderer, this.targets[i])
    })
  }
}

class FullQuad {
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  constructor(readonly uniforms: Record<string, THREE.IUniform>, fragmentShader: string) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms, fragmentShader, depthTest: false, depthWrite: false,
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      }),
    )
    m.frustumCulled = false
    this.scene.add(m)
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget) {
    const old = renderer.getRenderTarget()
    renderer.setRenderTarget(target)
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(old)
  }
}

// --- The surface ---
const vertexShader = /* glsl */ `
  ${wavesGLSL}
  ${noiseGLSL}
  ${sandGLSL}
  uniform sampler2D uChop0; uniform vec4 uBoard;
  varying vec3 vWorld; varying vec3 vN; varying vec2 vGrid; varying float vRise; varying float vLip;
  vec3 surface(vec2 g, out float rise, out float lipOut) {
    vec3 p = vec3(g.x, 0.0, g.y);
    rise = 0.0; lipOut = 0.0;
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = uWaves[i];
      if (w.w <= 0.0) continue;
      float d = openFace(w, g.x), shoulder = smoothstep(0.0, 30.0, d), broken = 1.0 - smoothstep(-10.0, -4.0, d);
      float A = w.w * (1.0 - 0.45 * shoulder) * (1.0 - 0.4 * broken), L = mix(1.35, 4.5, shoulder);
      float u = g.y - w.x, f = sech2(u / (u > 0.0 ? L : L * 1.8)), tr = (u - 2.4 * L) / L;
      p.y += A * (f - 0.16 * exp(-tr * tr));

      // The lip: the top of the wave leans, throws forward, and falls like a projectile.
      float ragged = (vnoise(vec2(g.x * 1.1, uTime * 0.7)) - 0.5) * 1.3 + (vnoise(vec2(g.x * 4.0, uTime * 1.5)) - 0.5) * 0.4;
      float dl = d + ragged;
      float lean = 1.0 - smoothstep(0.5, 9.0, d);
      float fly = 1.0 - smoothstep(-5.4, 1.0, dl), keep = smoothstep(-12.0, -7.0, d);
      float lip = smoothstep(0.60, 1.0, f);
      p.z += A * keep * (0.22 * lean * f * f + 1.35 * pow(fly, 0.6) * lip);
      p.y -= A * keep * 0.94 * fly * fly * lip * lip;
      lipOut = max(lipOut, lip * keep * smoothstep(0.02, 0.5, fly));

      // White water: a tumbling front, not a smooth hump.
      float white = 1.0 - smoothstep(-8.5, -3.5, d);
      float roll = white * smoothstep(0.08, 0.6, f) * w.w;
      if (roll > 0.001) {
        vec2 q = vec2(g.x, u - uTime * 1.3);
        float b = vnoise(q * 0.9) * 0.55 + vnoise(q * 2.3 + 5.0) * 0.3 + vnoise(q * 5.3 + 9.0) * 0.15;
        p.y += roll * (b - 0.38) * 0.45; p.z += roll * (b - 0.4) * 0.75;
      }
      rise = max(rise, f * A / 2.0 * (1.0 - broken));
    }
    // Thin sheets of water running up the sand and sliding back.
    // Ripples and tide settle under the board, so water never washes through it.
    float near = smoothstep(82.0, 100.0, g.y), calm = smoothstep(1.0, 4.5, length(g - uBoard.xy));
    p.y += near * mix(1.0, calm, uBoard.w) * (0.13 * sin(uTime * 0.62 + sin(g.x * 0.045) * 2.2 + sin(g.x * 0.16) * 0.5) + 0.035 * sin(uTime * 1.7 + g.x * 0.21));
    p.y += texture2D(uChop0, g / ${TILES[0].toFixed(1)}).x * (1.0 - 0.8 * near) * mix(0.15, 1.0, calm);
    return p;
  }
  void main() {
    vec2 g = (modelMatrix * vec4(position, 1.0)).xz;
    float r, l, e = 0.05;
    vec3 px = surface(g + vec2(e, 0.0), r, l), pz = surface(g + vec2(0.0, e), r, l), p = surface(g, r, l);
    vRise = r; vLip = l; vWorld = p; vGrid = g;
    vN = cross(pz - p, px - p);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`

const fragmentShader = /* glsl */ `
  ${wavesGLSL}
  ${noiseGLSL}
  ${sandGLSL}
  uniform sampler2D uChop0; uniform sampler2D uChop1; uniform sampler2D uFoamTex; uniform sampler2D uFoamMap;
  uniform samplerCube uSky; uniform vec2 uFoamCenter; uniform vec4 uBoard; uniform float uWake; // board: x, z, heading, visible
  uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol;
  varying vec3 vWorld; varying vec3 vN; varying vec2 vGrid; varying float vRise; varying float vLip;
  void main() {
    vec3 toEye = cameraPosition - vWorld; float dist = length(toEye); vec3 V = toEye / dist, L = uSunDir;
    vec3 Ng = normalize(vN);
    bool under = dot(Ng, V) < 0.0;
    if (under) Ng = -Ng;

    vec4 c0 = texture2D(uChop0, vGrid / ${TILES[0].toFixed(1)}), c1 = texture2D(uChop1, mat2(0.8, 0.6, -0.6, 0.8) * vGrid / ${TILES[1].toFixed(1)});
    vec2 s1 = mat2(0.8, -0.6, 0.6, 0.8) * c1.yz;
    // Gusts leave some patches glassy and others ruffled.
    float gust = smoothstep(0.3, 0.75, fbm(vGrid * 0.035 + uTime * 0.02));
    vec2 slope = c0.yz * 0.25 + s1 * mix(0.35, 0.9, gust);
    // Water is drawn up the face, stretching ripples into streaks.
    float face = smoothstep(0.12, 0.6, vRise);
    slope += face * (1.0 - smoothstep(12.0, 45.0, dist)) * vec2((vnoise(vec2(vGrid.x * 7.0, vGrid.y * 0.9 + uTime)) - 0.5) * 0.34 + (vnoise(vec2(vGrid.x * 19.0, vGrid.y * 2.6 + uTime * 2.0)) - 0.5) * 0.2 + (vnoise(vec2(vGrid.x * 2.1, vGrid.y * 0.35)) - 0.5) * 0.25, 0.0);
    vec3 N = normalize(Ng - vec3(slope.x, 0.0, slope.y));
    // Detail lost to distance becomes roughness, so far water shimmers instead of flickering.
    float lost = max(c0.w - dot(c0.yz, c0.yz), 0.0) * 0.06 + max(c1.w - dot(c1.yz, c1.yz), 0.0) * 0.8;
    float rough2 = 0.0011 + lost;

    float NV = max(dot(N, V), 0.02), NL = max(dot(N, L), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - NV, 5.0) / (1.0 + 22.0 * rough2);
    vec3 R = reflect(-V, N);
    float lod = clamp(log2(1.0 + sqrt(rough2) * 90.0), 0.0, 7.0);
    vec3 sky = textureLod(uSky, vec3(R.x, abs(R.y) + 0.01, R.z), lod).rgb;
    sky = min(sky, vec3(3.5));
    // Steep faces mirror the water in front of them rather than the sky.
    vec3 refl = mix(vec3(0.035, 0.12, 0.14), sky, smoothstep(-0.22, 0.12, R.y));

    // Looking down into the water: sand showing through, tinted by depth.
    float bed = sandHeight(vGrid), depth = max(vWorld.y - bed, 0.0);
    float path = depth * (1.0 + 0.8 / max(V.y + 0.25, 0.3));
    vec3 absorb = vec3(0.62, 0.105, 0.085);
    float reef = smoothstep(0.52, 0.66, fbm(vGrid * 0.06 + 4.0)) * smoothstep(0.7, 2.0, depth);
    float ca = 1.0 - abs(vnoise(vGrid * 4.6 + uTime * 0.6 + c0.yz * 3.0) - vnoise(vGrid * 5.3 - uTime * 0.55 + 8.0));
    vec3 sand = mix(vec3(0.52, 0.43, 0.30), vec3(0.07, 0.085, 0.055), reef) * (0.75 + 0.5 * pow(ca, 5.0) * exp(-depth * 1.1));
    vec3 light = uSunCol * max(L.y, 0.0) * 0.9 + uSkyCol * 0.8;
    vec3 T = exp(-absorb * path);
    vec3 body = vec3(0.012, 0.098, 0.112) * light * 0.85;
    vec3 inner = sand * light * T + body * (1.0 - T);

    // Sun coming through the wave from behind: thin near the top, so it glows green.
    float thick = mix(7.0, 0.3, smoothstep(0.15, 1.0, vRise)) * (1.0 - 0.6 * vLip);
    float through = pow(clamp(dot(-V, L) * 0.55 + 0.45, 0.0, 1.0), 2.5) * smoothstep(0.05, 0.5, vRise);
    vec3 glow = uSunCol * exp(-vec3(1.25, 0.20, 0.33) * thick) * vec3(0.19, 0.50, 0.42) * through * 0.5;
    glow *= 0.42 + 0.55 * vnoise(vec2(vGrid.x * 2.3, vGrid.y * 0.7 + uTime * 0.4)) + 0.45 * vnoise(vec2(vGrid.x * 8.5, vGrid.y * 1.6 + uTime * 0.9));
    inner = mix(inner, inner * 0.42, face * (1.0 - vLip)) + glow;

    // --- foam ---
    vec2 fm = (vGrid - uFoamCenter) / ${FOAM_SIZE.toFixed(1)} + 0.5;
    float edge = smoothstep(0.5, 0.44, max(abs(fm.x - 0.5), abs(fm.y - 0.5)));
    float laid = texture2D(uFoamMap, fm).r * edge;
    float dens = laid;
    float whiteFront = 0.0, lumps = vnoise(vGrid * 0.8 + 3.0);
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = uWaves[i];
      if (w.w <= 0.0) continue;
      float d = openFace(w, vGrid.x), u = vGrid.y - w.x;
      float broke = 1.0 - smoothstep(-6.5, -3.0, d);
      whiteFront = max(whiteFront, broke * smoothstep(-5.5, -1.2, u + (lumps - 0.5) * 3.0) * (1.0 - smoothstep(1.4, 3.2, u)));
      dens = max(dens, (1.0 - edge) * broke * smoothstep(-16.0, 0.0, u) * step(u, 2.5) * 0.8);
      // The falling curtain streaks white; its leading edge is always broken up.
      float fly = 1.0 - smoothstep(-5.4, 1.4, d);
      float streak = vnoise(vec2(vGrid.x * 8.0, vGrid.y * 1.1)) * 0.6 + vnoise(vec2(vGrid.x * 23.0, vGrid.y * 2.0)) * 0.4;
      dens = max(dens, fly * (0.62 * vLip * smoothstep(0.32, 0.75, streak) + 0.6 * smoothstep(0.90, 1.0, vLip) * smoothstep(0.55, 1.0, fly)));
      dens = max(dens, (1.0 - smoothstep(0.5, 5.0, d)) * (1.0 - smoothstep(0.06, 0.3, abs(u - 0.02))) * 0.5 * step(-9.0, d));
      // Old foam gets sucked up the face in long ribbons.
      dens = max(dens, face * smoothstep(0.60, 0.78, vnoise(vec2(vGrid.x * 1.1 + 7.0, vGrid.y * 0.16))) * 0.34 * (1.0 - smoothstep(4.0, 22.0, d)));
    }
    dens = max(dens, whiteFront);
    // Water churned white along the rails.
    vec2 bp = vGrid - uBoard.xy; float cs = cos(uBoard.z), sn = sin(uBoard.z);
    vec2 bl = vec2(bp.x * cs - bp.y * sn, bp.x * sn + bp.y * cs);
    float hull = length(bl / vec2(0.34, 1.25));
    dens = max(dens, uWake * (1.0 - smoothstep(0.0, 0.55, abs(hull - 1.05) + (vnoise(vGrid * 7.0) - 0.5) * 0.4)) * smoothstep(0.9, -0.2, bl.y) * 0.9);
    // Lace along the water's edge.
    float shoreZone = smoothstep(80.0, 99.0, vGrid.y);
    dens = max(dens, shoreZone * (1.0 - smoothstep(0.015, 0.075, depth)) * 0.85);
    dens = max(dens, shoreZone * (1.0 - smoothstep(0.05, 0.5, depth)) * (0.16 + 0.34 * smoothstep(0.35, 0.7, vnoise(vGrid * vec2(0.12, 0.5) + uTime * 0.05))));

    vec2 drift = vec2(vnoise(vGrid * 0.3 + uTime * 0.1), vnoise(vGrid * 0.3 + 9.0 - uTime * 0.1)) * 0.5;
    float t1 = texture2D(uFoamTex, vGrid * 0.21 + drift * 0.21).r, t2 = texture2D(uFoamTex, vGrid.yx * 0.53 + 0.37).r;
    float lace = mix(t1, t2, 0.35);
    float soft = mix(0.10, 0.45, smoothstep(12.0, 90.0, dist));
    float foam = smoothstep(1.0 - dens - soft, 1.0 - dens + soft, lace * 0.86 + dens * 0.14) * smoothstep(0.0, 0.06, dens);
    foam = max(foam, smoothstep(0.55, 1.0, dens));
    // Air bubbles under and around the foam turn the water milky.
    float milk = clamp(laid * 0.75 + whiteFront, 0.0, 1.0) * (1.0 - foam * 0.5);
    inner = mix(inner, vec3(0.16, 0.36, 0.36) * light, milk * 0.6);

    // Board and rider: contact shadow, stretched away from the sun.
    float shadow = (1.0 - smoothstep(0.75, 1.35, length(bl / vec2(0.36, 1.25)))) * 0.75;
    vec2 sd = -normalize(L.xz); float al = clamp(dot(bp, sd), 0.0, 3.6), across = length(bp - sd * al);
    shadow = max(shadow, (1.0 - smoothstep(0.12, 0.42 + al * 0.05, across)) * 0.45 * (1.0 - al / 4.2) * smoothstep(0.0, 0.3, dot(Ng, L)));
    shadow *= uBoard.w;
    inner *= 1.0 - shadow * 0.8;

    vec3 col = inner * (1.0 - fres) + refl * fres * (1.0 - shadow * 0.5);

    // Sun glitter (GGX).
    vec3 H = normalize(L + V); float nh = max(dot(N, H), 0.0), a2 = rough2 + 0.0006;
    float D = a2 / (3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
    float fh = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
    col += uSunCol * min(D * fh * 0.25 / max(NV * 0.7 + 0.3, 0.1), 24.0) * step(0.0, dot(Ng, L)) * smoothstep(0.0, 0.08, NL) * (1.0 - foam) * (1.0 - shadow);

    // Foam is thousands of bubbles: matt, bright, and a little translucent.
    float tex = texture2D(uFoamTex, vGrid * 0.9).r, bumps = texture2D(uFoamTex, vGrid * 0.33 + uTime * 0.01).r;
    vec3 Nf = normalize(Ng + (vec3(tex, bumps, t2) - 0.5) * 0.55);
    float wrap = clamp(dot(Nf, L) * 0.6 + 0.4, 0.0, 1.0);
    vec3 fc = vec3(0.86, 0.90, 0.92) * (uSunCol * (wrap * 0.36 + 0.10 * through) + uSkyCol * (0.95 + 0.35 * Nf.y));
    fc *= mix(0.72, 1.08, smoothstep(0.1, 0.9, lace)) * mix(1.0, 0.86 + 0.24 * tex, whiteFront);
    col = mix(col, fc * (1.0 - shadow * 0.7), foam * 0.96);

    vec3 hz = textureLod(uSky, normalize(vec3(-V.x, 0.02, -V.z)), 3.0).rgb;
    col = mix(col, min(hz, vec3(2.0)), 1.0 - exp(-dist * dist / 1.3e6));
    float alpha = smoothstep(0.0, 0.035, depth + (lace - 0.5) * 0.02);
    gl_FragColor = vec4(col, alpha);
  }`

export class Ocean {
  readonly mesh: THREE.Mesh
  private chop = new Chop()
  private uniforms: Record<string, THREE.IUniform>
  private foam: THREE.WebGLRenderTarget[]
  private lay: FullQuad
  private centre = new THREE.Vector2(1e6, 1e6)
  private wake: { x: number; z: number } | undefined

  constructor(scene: THREE.Scene, sky: THREE.Texture, foamTex: THREE.Texture, detail = 1) {
    foamTex.wrapS = foamTex.wrapT = THREE.RepeatWrapping
    foamTex.anisotropy = 8
    const target = () => new THREE.WebGLRenderTarget(FOAM_RES, FOAM_RES, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false })
    this.foam = [target(), target()]
    this.uniforms = {
      ...shared,
      uWaves: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
      uTime: { value: 0 },
      uChop0: { value: this.chop.maps[0] },
      uChop1: { value: this.chop.maps[1] },
      uFoamTex: { value: foamTex },
      uFoamMap: { value: this.foam[0].texture },
      uFoamCenter: { value: this.centre },
      uSky: { value: sky },
      uBoard: { value: new THREE.Vector4() },
      uWake: { value: 0 },
    }
    this.lay = new FullQuad(
      {
        uWaves: this.uniforms.uWaves, uTime: this.uniforms.uTime, uPrev: { value: null }, uShift: { value: new THREE.Vector2() },
        uCentre: { value: this.centre }, uDt: { value: 0 }, uTrail: { value: new THREE.Vector4() }, uTrailAmt: { value: 0 }, uSplash: { value: new THREE.Vector4() },
      },
      /* glsl */ `
      ${wavesGLSL}
      ${noiseGLSL}
      uniform sampler2D uPrev; uniform vec2 uShift; uniform vec2 uCentre; uniform float uDt; uniform vec4 uTrail; uniform float uTrailAmt; uniform vec4 uSplash;
      varying vec2 vUv;
      void main() {
        vec2 g = (vUv - 0.5) * ${FOAM_SIZE.toFixed(1)} + uCentre, uv = vUv + uShift;
        vec2 stir = (vec2(vnoise(g * 0.5 + uTime * 0.2), vnoise(g * 0.5 + 30.0 - uTime * 0.2)) - 0.5) * uDt * 0.6 / ${FOAM_SIZE.toFixed(1)};
        vec2 q = uv + stir;
        float f = max(q.x, q.y) < 1.0 && min(q.x, q.y) > 0.0 ? texture2D(uPrev, q).r : 0.0;
        f = max(0.0, f * exp(-uDt * 0.10) - uDt * 0.018);
        for (int i = 0; i < ${MAX_WAVES}; i++) {
          vec4 w = uWaves[i]; if (w.w <= 0.0) continue;
          float d = openFace(w, g.x), u = g.y - w.x;
          float turb = (1.0 - smoothstep(-7.0, -3.2, d)) * smoothstep(-2.4, -0.8, u) * (1.0 - smoothstep(1.0, 2.6, u));
          f = max(f, turb * (0.62 + 0.36 * vnoise(g * 0.7)));
        }
        vec2 a = uTrail.xy, b = uTrail.zw - a; float h = clamp(dot(g - a, b) / max(dot(b, b), 1e-4), 0.0, 1.0);
        f = max(f, uTrailAmt * (1.0 - smoothstep(0.10, 0.42, length(g - a - b * h) + (vnoise(g * 5.0) - 0.5) * 0.22)));
        f = max(f, uSplash.w * (1.0 - smoothstep(0.3, 1.0, length(g - uSplash.xy) / max(uSplash.z, 0.01) + (vnoise(g * 2.0) - 0.5) * 0.7)));
        gl_FragColor = vec4(f, 0.0, 0.0, 1.0);
      }`,
    )
    // Dense where the wave is, sparse at the horizon; the grid slides along with the action.
    const cols = Math.round(250 * detail)
    const rows = Math.round(340 * detail)
    const geo = new THREE.PlaneGeometry(2, 2, cols, rows).rotateX(-Math.PI / 2)
    const pos = geo.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const far = (s: number, k: number) => k * s + 40 * s ** 3 + 2400 * Math.abs(s) ** 9 * Math.sign(s)
      pos.setXYZ(i, far(x, 17), 0, far(z, 7.5))
    }
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, side: THREE.DoubleSide, transparent: true }),
    )
    this.mesh.frustumCulled = false
    scene.add(this.mesh)
  }

  get waveUniform() {
    return this.uniforms.uWaves
  }

  get timeUniform() {
    return this.uniforms.uTime
  }

  update(
    renderer: THREE.WebGLRenderer, dt: number, time: number, waves: Wave[],
    focus: { x: number; z: number },
    board: { x: number; z: number; heading: number; visible: number; trail: number; splash: number },
  ) {
    const u = this.uniforms
    u.uTime.value = time
    ;(u.uWaves.value as THREE.Vector4[]).forEach((v, i) => {
      const w = waves[i]
      if (w) v.set(w.z, w.peakX, w.out, waveSize(w))
      else v.set(0, 0, 0, 0)
    })
    this.mesh.position.set(focus.x, 0, focus.z)
    ;(u.uBoard.value as THREE.Vector4).set(board.x, board.z, board.heading, board.visible)
    this.chop.update(renderer, time)

    // Foam stays where it was laid, so shift the remembered patch as the player moves.
    const texel = FOAM_SIZE / FOAM_RES
    const nx = Math.round(board.x / texel) * texel
    const nz = Math.round(board.z / texel) * texel
    const l = this.lay.uniforms
    ;(l.uShift.value as THREE.Vector2).set((nx - this.centre.x) / FOAM_SIZE, (nz - this.centre.y) / FOAM_SIZE)
    this.centre.set(nx, nz)
    const tail = { x: board.x - Math.sin(board.heading) * 0.9, z: board.z - Math.cos(board.heading) * 0.9 }
    const from = this.wake && Math.hypot(this.wake.x - tail.x, this.wake.z - tail.z) < 4 ? this.wake : tail
    ;(l.uTrail.value as THREE.Vector4).set(from.x, from.z, tail.x, tail.z)
    this.wake = tail
    l.uTrailAmt.value = u.uWake.value = board.trail
    ;(l.uSplash.value as THREE.Vector4).set(board.x, board.z, 2.4, board.splash)
    l.uDt.value = Math.min(dt, 0.1)
    l.uPrev.value = this.foam[0].texture
    this.lay.render(renderer, this.foam[1])
    this.foam.reverse()
    u.uFoamMap.value = this.foam[0].texture
  }
}

/** Spray and tumbling white water: thousands of soft puffs placed entirely on the GPU. */
export class Whitewater {
  constructor(scene: THREE.Scene, waves: THREE.IUniform, time: THREE.IUniform, count: number) {
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    geo.setIndex([0, 1, 2, 0, 2, 3])
    geo.instanceCount = count
    const seed = new Float32Array(count * 4)
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random()
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4))
    const mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { ...shared, uWaves: waves, uTime: time },
        vertexShader: /* glsl */ `
          ${wavesGLSL}
          attribute vec4 aSeed; varying vec2 vQ; varying float vA; varying float vKind; varying float vSeed; varying float vY;
          float rnd(float n) { return fract(sin(n * 78.233 + aSeed.x * 311.7) * 43758.5453); }
          void main() {
            // Each puff belongs to one of the waves, and is reborn somewhere new every life.
            vec4 w = vec4(0.0); int slot = int(floor(aSeed.w * 3.0)); int seen = 0;
            for (int i = 0; i < ${MAX_WAVES}; i++) if (uWaves[i].w > 0.0 && uWaves[i].z > 0.5) { if (seen <= slot) w = uWaves[i]; seen++; }
            float kind = aSeed.y; // 0-0.4 tumbling front, 0.4-0.8 splash from the lip landing, rest offshore spray
            float rate = kind < 0.4 ? 0.8 : kind < 0.8 ? 1.0 : 0.62;
            float k = uTime * rate + aSeed.x * 17.0, life = fract(k), gen = floor(k), age = life / rate;
            float side = rnd(gen + 1.0) < 0.5 ? -1.0 : 1.0, lag;
            vec3 p; float size, a;
            if (kind < 0.4) lag = 4.0 + pow(rnd(gen + 2.0), 1.5) * 30.0;
            else if (kind < 0.8) lag = 2.2 + rnd(gen + 2.0) * 7.0;
            else lag = -3.5 + rnd(gen + 2.0) * 11.0;
            // Stay put along the shore while the break runs on.
            float o = w.z + 2.0 - lag; float ok = step(2.05, o) * step(0.01, w.w);
            float x = w.y + side * sqrt(max(o * o - 4.0, 0.0)), H = w.w;
            if (kind < 0.4) {
              float up = 1.2 + 2.2 * rnd(gen + 3.0);
              p = vec3(x, H * (0.2 + 0.45 * rnd(gen + 4.0)) + up * age * 0.8 - 2.6 * age * age, w.x + 0.2 + 2.4 * rnd(gen + 5.0) - age * 1.1);
              size = 0.16 + 0.42 * rnd(gen + 6.0) + age * 0.35; a = 0.62 * smoothstep(0.0, 0.18, life) * (1.0 - smoothstep(0.45, 1.0, life));
            } else if (kind < 0.8) {
              float up = 2.0 + 3.6 * rnd(gen + 3.0);
              p = vec3(x + (rnd(gen + 7.0) - 0.5) * age * 1.5, 0.15 + up * age - 4.9 * age * age, w.x + 2.6 + (rnd(gen + 5.0) - 0.3) * age * 2.4);
              size = 0.12 + 0.34 * rnd(gen + 6.0) + age * 0.45; a = 0.7 * smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.3, 0.95, life));
            } else {
              p = vec3(x, H * (0.98 + 0.05 * rnd(gen + 4.0)) + 1.5 * age * rnd(gen + 3.0) - 0.7 * age * age, w.x + 0.3 - age * (2.2 + 2.6 * rnd(gen + 5.0)));
              size = 0.10 + 0.26 * rnd(gen + 6.0) + age * 0.5; a = 0.26 * smoothstep(0.0, 0.1, life) * (1.0 - life);
            }
            vec4 mv = viewMatrix * vec4(p, 1.0);
            float r = rnd(gen + 9.0) * 6.28, c = cos(r), s = sin(r);
            vec2 off = mat2(c, s, -s, c) * position.xy * size; mv.xy += off; vY = p.y + off.y;
            a *= smoothstep(0.6, 2.0, -mv.z);
            vQ = position.xy; vA = a * ok; vKind = kind; vSeed = rnd(gen) * 40.0;
            gl_Position = ok * a > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          ${noiseGLSL}
          uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uSunDir; varying vec2 vQ; varying float vA; varying float vKind; varying float vSeed; varying float vY;
          void main() {
            float r = length(vQ); if (r > 1.0) discard;
            float n = fbm(vQ * 1.7 + vSeed), g = vnoise(vQ * 9.0 + vSeed * 3.0) * 0.55 + vnoise(vQ * 21.0 + vSeed) * 0.45;
            float a = smoothstep(0.25, 0.75, (1.0 - r) * 1.1 + n - 0.38);
            a *= mix(1.0, smoothstep(0.38, 0.62, g), 0.45 + 0.55 * smoothstep(0.1, 0.8, r)); // break the rim into droplets
            vec3 sunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
            vec3 nn = normalize(vec3(vQ + (n - 0.5) * 1.2, sqrt(max(1.0 - r * r, 0.0)) + 0.25));
            float d = clamp(dot(nn, sunV) * 0.55 + 0.45, 0.0, 1.0), glow = pow(max(-sunV.z, 0.0), 3.0);
            vec3 col = vec3(0.9, 0.94, 0.96) * (uSunCol * (0.42 * d + 0.55 * glow) + uSkyCol * 1.15) * mix(0.78, 1.12, g);
            gl_FragColor = vec4(col, a * vA * smoothstep(-0.05, 0.4, vY)); // melt into the water, no hard edge
          }`,
      }),
    )
    mesh.frustumCulled = false
    mesh.renderOrder = 3
    scene.add(mesh)
  }
}
