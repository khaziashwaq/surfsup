import * as THREE from 'three'

export type SkinMaps = { face: THREE.Texture; faceRelief: THREE.Texture; body: THREE.Texture; pores: THREE.Texture }

const PORES = 14 // times the pore tile repeats over the body map

/**
 * Skin in two layers. Underneath, light soaks in and spreads, red furthest, so pores hardly show in the shading
 * and shadows end softly. On top, a thin oily or wet surface that every pore breaks up.
 */
export class Skin {
  readonly body: THREE.MeshPhysicalMaterial
  readonly head: THREE.MeshPhysicalMaterial
  private wet = { value: 0 }

  constructor(maps: SkinMaps) {
    for (const t of Object.values(maps)) {
      t.flipY = false
      t.anisotropy = 16
    }
    maps.face.colorSpace = maps.body.colorSpace = THREE.SRGBColorSpace
    maps.pores.wrapS = maps.pores.wrapT = THREE.RepeatWrapping
    maps.pores.repeat.setScalar(PORES)
    const drops = droplets()
    // One drop map, at the same real size on both: the face map covers about 0.4 m, the body map 2.1 m.
    this.head = this.make(maps.face, maps.faceRelief, drops, 1.7, 2048, 1.1, 0.9)
    this.body = this.make(maps.body, maps.pores, drops, 9 / PORES, 1024, 0.85, 2.2)
  }

  set wetness(v: number) {
    this.wet.value = v
    for (const m of [this.body, this.head]) m.clearcoat = 0.12 + v * 0.42
  }

  private make(map: THREE.Texture, relief: THREE.Texture, drops: THREE.Texture, dropScale: number, texels: number, depth: number, rise: number) {
    const m = new THREE.MeshPhysicalMaterial({ map, normalMap: relief, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.2, specularIntensity: 0.75 })
    m.normalScale.setScalar(depth)
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float _bend; varying float vBend;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBend = _bend;')
      s.uniforms.uDrops = { value: drops }
      s.uniforms.uWet = this.wet
      const put = (from: string, to: string) => {
        if (!s.fragmentShader.includes(from)) throw new Error('skin: the engine changed under ' + from)
        s.fragmentShader = s.fragmentShader.replace(from, to)
      }
      const lights = THREE.ShaderChunk.lights_physical_pars_fragment
      const diffuse = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );'
      if (!lights.includes(diffuse)) throw new Error('skin: the engine changed its diffuse light')
      put('#include <lights_physical_pars_fragment>', /* glsl */ `
        uniform sampler2D uDrops; uniform float uWet; varying float vBend;
        vec3 skinPlain; float skinCavity, skinFilm;
        // Each colour sees the skin through its own blur: red ignores pores and creeps past the edge of the light.
        vec3 skinLight(vec3 L, vec3 fine) {
          // Red travels about 4 mm inside him, green and blue far less: that matters on a nose or an ear, not on a flat back.
          vec3 w = min(vec3(0.0042, 0.0017, 0.0009) * vBend, vec3(0.42, 0.17, 0.09));
          vec3 d = vec3(dot(normalize(mix(skinPlain, fine, 0.25)), L), dot(normalize(mix(skinPlain, fine, 0.6)), L), dot(normalize(mix(skinPlain, fine, 0.8)), L));
          vec3 t = clamp((d + w) / (1.0 + w), 0.0, 1.0);
          return t * mix(vec3(1.0), t, w * 1.6);
        }
        ${lights.replace(diffuse, 'reflectedLight.directDiffuse += skinLight(directLight.direction, geometryNormal) * directLight.color * diffuseBRDF * (1.0 - F);')}`)
      // The engine's soft shadow is made of noise, which reads as dots on skin. A plain wide blur here.
      const begin = THREE.ShaderChunk.lights_fragment_begin
      if (!begin.includes('getShadow( directionalShadowMap[ i ]')) throw new Error('skin: the engine changed its shadows')
      put('#include <shadowmap_pars_fragment>', /* glsl */ `#include <shadowmap_pars_fragment>
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          float skinShadow(sampler2DShadow map, vec2 size, float strength, float bias, float radius, vec4 at) {
            vec3 p = at.xyz / at.w; p.z += bias;
            if (p.z > 1.0 || any(lessThan(p.xy, vec2(0.0))) || any(greaterThan(p.xy, vec2(1.0)))) return 1.0;
            float s = 0.0, n = 0.0;
            for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
              float w = exp(-float(i * i + j * j) * 0.28);
              s += w * texture(map, vec3(p.xy + vec2(i, j) * 1.25 / size, p.z)); n += w;
            }
            return mix(1.0, s / n, strength);
          }
        #endif`)
      put('#include <lights_fragment_begin>', begin.replace('getShadow( directionalShadowMap[ i ]', 'skinShadow( directionalShadowMap[ i ]'))
      put('#include <normal_fragment_maps>', /* glsl */ `
        vec3 skinMap = texture2D(normalMap, vNormalMapUv).xyz;
        vec2 skinTilt = (skinMap.xy * 2.0 - 1.0) * normalScale;
        // The photograph of his skin also tells where it rises and folds: veins, tendons, the lines of the muscles.
        float soft = max(${(rise > 1).toString()} ? 3.0 : 2.6, log2(max(length(dFdx(vMapUv)), length(dFdy(vMapUv))) * 2048.0 + 1e-6));
        vec2 apart = vec2(exp2(soft) * 0.6 / 2048.0, 0.0);
        vec3 weigh = vec3(0.3, 0.59, 0.11);
        float lum0 = dot(textureLod(map, vMapUv - apart.xy, soft).rgb, weigh), lum1 = dot(textureLod(map, vMapUv + apart.xy, soft).rgb, weigh);
        float lum2 = dot(textureLod(map, vMapUv - apart.yx, soft).rgb, weigh), lum3 = dot(textureLod(map, vMapUv + apart.yx, soft).rgb, weigh);
        skinTilt -= clamp(vec2(lum1 - lum0, lum3 - lum2) / (lum0 + lum1 + 0.02), -0.1, 0.1) * ${rise.toFixed(2)};
        skinCavity = skinMap.z / 0.62;
        skinPlain = normal;
        normal = normalize(tbn * vec3(skinTilt, 1.0));
        // Pores too small to see still scatter the light: from further off he turns matt, not polished.
        float blur = clamp(log2(max(length(dFdx(vNormalMapUv)), length(dFdy(vNormalMapUv))) * ${texels.toFixed(1)} + 1.0) / 4.0, 0.0, 1.0);
        roughnessFactor = clamp(sqrt(roughnessFactor * roughnessFactor + 0.055 * blur) + (1.0 - skinCavity) * 0.22, 0.25, 0.95);
        vec2 dropUv = vNormalMapUv * ${dropScale.toFixed(4)};
        vec4 drop = texture2D(uDrops, dropUv), sheet = texture2D(uDrops, dropUv * 0.23 + 0.37);
        // Water lies in sheets and patches, never evenly.
        skinFilm = smoothstep(0.25, 0.85, sheet.w * 0.75 + drop.w * 0.25 + (uWet - 0.5) * 0.5);
        vec2 dropTilt = (drop.xy * 2.0 - 1.0) * smoothstep(0.2, 0.7, uWet) * (1.0 - blur);
        float bead = drop.z * smoothstep(0.2, 0.7, uWet) * (1.0 - blur);`)
      put('#include <clearcoat_normal_fragment_maps>', 'clearcoatNormal = normalize(tbn * vec3(skinTilt * mix(0.55, 0.3, skinFilm) * (1.0 - bead) + dropTilt * 1.4, 1.0));')
      put('#include <lights_physical_fragment>', /* glsl */ `#include <lights_physical_fragment>
        float dent = clamp(skinCavity, 0.2, 1.15);
        material.specularColor *= dent;
        material.clearcoat *= mix(0.12, 1.0, max(skinFilm * uWet, bead)) * mix(dent, 1.0, bead);
        material.clearcoatRoughness = clamp(mix(mix(0.42, 0.19, skinFilm), 0.07, bead) + 0.16 * blur, 0.06, 1.0);`)
      // Low sun skimming a wet forehead or shoulder would turn it into a white patch. Real water there breaks up and lets skin through.
      put('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          float behind = mix(0.07, 1.0, smoothstep(-0.7, 0.35, dot(normalize(vViewPosition), directionalLights[0].direction)));
          reflectedLight.directSpecular *= behind; reflectedLight.directSpecular /= 1.0 + reflectedLight.directSpecular / 0.2;
          clearcoatSpecularDirect *= mix(behind, 1.0, bead); clearcoatSpecularDirect /= 1.0 + clearcoatSpecularDirect / mix(0.35, 1.5, bead);
        #endif`)
      put('#include <opaque_fragment>', `#include <opaque_fragment>
        // In full sun the brightest skin rolls off gently, as film does, so a pale face keeps its shape.
        float most = max(max(gl_FragColor.r, gl_FragColor.g), max(gl_FragColor.b, 1e-4));
        gl_FragColor.rgb *= most < 0.36 ? 1.0 : (0.36 + 0.58 * (1.0 - exp(-(most - 0.36) / 0.58))) / most;`)
    }
    m.customProgramCacheKey = () => 'skin' + texels
    return m
  }
}

