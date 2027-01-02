import * as THREE from 'three'
import { smoothstep } from '../core/math'
import { FullQuad } from '../fx/FullQuad'
import { shared } from '../world/light'
import { LOOK, rgb } from '../world/looks'
import { noiseMapGLSL } from '../world/noise'
import { FIN, type Shark } from '../surf/Sharks'
import { MAX_SHARKS } from '../world/shark'
import type { OceanField } from './OceanField'
import { noiseGLSL, sandGLSL } from './seabed'
import { submerged } from './Underwater'
import { PATCHES, WindSea } from './WindSea'
import { MAX_WAVES, surfaceGLSL, syncWaves, waveUniforms, wavesGLSL } from './wavesGLSL'

const FOAM_SIZE = 72 // metres of sea remembered around the player
const FOAM_RES = 640

/** Beyond this the grid is too coarse to carry the small waves, and the shading takes them over. */
const rippleGLSL = 'float ripples(vec2 g, vec2 reach) { return 1.0 - smoothstep(reach.x, reach.y, length(g - uSwellEye)); }'

/** Where to look in each patch of wind waves. The second and third are turned, so their repeats never fall in line. */
const patchGLSL = /* glsl */ `
  const mat2 TURN1 = mat2(0.8, 0.6, -0.6, 0.8), TURN2 = mat2(0.28, 0.96, -0.96, 0.28);
  vec2 patch0(vec2 g) { return g / ${PATCHES[0].tile.toFixed(2)}; }
  vec2 patch1(vec2 g) { return TURN1 * g / ${PATCHES[1].tile.toFixed(2)}; }
  vec2 patch2(vec2 g) { return TURN2 * g / ${PATCHES[2].tile.toFixed(2)}; }`

// --- The surface ---
const vertexShader = /* glsl */ `
  ${wavesGLSL}
  ${noiseGLSL}
  ${sandGLSL}
  ${surfaceGLSL}
  ${rippleGLSL}
  ${patchGLSL}
  uniform sampler2D uShift0; uniform sampler2D uShift1; uniform vec4 uBoard;
  varying vec3 vWorld; varying vec3 vN; varying vec2 vGrid; varying vec2 vFace; varying float vRise; varying float vLip;
  void main() {
    vec2 g = (modelMatrix * vec4(position, 1.0)).xz;
    float r, l, e = 0.05;
    vec3 px = waveSurface(g + vec2(e, 0.0), r, l), pz = waveSurface(g + vec2(0.0, e), r, l), p = waveSurface(g, r, l);
    vN = cross(pz - p, px - p);
    // Measured down the face as well as along it, so ripples are not pulled out smooth where it is steep.
    vFace = vec2(g.x, g.y - p.y);
    // Ripples and tide settle under the board, so water never washes through it.
    float near = smoothstep(82.0, 100.0, g.y), calm = smoothstep(1.0, 4.5, length(g - uBoard.xy));
    // Thin sheets of water running up the sand and sliding back.
    p.y += near * mix(1.0, calm, uBoard.w) * (0.13 * sin(uTime * 0.62 + sin(g.x * 0.045) * 2.2 + sin(g.x * 0.16) * 0.5) + 0.035 * sin(uTime * 1.7 + g.x * 0.21));
    // The wind's waves, as far out as the grid can hold them. Their slope is added per pixel: worked out here, it would show the grid.
    float sway = (1.0 - 0.8 * near) * mix(1.0, mix(0.15, 1.0, calm), uBoard.w), big = sway * ripples(g, vec2(18.0, 46.0)), fine = sway * ripples(g, vec2(5.0, 13.0));
    if (big > 0.0) p += texture2D(uShift0, patch0(g)).xyz * big;
    if (fine > 0.0) { vec3 s = texture2D(uShift1, patch1(vFace)).xyz; p += vec3(0.8 * s.x + 0.6 * s.z, s.y, 0.8 * s.z - 0.6 * s.x) * fine; }
    vRise = r; vLip = l; vWorld = p; vGrid = g;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`

