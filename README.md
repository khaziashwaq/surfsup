# Surfs Up

A browser surfing game: run down the beach, paddle out, catch a wave and ride it, and keep an eye out for sharks.

Vercel builds and deploys every push. One-time setup: import this repository at
https://vercel.com/new and keep the detected Vite settings.

    npm install
    npm run dev

    npm test              # physics and sea, no browser needed
    npm run check:ocean   # the sea that is drawn matches the sea that is surfed

## Controls

| | |
|---|---|
| W | on the beach, run; in the water, paddle; while riding, lean forward for speed |
| A D | steer |
| S | turn to face the other way; while riding, slow down so the wave catches up |
| Space | pop up when the wave lifts you; while riding, press it just before the top of the wave to jump off it; dive under a wave when paddling out; push away a shark that is coming at you |
| Enter or R | straight to the next wave |
| B | back to the beach |
| Mouse | look around (click to capture), also over his shoulder at the barrel |
| C, E, M | view while riding (his eyes, following, from the channel), shaka, sound |
| ` | frame rate, draw calls and memory |

Arrow keys work too, and phones get buttons.

## What there is to do

Every wave is scored out of ten, as in a contest: for turns made hard, fast and close to the breaking lip, for jumps landed, for time in the barrel and for the
size of the wave. `src/surf/Judge.ts` only watches what the board really does; there is no button for points. Doing the same turn again is worth less each time,
and a fall costs a quarter of the score. Your best two waves count.

That score times a hundred is what a ride pays. Finishing on your feet builds a streak worth up to three times as much; falling ends it and pays less than half.
Points fill the bar for the level. There are ten levels and then an endless one, each with bigger or faster waves, and sharks from the third on. From there you have three boards:
each fall costs one, and when they are gone the level (never an earlier one) starts again. The whole table is in `src/game/levels.ts`. Levels are kept between visits.

Sharks (`src/surf/Sharks.ts`) come to splashing and lose interest in someone who keeps still. One that has made up its mind comes straight in: push it away with Space
when it is close. On a wave, a fin ahead has to be steered round. A bump throws you off the board; nobody is ever hurt.

There are thirteen dares, from "stand up" to "score a 9". One is shown at a time, but any of them counts whenever it is done. They are kept between visits, and are listed in `src/game/dares.ts`.

Kai sits in the channel and shouts: when to paddle, when to stand, what went wrong, and now and then something kind. Every line is in `src/game/kai.ts`.
After changing one, run `tools/build-voice.py`; a line with no recording is still shown as text.

## How it fits together

React and React Three Fiber host the game, and Zustand carries what the interface shows.

| Folder | What it does |
|---|---|
| `src/ocean` | The sea. `OceanField` simulates swell and breaking waves; `OceanSurface` and `wavesGLSL` draw the same sea on the GPU; `WindSea` covers it in small waves; `lip` knows where the thrown lip is, for keeping his eyes out of it |
| `src/surf` | `SurfPhysics` moves the board and `Judge` scores the ride. `Sharks` is how the sharks behave. `Rider` is the surfer's body, always simulated: sixteen jointed parts (`body.ts`) with real weights, joint limits and muscles of limited strength, solved by `Bones` |
| `src/character` | The surfer: `Moves` decides what he is trying to do and `Rider` lets his body try; then rig, poses, hair, board, leash |
| `src/camera` | `Eyes` is the view through his eyes, from when he is up on his feet until the ride ends; `FollowCamera` is every other shot, mouse look, title shot |
| `src/world` | Sky, sun, land, and `destinations.ts`, which describes each surf spot |
| `src/fx`, `src/audio`, `src/ui` | Spray and film look, sound, interface |
| `src/game` | `Session` steps the systems in order; `Scene` connects them to React |
| `src/core` | Input, stores, device quality, maths |

In the shallows he gets off and walks, or runs, and gets back on once it is deep enough to paddle. Running in, he throws himself onto the board.

The pop-up follows measurements of 23 surfers ([Borgonovo-Santos and others, 2021](https://www.mdpi.com/1424-8220/21/5/1783)): hands flat by the ribs, a long push, both feet landing together, about 1.2 seconds in all.

The sea is drawn solid, so from above a shark is a shape painted into the water by `OceanSurface` and only its fin is a model (`src/world/shark.ts`). Under water the whole animal is there.

Physics, camera and spray know the sea only through `OceanSampler` in `src/ocean/types.ts`: height, normal, water velocity,
depth and turbulence at any world position. `SurfPhysics` never draws, so it is tested headless.
The wave's shape lives in two places, `OceanField.ts` and `wavesGLSL.ts`. Change both, then run `npm run check:ocean`.

The wind's small waves are not a texture that slides along. `src/ocean/WindSea.ts` adds up tens of thousands of waves on the GPU each frame, with sizes, directions and speeds from
a measured wind-sea spectrum, in three patches of 53, 11.7 and 2.3 metres turned against each other so that no repeat shows. What is too small to draw becomes roughness, so the sun's
glitter spreads with distance as it really does. They are for the eye only; the board feels the waves in `OceanField`.

In the air only gravity acts on him. How high he goes depends on how fast he was climbing at the lip, and a landing is judged by how hard the board meets the slope of the water
and whether it points the way he is moving. See `launch`, `fly` and `touchDown` in `SurfPhysics.ts`.

Motion is kept even by `src/core/pace.ts`: it smooths the frame times the browser reports, and lowers the resolution within half a second when a machine cannot keep up.
Everything is drawn once behind the title (`rehearse` in `src/fx/Film.ts`), so nothing has to be prepared in the middle of a wave.
`src/core/device.ts` starts a built-in graphics chip with less to do than a real graphics card.

Picture quality drops by itself on slow machines. Add `?full` to the address to lock it at best, or `?low` for the lightest version.

Ten looks can be tried on with `?look=1` to `?look=10`. Each is one entry in `src/world/looks.ts`: sun, sky, water colour, lens and film. The shadows on the far hills are baked for the default sun; run `tools/build-land.mjs` with the new sun once a look is chosen.
In the browser console, `game` is the running session and `stage` the scene.

The sky is worked out, not photographed. `src/world/sky.ts` marches sunlight through air, haze and ozone, then through a layer of drifting cumulus,
repainting a small piece of the clouds each frame. Reflections and ambient light come from the same sky, and the sea mirrors the island too.

Under water, `src/ocean/Underwater.ts` works on the finished picture and its depth: colour lost with distance, shafts of light, nets of light on
everything, and the cloud of air under a broken wave. `src/fx/Bubbles.ts` and `src/world/reef.ts` add bubbles, sea grass, rocks, fish
and coral gardens. The corals are grown by `tools/build-coral.py`, each kind by the rules it really grows by, and only those within twenty metres are drawn.
`src/fx/Film.ts` turns the finished picture into a photograph: glow, lens, tone and grain in one pass, at any resolution without new buffers.
`src/fx/MotionBlur.ts` smears what crosses the frame while the shutter is open, but keeps the surfer sharp.

The island is not drawn by hand. `tools/build-land.mjs` raises volcanic peaks, lets rain wear them down for a few thousand rounds, then works out
where sun and sky reach and which slopes a surfer can ever see. `src/world/terrain.ts` reads the result, `land.ts` covers it with sand, forest and rock,
and `forest.ts`, `palms.ts` and `beach.ts` plant it. The sun never moves, so `shade.ts` draws the long palm shadows only once, at the start.

The sea is recorded, not synthesised. `tools/build-sound.sh` cuts loops and single takes from real recordings, and `src/audio/Sound.ts` mixes them by
what the surfer is doing: how near the wave is, his speed, the barrel, his head under water. Kai's voice
and the music are made by `tools/build-voice.py` and `tools/build-music.py`. Each tune plays from the top, then goes round the part of itself that joins up best.

There are ten surfers. `?surfer=1` to `?surfer=10` tries them on, and it can be joined with a look: `?surfer=3&look=2`. Each is one entry in `src/character/people.json`:
build, face, skin, hair, beard, eyes, and shorts or wetsuit. Hair, eyes and shorts colours change at once; for the rest run `tools/build-surfer.py` with his number, which writes
`public/surfers/<number>/`. It shapes body and face, colours the skin from a photograph, lays the fine detail of a scanned skin over it (`tools/face-fit.json` says which
point goes where), grows brows, lashes and beard, and lets a cloth simulation hang the shorts. `src/character/skin.ts` lights him: light passes through thin
parts such as ears, pores catch the sun, and water films and beads on him while he is wet. `hair.ts` moves his hair over the true shape of his skull. For how to photograph
and judge a figure like this we leaned on the guides in [threejs-game-rendering](https://github.com/marginsystems/threejs-game-rendering).

Files in `public/` are made by the scripts in `tools/`.

## Credits

- Kai's voice: [Kokoro](https://github.com/hexgrad/kokoro) by hexgrad, Apache 2.0. The lines are checked with [Whisper](https://github.com/openai/whisper)
- Music: composed with [ACE-Step 1.5](https://github.com/ACE-Music/ACE-Step-1.5), MIT
- Shark: ["Tiger Shark"](https://sketchfab.com/3d-models/8a19770317984b4a9628934acd587a67) by cebraVFX, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), by way of [Objaverse](https://huggingface.co/datasets/allenai/objaverse). Changed: slimmed down and rescaled by `tools/build-shark.mjs`
- Corals: grown with [Infinigen](https://github.com/princeton-vl/infinigen) by Princeton Vision & Learning Lab, BSD 3-Clause, and [Blender](https://www.blender.org)
- The shape of the goals, small ones inside larger ones, follows [Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios), MIT
- Surfers' bodies and the photographs behind their skin colour: [MakeHuman](https://static.makehumancommunity.org/) (Data Collection AB, Joel Palmius, Jonas Hauquier), CC0, the photographs by way of [ara3d-data](https://www.npmjs.com/package/ara3d-data)
- Surfers' skin detail (pores, stubble, creases; not the faces themselves): "Infinite, 3D Head Scan" by Lee Perry-Smith, [Triplegangers](http://www.triplegangers.com),
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), by way of [separable-sss](https://github.com/iryoku/separable-sss). Changed: warped onto another face, recoloured, brows and lids repainted, cut into a tile for the body
- Sounds, cut and levelled for the game, by way of [Blanket](https://github.com/rafaelmardojai/blanket/blob/master/SOUNDS_LICENSING.md):
  [waves](https://freesound.org/people/Luftrum/sounds/48412/) by Luftrum, CC BY; and, all CC0,
  [running water](https://freesound.org/people/gluckose/sounds/333987/) by gluckose, [wind](https://freesound.org/people/felix.blume/sounds/217506/) by felix.blume,
  [water on a hull](https://freesound.org/people/Falcet/sounds/439365/) by Falcet and [birds](https://freesound.org/people/kvgarlic/sounds/156826/) by kvgarlic
- Lettering: [Archivo](https://github.com/Omnibus-Type/Archivo) by the Archivo Project Authors, SIL Open Font License 1.1 (`src/ui/fonts/OFL.txt`), trimmed to what the game shows by `tools/build-fonts.py`
- From [Poly Haven](https://polyhaven.com), all CC0: sand [Sand 02](https://polyhaven.com/a/sand_02) and [Damp Beach Sand 02](https://polyhaven.com/a/damp_beach_sand_02),
  cliffs [Aerial Rocks 02](https://polyhaven.com/a/aerial_rocks_02) and [Cliff Side](https://polyhaven.com/a/cliff_side),
  creepers [Brown Mud Leaves 01](https://polyhaven.com/a/brown_mud_leaves_01), palm bark [Palm Tree Bark](https://polyhaven.com/a/palm_tree_bark),
  trees and plants [Island Tree 01](https://polyhaven.com/a/island_tree_01), [Island Tree 02](https://polyhaven.com/a/island_tree_02),
  [Jacaranda](https://polyhaven.com/a/jacaranda_tree), [Pachira](https://polyhaven.com/a/pachira_aquatica_01), [Didelta](https://polyhaven.com/a/didelta_spinosa),
  [Fern 02](https://polyhaven.com/a/fern_02) and [Calathea](https://polyhaven.com/a/calathea_orbifolia_01),
  driftwood [Dead Tree Trunk](https://polyhaven.com/a/dead_tree_trunk), [Dead Tree Trunk 02](https://polyhaven.com/a/dead_tree_trunk_02) and
  [Dry Branches](https://polyhaven.com/a/dry_branches_medium_01), rocks [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01)