/** Sea water on skin: tilt in xy, where it stands proud in z, and how wet each patch is in w. Repeats every 24 cm or so. */
function droplets() {
  const N = 512
  const h = new Float32Array(N * N)
  const bump = (x: number, y: number, r: number, k: number) => {
    const R = Math.ceil(r)
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      const d = (i * i + j * j) / (r * r)
      if (d < 1) {
        const at = ((Math.round(y + j) + 2 * N) % N) * N + ((Math.round(x + i) + 2 * N) % N)
        h[at] = Math.max(h[at], Math.sqrt(1 - d) * k * r)
      }
    }
  }
  // Mostly fine beads that gather in groups, and a few fat ones.
  for (let g = 0; g < 26; g++) {
    const cx = Math.random() * N
    const cy = Math.random() * N
    const wide = 12 + Math.random() * 40
    for (let i = 0; i < 14; i++) bump(cx + (Math.random() + Math.random() - 1) * wide, cy + (Math.random() + Math.random() - 1) * wide, 1.3 + 2.2 * Math.random() ** 3, 0.55)
  }
  for (let i = 0; i < 16; i++) bump(Math.random() * N, Math.random() * N, 3 + 2.5 * Math.random(), 0.5)
  const wave = Array.from({ length: 14 }, () => [Math.round((Math.random() - 0.5) * 12), Math.round((Math.random() - 0.5) * 12), Math.random() * 7])
  const data = new Uint8Array(N * N * 4)
  const at = (a: number, b: number) => h[((b + N) % N) * N + ((a + N) % N)]
  const n = new THREE.Vector3()
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    n.set(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 2).normalize()
    let s = 0
    for (const [a, b, c] of wave) s += Math.sin(((a * x + b * y) / N) * Math.PI * 2 + c)
    data.set([n.x * 127 + 128, n.y * 127 + 128, Math.min(1, at(x, y) * 1.5) * 255, Math.max(0, Math.min(1, 0.5 + s * 0.11)) * 255], (y * N + x) * 4)
  }
  const t = new THREE.DataTexture(data, N, N)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}