const fragmentShader = /* glsl */ `
  ${wavesGLSL}
  ${noiseMapGLSL}
  ${sandGLSL}
  ${patchGLSL}
  uniform sampler2D uSlope0; uniform sampler2D uSlope1; uniform sampler2D uSlope2; uniform sampler2D uFoamTex; uniform sampler2D uFoamMap;
  uniform samplerCube uMirror; uniform samplerCube uSky; uniform vec2 uFoamCenter; uniform vec4 uBoard; uniform vec4 uSharks[MAX_SHARKS]; uniform vec3 uSwims[MAX_SHARKS]; uniform float uWake; // board: x, z, heading, visible
  uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform float uUnder;
  varying vec3 vWorld; varying vec3 vN; varying vec2 vGrid; varying vec2 vFace; varying float vRise; varying float vLip;

  /** What the bottom is made of: pale sand, with dark reef taking over further out. */
  vec3 bedColour(vec2 p, float depth) {
    float n1 = vnoise(p * 0.055 + 4.0) * 0.6 + vnoise(p * 0.17 + 11.0) * 0.4, n2 = vnoise(p * 0.55), n3 = vnoise(p * 1.9 + 3.0), n4 = vnoise(p * 6.1);
    float reef = smoothstep(0.42, 0.60, n1 + (n2 - 0.5) * 0.16 + 0.24 * smoothstep(74.0, 20.0, p.y)) * smoothstep(0.5, 1.7, depth);
    vec3 rock = mix(vec3(0.022, 0.030, 0.022), vec3(0.15, 0.125, 0.065), smoothstep(0.28, 0.85, n2 * 0.45 + n3 * 0.35 + n4 * 0.20));
    vec3 sand = vec3(0.50, 0.42, 0.30) * (0.80 + 0.22 * n3 + 0.16 * (vnoise(vec2(p.x * 0.7 + n2 * 2.0, p.y * 4.6)) - 0.5));
    return mix(sand, rock, reef);
  }

  vec4 flute(sampler2D map, vec2 k, float run, vec2 hx, vec2 hy) { return textureGrad(map, vFace * k + vec2(0.0, uTime * run), hx * k, hy * k); }

  void main() {
    vec3 toEye = cameraPosition - vWorld; float dist = length(toEye); vec3 V = toEye / dist, L = uSunDir;
    vec3 Ng = normalize(vN);
    bool under = dot(Ng, V) < 0.0;
    if (under) Ng = -Ng;

    // --- shape: wind waves of every size, tilting the surface ---
    vec2 gx = dFdx(vGrid), gy = dFdy(vGrid), hx = dFdx(vFace), hy = dFdy(vFace); // for looking things up inside branches
    float face = smoothstep(0.12, 0.6, vRise);
    // Gusts leave some patches glassy and others ruffled.
    float gust = smoothstep(0.28, 0.72, vnoise(vGrid * 0.035 + uTime * 0.03) * 0.6 + vnoise(vGrid * 0.11 - uTime * 0.05) * 0.4);
    vec4 c0 = texture2D(uSlope0, patch0(vGrid)), c1 = texture2D(uSlope1, patch1(vFace)), c2 = texture2D(uSlope2, patch2(vFace));
    float a1 = mix(0.70, 1.15, gust), a2 = mix(0.42, 1.10, gust) * (1.0 + 0.35 * face);
    vec2 slope = c0.xy + c1.xy * TURN1 * a1 + c2.xy * TURN2 * a2;
    float lost = max(c0.z - dot(c0.xy, c0.xy), 0.0) + max(c1.z - dot(c1.xy, c1.xy), 0.0) * a1 * a1 + max(c2.z - dot(c2.xy, c2.xy), 0.0) * a2 * a2;
    if (face > 0.0) {
      // Water is drawn up the face as the wave stands, pulling ripples out into long flutes.
      vec4 f1 = flute(uSlope1, vec2(1.15, 0.16) / ${PATCHES[1].tile.toFixed(2)}, 0.019, hx, hy), f2 = flute(uSlope2, vec2(0.78, 0.15) / ${PATCHES[2].tile.toFixed(2)}, 0.070, hx, hy);
      slope += face * vec2(f1.x * 1.25 + f2.x * 0.85, (f1.y + f2.y) * 0.18);
      lost += face * (max(f1.z - dot(f1.xy, f1.xy), 0.0) + max(f2.z - dot(f2.xy, f2.xy), 0.0)) * 0.4;
    }
    vec3 Tx = normalize(vec3(Ng.y, -Ng.x, 0.0)), Tz = cross(Tx, Ng);
    vec3 N = normalize(Ng - Tx * slope.x - Tz * slope.y);
    // Detail lost to distance becomes roughness, so far water shimmers instead of flickering. So does any tilt that changes within one dot of the picture.
    vec2 sx = dFdx(slope), sy = dFdy(slope);
    lost += min(0.30 * (dot(sx, sx) + dot(sy, sy)), 0.03);
    float rough2 = 0.0005 + lost, rough = sqrt(rough2);
    // Of all the small tilts too far off to see, the ones turned this way fill more of the view.
    N = normalize(N + vec3(V.x, 0.0, V.z) * rough * 0.9 * (1.0 - smoothstep(0.0, 0.5, V.y)));

    // --- reflection ---
    float NV = max(dot(N, V), 0.02), NL = max(dot(N, L), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - NV, 5.0 * exp(-2.69 * rough)) / (1.0 + 22.7 * rough * rough2 / (rough + 0.02));
    vec3 R = reflect(-V, N);
    float lod = clamp(log2(1.0 + rough * 240.0), 0.0, 7.0);
    vec3 sky = min(textureLod(uMirror, vec3(R.x, abs(R.y) + 0.01, R.z), lod).rgb, vec3(3.5));

    // --- into the water ---
    vec3 light = uSunCol * max(L.y, 0.0) * 0.9 + uSkyCol * 0.8;
    vec3 absorb = ${rgb(LOOK.loss)}, deep = ${rgb(LOOK.deep)};
    vec3 I = refract(-V, N, 0.75);
    float bed = sandHeight(vWorld.xz), depth = max(vWorld.y - bed, 0.0), down = max(-I.y, 0.30), path = min(depth / down, 40.0);
    vec2 hit = vWorld.xz + I.xz * min(path, 9.0);
    // The same ripples that bend the view also focus the sun on the bottom.
    float ca = 1.0 - abs(vnoise(hit * 1.9 + uTime * 0.5 + c0.xy * 3.0) - vnoise(hit * 2.3 - uTime * 0.45 + 8.0));
    vec3 T = exp(-absorb * (path + depth * 0.8));
    vec3 inner = bedColour(hit, depth) * light * (0.72 + 0.75 * pow(ca, 7.0) * exp(-depth * 0.35)) * T;
    // Water itself is dark. What light it sends back comes from just below the surface, so looking along is brighter than looking down.
    inner += deep * light * (1.0 - exp(-absorb * path * 1.4)) * mix(1.9, 0.75, smoothstep(0.25, 0.95, -I.y));

    // Sun coming through the wave from behind: gold-green where the crest is thin, lost in blue where it is thick.
    float through = 0.0;
    if (vRise > 0.03) {
      float f = clamp(vRise / 1.35, 0.02, 0.985), thick = 5.2 * log(1.0 / sqrt(f) + sqrt(1.0 / f - 1.0)) * (1.0 - 0.72 * vLip) + 0.25;
      float ahead = clamp(dot(-V, normalize(L + 0.35 * (N - Ng))) * 0.5 + 0.5, 0.0, 1.0);
      through = (0.30 * ahead * ahead + 0.70 * pow(ahead, 7.0)) * smoothstep(0.03, 0.35, vRise);
      // Ridges on the surface gather and spread the light into soft upright bands.
      float lens = clamp(1.0 + dot(slope, vec2(1.9, 2.6)), 0.25, 2.1);
      float cloudy = 0.62 + 0.38 * vnoise(vec2(vFace.x * 0.9, vFace.y * 0.32 + uTime * 0.25)) + 0.30 * (vnoise(vec2(vFace.x * 3.7, vFace.y * 0.7 + uTime * 0.5)) - 0.5);
      inner += uSunCol * ${rgb(LOOK.glow)} * exp(-(vec3(0.50, 0.085, 0.13) + 0.20) * thick) * through * lens * cloudy;
    }
    // Steep faces mirror the water in front of them rather than the sky.
    vec3 refl = mix(inner * 0.7 + sky * 0.16, sky, smoothstep(-0.16, 0.10, R.y));

    // --- foam ---
    vec2 fm = (vGrid - uFoamCenter) / ${FOAM_SIZE.toFixed(1)} + 0.5;
    float edge = smoothstep(0.5, 0.44, max(abs(fm.x - 0.5), abs(fm.y - 0.5)));
    float laid = texture2D(uFoamMap, fm).r * edge;
    float dens = laid;
    float whiteFront = 0.0, lumps = vnoise(vGrid * 0.8 + 3.0);
    float streak = 0.0, ribbon = 0.0;
    if (vLip > 0.0) streak = vnoise(vec2(vGrid.x * 3.1, vGrid.y * 0.8 + uTime)) * 0.35 + vnoise(vec2(vGrid.x * 11.0, vGrid.y * 1.6 + uTime * 2.0)) * 0.35 + vnoise(vec2(vGrid.x * 34.0, vGrid.y * 3.0 + uTime * 3.0)) * 0.3;
    if (face > 0.0) ribbon = face * smoothstep(0.60, 0.78, vnoise(vec2(vGrid.x * 1.1 + 7.0, vGrid.y * 0.16))) * 0.34;
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = uWaves[i];
      float u = vGrid.y - w.x;
      if (w.w <= 0.0 || abs(u) > 24.0) continue;
      float d = openFace(w, vGrid.x);
      float broke = 1.0 - smoothstep(-9.5, -5.5, d + (vnoise(vGrid * 0.31 + 11.0) - 0.5) * 6.0 + (lumps - 0.5) * 2.4);
      whiteFront = max(whiteFront, broke * smoothstep(-5.5, -1.2, u + (lumps - 0.5) * 3.0) * (1.0 - smoothstep(0.7, 1.5, (u + (lumps - 0.5) * 1.6) / w.w)));
      dens = max(dens, (1.0 - edge) * broke * smoothstep(-16.0, 0.0, u) * step(u, 2.5) * 0.8);
      // The falling curtain streaks white; its leading edge is always broken up.
      float fly = 1.0 - smoothstep(-3.6, 2.2, d);
      dens = max(dens, fly * (0.40 * vLip * smoothstep(0.45, 0.75, streak) + 0.5 * smoothstep(0.72, 1.0, vLip) * smoothstep(0.2, 0.9, fly)));
      // Once it has landed it is torn to froth, from its edge upwards.
      float torn = 1.0 - smoothstep(-7.5, -2.0, d);
      if (vLip > 0.0) dens = max(dens, torn * smoothstep(1.05 - torn, 1.5 - torn, vLip + (streak - 0.5) * 0.7));
      dens = max(dens, (1.0 - smoothstep(0.5, 5.0, d)) * (1.0 - smoothstep(0.06, 0.3, abs(u - 0.02))) * 0.5 * step(-9.0, d));
      // Old foam gets sucked up the face in long ribbons.
      dens = max(dens, ribbon * (1.0 - smoothstep(4.0, 22.0, d)));
    }
    dens = max(dens, whiteFront);
    // Water churned white along the rails.
    vec2 bp = vGrid - uBoard.xy; float cs = cos(uBoard.z), sn = sin(uBoard.z);
    vec2 bl = vec2(bp.x * cs - bp.y * sn, bp.x * sn + bp.y * cs);
    float hull = length(bl / vec2(0.34, 1.25));
    dens = max(dens, uWake * (1.0 - smoothstep(0.0, 0.55, abs(hull - 1.05) + (vnoise(vGrid * 7.0) - 0.5) * 0.4)) * smoothstep(0.9, -0.2, bl.y) * 0.9);
    // Sharks: the dark shape just under the surface, bending as it swims, and a thread of foam where the fin cuts through.
    float shark = 0.0;
    for (int i = 0; i < MAX_SHARKS; i++) {
      vec4 k = uSharks[i]; vec3 m = uSwims[i]; // rest x, rest z, heading, how plain to see; tail beat, bend, fin out of the water
      vec2 kp = vGrid - k.xy;
      if (k.w <= 0.0 || dot(kp, kp) > 9.0) continue;
      kp += N.xz * 0.35; // seen through a moving surface
      float kc = cos(k.z), ks = sin(k.z);
      vec2 q = vec2(kp.x * kc - kp.y * ks, kp.x * ks + kp.y * kc);
      float t = clamp((1.85 - q.y) / 3.7, 0.0, 1.0); // nose to tail
      q.x -= (0.03 + 0.24 * t * t) * sin(m.x - t * 4.2) + m.y * 0.5 * (t - 0.35) * abs(t - 0.35);
      float girth = 0.31 * pow(sin(3.14159 * pow(t * 0.93 + 0.035, 0.62)), 0.8) * smoothstep(0.0, 0.05, t) + 0.01, side = abs(q.x);
      float body = 1.0 - smoothstep(girth * 0.55, girth * 1.3 + 0.08, side);
      float wing = smoothstep(0.0, 0.08, side) * (1.0 - smoothstep(0.52, 0.66, side)) * (1.0 - smoothstep(0.10, 0.24, abs(q.y - 0.72 + side * 0.85) - 0.10 * (1.0 - side)));
      shark = max(shark, max(body, wing * 0.9) * step(abs(q.y), 1.9) * k.w);
      float back = 0.05 - q.y; // behind the front of the fin
      float vee = abs(side - 0.02 - 0.13 * max(back, 0.0) + (vnoise(vGrid * 9.0) - 0.5) * 0.08);
      dens = max(dens, m.z * (1.0 - smoothstep(0.0, 0.06 + 0.05 * back, vee)) * smoothstep(-0.12, 0.02, back) * (1.0 - smoothstep(0.1, 1.7, back)) * 0.62);
    }
    // Lace along the water's edge.
    float shoreZone = smoothstep(80.0, 99.0, vGrid.y);
    dens = max(dens, shoreZone * (1.0 - smoothstep(0.015, 0.075, depth)) * 0.85);
    dens = max(dens, shoreZone * (1.0 - smoothstep(0.05, 0.5, depth)) * (0.16 + 0.34 * smoothstep(0.35, 0.7, vnoise(vGrid * vec2(0.12, 0.5) + uTime * 0.05))));

    float foam = 0.0, froth = 0.0, lace = 0.5;
    vec2 fg = vGrid, drift = vec2(0.0);
    if (dens > 0.004) {
      drift = vec2(vnoise(vGrid * 0.3 + uTime * 0.1), vnoise(vGrid * 0.3 + 9.0 - uTime * 0.1)) * 0.5;
      // On the steep front of white water, measured down the front as well, or the texture smears into strings.
      fg = vGrid + vec2(0.25, -1.0) * vWorld.y * whiteFront;
      // Bubbles gathered by the turning water, at three sizes. Every value is as common as any other, so dens is the share that is covered.
      float t1 = textureGrad(uFoamTex, fg * 0.145 + drift * 0.12, gx * 0.145, gy * 0.145).r, t2 = textureGrad(uFoamTex, TURN1 * fg * 0.37 + 0.37, TURN1 * gx * 0.37, TURN1 * gy * 0.37).g, t3 = textureGrad(uFoamTex, TURN2 * fg * 1.15 + drift * 0.3, TURN2 * gx * 1.15, TURN2 * gy * 1.15).b;
      lace = 1.0 / (1.0 + exp((0.5 - (t1 * 0.46 + t2 * 0.34 + t3 * 0.20)) * 9.5));
      float soft = mix(0.10, 0.45, smoothstep(5.0, 60.0, dist)), line = 1.0 - dens;
      // How deep the froth is here: a film at its edges, thick in the middle.
      froth = clamp((lace - line) / 0.45, 0.0, 1.0);
      foam = smoothstep(line - soft, line + soft, lace) * smoothstep(0.0, 0.08, dens) * mix(0.14, 1.0, sqrt(froth));
      foam = max(foam, smoothstep(0.78, 1.08, dens));
    }
    // Round every patch lies a skin of fine bubbles, too thin to be white.
    if (dens > 0.004) foam = max(foam, 0.36 * smoothstep(0.02, 0.45, dens) * smoothstep(1.0 - dens * 2.3, 1.15, lace) * (1.0 - smoothstep(30.0, 90.0, dist)));
    // Air bubbles under and around the foam turn the water milky.
    float milk = clamp(laid * 0.75 + whiteFront, 0.0, 1.0) * (1.0 - foam * 0.5);
    inner = mix(inner, vec3(0.13, 0.27, 0.26) * light, milk * 0.55);

    // Board and rider: contact shadow, stretched away from the sun.
    float shadow = (1.0 - smoothstep(0.75, 1.35, length(bl / vec2(0.36, 1.25)))) * 0.75;
    vec2 sd = -normalize(L.xz); float al = clamp(dot(bp, sd), 0.0, 3.6), across = length(bp - sd * al);
    shadow = max(shadow, (1.0 - smoothstep(0.12, 0.42 + al * 0.05, across)) * 0.45 * (1.0 - al / 4.2) * smoothstep(0.0, 0.3, dot(Ng, L)));
    shadow *= uBoard.w;
    inner *= 1.0 - shadow * 0.8;
    inner = mix(inner, vec3(0.018, 0.045, 0.055) * light, shark * (1.0 - milk * 0.7));

    if (uUnder > 0.5) {
      // From below. Straight up is a bright round window on the whole sky; beyond its edge the surface is a mirror of the deep.
      if (!under) N = -N;
      N = normalize(mix(N, -Ng * (under ? -1.0 : 1.0), smoothstep(6.0, 30.0, dist) * 0.5));
      vec3 out1 = refract(-V, N, 1.333);
      float ci = max(dot(V, N), 0.0), st2 = 1.777 * (1.0 - ci * ci), ct = sqrt(max(1.0 - st2, 0.0));
      float rs = (1.333 * ci - ct) / (1.333 * ci + ct), rp = (1.333 * ct - ci) / (1.333 * ct + ci), mirror = st2 >= 1.0 ? 1.0 : clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
      vec3 seen = min(textureLod(uSky, vec3(out1.x, max(out1.y, 0.02), out1.z), 1.5).rgb, vec3(9.0)) * vec3(0.86, 0.98, 1.0);
      seen += uSunCol * 7.0 * pow(max(dot(out1, L), 0.0), 420.0) + uSunCol * 0.35 * pow(max(dot(out1, L), 0.0), 14.0);
      vec3 back = reflect(-V, N), dim = mix(vec3(0.020, 0.150, 0.175), vec3(0.055, 0.260, 0.265), smoothstep(-0.7, 0.1, back.y) * 0.6 + 0.4 * smoothstep(0.0, 1.0, dot(back, vec3(L.x, 0.0, L.z))));
      vec3 c = mix(seen, dim, mirror);
      // Foam overhead lets some light through, and is brightest at its thin edges.
      vec3 fromBelow = (uSunCol * 0.17 + uSkyCol * 0.5) * vec3(0.60, 0.92, 0.95) * mix(1.15, 0.55, froth);
      c = mix(c, fromBelow, foam * 0.92);
      c *= 1.0 - shadow * 0.75;
      gl_FragColor = vec4(c, 1.0);
      return;
    }

    vec3 col = inner * (1.0 - fres) + refl * fres * (1.0 - shadow * 0.5);

    // Sun glitter (GGX).
    vec3 H = normalize(L + V); float nh = max(dot(N, H), 0.0), tight = rough2 + 0.0002;
    float D = tight / (3.14159 * pow(nh * nh * (tight - 1.0) + 1.0, 2.0));
    float fh = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
    col += uSunCol * min(D * fh * 0.25 / max(NV * 0.7 + 0.3, 0.1), 60.0) * step(0.0, dot(Ng, L)) * smoothstep(0.0, 0.08, NL) * (1.0 - foam) * (1.0 - shadow);

    // Foam is thousands of bubbles: matt, bright, a little translucent, and raised enough to shade itself.
    if (foam > 0.004) {
      vec2 sunward = normalize(L.xz) * 0.05;
      float s1 = textureGrad(uFoamTex, (fg + sunward) * 0.145 + drift * 0.12, gx * 0.145, gy * 0.145).r, s2 = textureGrad(uFoamTex, TURN1 * (fg + sunward * 0.5) * 0.37 + 0.37, gx * 0.37, gy * 0.37).g;
      float relief = lace - 1.0 / (1.0 + exp((0.5 - (s1 * 0.46 + s2 * 0.34 + 0.10)) * 9.5));
      float tex = textureGrad(uFoamTex, fg * 0.9, gx * 0.9, gy * 0.9).b, bumps = textureGrad(uFoamTex, fg * 0.33 + uTime * 0.01, gx * 0.33, gy * 0.33).g;
      vec3 Nf = normalize(Ng + (vec3(tex, bumps, lace) - 0.5) * 0.5);
      float wrap = clamp(dot(Nf, L) * 0.6 + 0.4 + relief * (1.0 - smoothstep(12.0, 45.0, dist)) * 0.9, 0.0, 1.3);
      // Heaped-up water is all billows: each one bright towards the sun, blue-grey in the folds.
      float fold = 1.0;
      if (whiteFront > 0.05) {
        vec2 b = fg + vec2(0.0, uTime * 1.6), to = vec2(0.10, -0.24);
        float h0 = vnoise(b * 1.25) + 0.55 * vnoise(b * 3.1 + 5.0) + 0.3 * vnoise(b * 7.3), h1 = vnoise((b + to) * 1.25) + 0.55 * vnoise((b + to) * 3.1 + 5.0) + 0.3 * vnoise((b + to) * 7.3);
        wrap = mix(wrap, clamp(0.55 + (h0 - h1) * 1.5, 0.0, 1.35), whiteFront * 0.75);
        fold = mix(1.0, 0.62 + 0.42 * smoothstep(0.45, 1.25, h0), whiteFront);
      }
      // Light bounces about inside until it is nearly white, so its shade is pale and only faintly blue.
      vec3 fc = vec3(0.93, 0.95, 0.95) * (uSunCol * (wrap * 0.36 + 0.10 * through) + vec3(0.47, 0.52, 0.56) * (0.86 + 0.35 * Nf.y) * fold);
      // Deep froth glows; where it is a few bubbles thick it greys over the dark water under it.
      float fine = textureGrad(uFoamTex, TURN1 * fg * 1.9, TURN1 * gx * 1.9, TURN1 * gy * 1.9).b;
      fc *= mix(mix(0.60, 1.0, fine), 1.0, smoothstep(0.35, 1.0, froth + whiteFront)) * mix(1.0, 0.90 + 0.2 * fine, 1.0 - smoothstep(10.0, 40.0, dist));
      // Thin froth lets the water's own colour through.
      fc = mix(fc * vec3(0.70, 0.92, 0.95), fc, smoothstep(0.0, 0.7, max(froth, dens - 0.35)));
      fc *= mix(0.80, 1.08, smoothstep(0.1, 0.9, lace)) * mix(1.0, 0.82 + 0.3 * tex, whiteFront);
      col = mix(col, fc * (1.0 - shadow * 0.7), foam * 0.95);
    }

    vec3 hz = textureLod(uSky, normalize(vec3(-V.x, 0.02, -V.z)), 1.0).rgb;
    col = mix(col, min(hz, vec3(2.0)), 1.0 - exp(-dist * dist / 1.3e6));
    float alpha = smoothstep(0.0, 0.035, depth + (lace - 0.5) * 0.02);
    gl_FragColor = vec4(col, alpha);
  }`

export class Ocean {
  readonly mesh: THREE.Mesh
  private wind: WindSea
  private uniforms: Record<string, THREE.IUniform>
  private foam: THREE.WebGLRenderTarget[]
  private lay: FullQuad
  private centre = new THREE.Vector2(1e6, 1e6)
  private wake: { x: number; z: number } | undefined
  private field: OceanField

  constructor(renderer: THREE.WebGLRenderer, parent: THREE.Object3D, field: OceanField, mirror: THREE.Texture, foamTex: THREE.Texture, detail = 1, ripples = 256) {
    this.field = field
    this.wind = new WindSea(renderer, ripples, 0.0038 * LOOK.chop)
    foamTex.wrapS = foamTex.wrapT = THREE.RepeatWrapping
    foamTex.anisotropy = 8
    const target = () => new THREE.WebGLRenderTarget(FOAM_RES, FOAM_RES, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false })
    this.foam = [target(), target()]
    this.uniforms = {
      ...shared,
      ...waveUniforms(field),
      uShift0: { value: this.wind.shift[0] }, uShift1: { value: this.wind.shift[1] },
      uSlope0: { value: this.wind.slope[0] }, uSlope1: { value: this.wind.slope[1] }, uSlope2: { value: this.wind.slope[2] },
      uFoamTex: { value: foamTex },
      uFoamMap: { value: this.foam[0].texture },
      uFoamCenter: { value: this.centre },
      uMirror: { value: mirror }, uSky: shared.uSky,
      uBoard: { value: new THREE.Vector4() },
      uSharks: { value: Array.from({ length: MAX_SHARKS }, () => new THREE.Vector4()) },
      uSwims: { value: Array.from({ length: MAX_SHARKS }, () => new THREE.Vector3()) },
      uWake: { value: 0 },
      uUnder: submerged,
    }
    this.lay = new FullQuad(
      {
        uWaves: this.uniforms.uWaves, uTime: this.uniforms.uTime, uPrev: { value: null }, uShift: { value: new THREE.Vector2() },
        uNoise: shared.uNoise, uCentre: { value: this.centre }, uDt: { value: 0 }, uTrail: { value: new THREE.Vector4() }, uTrailAmt: { value: 0 }, uSplash: { value: new THREE.Vector4() },
      },
      /* glsl */ `
      ${wavesGLSL}
      ${noiseMapGLSL}
      uniform sampler2D uPrev; uniform vec2 uShift; uniform vec2 uCentre; uniform float uDt; uniform vec4 uTrail; uniform float uTrailAmt; uniform vec4 uSplash;
      varying vec2 vUv;
      void main() {
        vec2 g = (vUv - 0.5) * ${FOAM_SIZE.toFixed(1)} + uCentre, uv = vUv + uShift;
        vec2 stir = (vec2(vnoise(g * 0.5 + uTime * 0.2), vnoise(g * 0.5 + 30.0 - uTime * 0.2)) - 0.5) * uDt * 0.6 / ${FOAM_SIZE.toFixed(1)};
        vec2 q = uv + stir;
        float f = max(q.x, q.y) < 1.0 && min(q.x, q.y) > 0.0 ? texture2D(uPrev, q).r : 0.0;
        f = max(0.0, f * exp(-uDt * 0.10) - uDt * 0.018);
        float ragged = (vnoise(g * 0.31 + 11.0) - 0.5) * 6.0 + (vnoise(g * 1.1) - 0.5) * 2.4; // white water spills further here than there
        for (int i = 0; i < ${MAX_WAVES}; i++) {
          vec4 w = uWaves[i]; if (w.w <= 0.0) continue;
          float d = openFace(w, g.x), u = g.y - w.x;
          d += ragged;
          float turb = (1.0 - smoothstep(-9.5, -5.5, d)) * smoothstep(-2.4, -0.8, u) * (1.0 - smoothstep(1.0, 2.6, u));
          f = max(f, turb * (0.62 + 0.36 * vnoise(g * 0.7)));
        }
        vec2 a = uTrail.xy, b = uTrail.zw - a; float h = clamp(dot(g - a, b) / max(dot(b, b), 1e-4), 0.0, 1.0);
        f = max(f, uTrailAmt * (1.0 - smoothstep(0.10, 0.42, length(g - a - b * h) + (vnoise(g * 5.0) - 0.5) * 0.22)));
        f = max(f, uSplash.w * (1.0 - smoothstep(0.3, 1.0, length(g - uSplash.xy) / max(uSplash.z, 0.01) + (vnoise(g * 2.0) - 0.5) * 0.7)));
        gl_FragColor = vec4(f, 0.0, 0.0, 1.0);
      }`,
    )
    // Dense where the wave is, sparse at the horizon; the grid slides along with the action.
    const cols = Math.round(300 * detail)
    const rows = Math.round(340 * detail)
    const geo = new THREE.PlaneGeometry(2, 2, cols, rows).rotateX(-Math.PI / 2)
    const pos = geo.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      const far = (s: number, k: number) => k * s + 40 * s ** 3 + 2400 * Math.abs(s) ** 9 * Math.sign(s)
      pos.setXYZ(i, far(x, 14), 0, far(z, 7.5))
    }
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, defines: { MAX_SHARKS }, side: THREE.DoubleSide, transparent: true }),
    )
    this.mesh.frustumCulled = false
    parent.add(this.mesh)
  }

  /** Where foam lies on the water around the player. */
  readonly foamPatch = () => ({ map: this.foam[0].texture, centre: this.centre, size: FOAM_SIZE })

  /** What any other shader needs to call waveSurface(). */
  get waves(): Record<string, THREE.IUniform> {
    const { uWaves, uTime, uSwells, uSwellTime, uSwellEye } = this.uniforms
    return { uWaves, uTime, uSwells, uSwellTime, uSwellEye }
  }

  /** What can be seen of the sharks from above. The water itself is drawn solid, so they are painted into it. */
  sharks(all: Shark[]) {
    const seen = this.uniforms.uSharks.value as THREE.Vector4[]
    const swims = this.uniforms.uSwims.value as THREE.Vector3[]
    seen.forEach((v, i) => {
      const s = all[i]
      if (!s) return void (v.w = 0)
      const at = this.field.restAt(s.x, s.z)
      v.set(at.x, at.z, s.heading, 0.85 * Math.exp(-Math.max(0, s.depth - 0.35) * 1.25))
      swims[i].set(s.swim % (Math.PI * 2), s.bend, smoothstep(FIN, FIN - 0.18, s.depth) * smoothstep(0.6, 2, s.speed))
    })
  }

  /** `time` drives ripples and foam; the waves themselves follow the simulation's own clock. */
  update(
    renderer: THREE.WebGLRenderer, dt: number, time: number, focus: { x: number; z: number },
    rider: { x: number; z: number; heading: number; visible: number; trail: number; splash: number },
  ) {
    const u = this.uniforms
    u.uTime.value = time
    syncWaves(this.uniforms, this.field, rider)
    this.mesh.position.set(focus.x, 0, focus.z)
    // The shaders think in terms of where water rests, not where a wave has carried it.
    const board = { ...rider, ...this.field.restAt(rider.x, rider.z) }
    ;(u.uBoard.value as THREE.Vector4).set(board.x, board.z, board.heading, board.visible)
    this.wind.update(renderer, time)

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
  constructor(parent: THREE.Object3D, waves: Record<string, THREE.IUniform>, count: number) {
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
        defines: { SIM_ONLY: 1 },
        uniforms: { ...shared, ...waves },
        vertexShader: /* glsl */ `
          ${wavesGLSL}
          ${surfaceGLSL}
          attribute vec4 aSeed; varying vec2 vQ; varying float vA; varying float vKind; varying float vSeed; varying float vY;
          float water(vec2 at) {
            float r, l; vec3 s = waveSurface(at, r, l);
            return waveSurface(at * 2.0 - s.xz, r, l).y;
          }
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
            if (kind < 0.4) lag = 4.0 + pow(rnd(gen + 2.0), 1.4) * 24.0;
            else if (kind < 0.8) lag = 3.0 + rnd(gen + 2.0) * 6.5;
            else lag = -3.5 + rnd(gen + 2.0) * 11.0;
            // Stay put along the shore while the break runs on.
            float o = w.z + 2.0 - lag; float ok = step(2.05, o) * step(0.01, w.w);
            float x = w.y + side * sqrt(max(o * o - 4.0, 0.0)), H = w.w;
            if (kind < 0.4) {
              float up = 1.2 + 2.2 * rnd(gen + 3.0);
              p = vec3(x, H * (0.2 + 0.45 * rnd(gen + 4.0)) + up * age * 0.8 - 2.6 * age * age, w.x + H * (0.1 + 1.1 * rnd(gen + 5.0)) - age * 1.1);
              size = 0.2 + 0.6 * rnd(gen + 6.0) + age * 0.4; a = 0.62 * smoothstep(0.0, 0.18, life) * (1.0 - smoothstep(0.45, 1.0, life));
            } else if (kind < 0.8) {
              float up = 2.0 + 3.6 * rnd(gen + 3.0);
              p = vec3(x + (rnd(gen + 7.0) - 0.5) * age * 1.5, 0.15 + up * age - 4.9 * age * age, w.x + 1.75 * H + (rnd(gen + 5.0) - 0.3) * age * 2.4);
              size = 0.12 + 0.34 * rnd(gen + 6.0) + age * 0.45; a = 0.7 * smoothstep(0.0, 0.06, life) * (1.0 - smoothstep(0.3, 0.95, life));
            } else {
              p = vec3(x, H * (0.98 + 0.05 * rnd(gen + 4.0)) + 1.5 * age * rnd(gen + 3.0) - 0.7 * age * age, w.x + 0.3 - age * (2.2 + 2.6 * rnd(gen + 5.0)));
              size = 0.10 + 0.26 * rnd(gen + 6.0) + age * 0.5; a = 0.26 * smoothstep(0.0, 0.1, life) * (1.0 - life);
            }
            vec4 mv = viewMatrix * vec4(p, 1.0);
            float r = rnd(gen + 9.0) * 6.28, c = cos(r), s = sin(r);
            vec2 off = mat2(c, s, -s, c) * position.xy * size; mv.xy += off;
            // How far this corner is above the water right there.
            vec3 at = p + (vec4(off, 0.0, 0.0) * viewMatrix).xyz; vY = ok * a > 0.0 ? at.y - water(at.xz) : 0.0;
            a *= smoothstep(0.6, 2.0, -mv.z);
            vQ = position.xy; vA = a * ok; vKind = kind; vSeed = rnd(gen) * 40.0;
            gl_Position = ok * a > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          ${noiseMapGLSL}
          uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uSunDir; varying vec2 vQ; varying float vA; varying float vKind; varying float vSeed; varying float vY;
          void main() {
            float r = length(vQ); if (r > 1.0) discard;
            float n = fbm(vQ * 1.7 + vSeed), g = vnoise(vQ * 13.0 + vSeed * 3.0) * 0.5 + vnoise(vQ * 37.0 + vSeed) * 0.5;
            float a = smoothstep(0.25, 0.75, (1.0 - r) * 1.1 + n - 0.38);
            a *= mix(1.0, smoothstep(0.22, 0.78, g), 0.35 + 0.6 * smoothstep(0.1, 0.8, r)); // break the rim into droplets
            vec3 sunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
            vec3 nn = normalize(vec3(vQ + (n - 0.5) * 1.2, sqrt(max(1.0 - r * r, 0.0)) + 0.25));
            float d = clamp(dot(nn, sunV) * 0.55 + 0.45, 0.0, 1.0), glow = pow(max(-sunV.z, 0.0), 3.0);
            vec3 col = vec3(0.9, 0.94, 0.96) * (uSunCol * (0.42 * d + 0.55 * glow) + uSkyCol * 1.15) * mix(0.78, 1.12, g);
            gl_FragColor = vec4(col, a * vA * smoothstep(0.0, 0.35, vY)); // melt into the water, no hard edge
          }`,
      }),
    )
    mesh.frustumCulled = false
    mesh.renderOrder = 3
    parent.add(mesh)
  }
}
