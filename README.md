# Surfs Up

A browser surfing game: paddle out, read the sea, catch a wave and ride it.

Vercel builds and deploys every push. One-time setup: import this repository at
https://vercel.com/new and keep the detected Vite settings.

    npm install
    npm run dev

    npm test              # physics and sea, no browser needed
    npm run check:ocean   # the sea that is drawn matches the sea that is surfed

## Controls

| | |
|---|---|
| W | paddle; while riding, lean forward for speed |
| A D | steer |
| S | turn to face the other way; while riding, slow down so the wave catches up |
| Space | pop up when the wave lifts you; dive under white water when paddling out |
| Mouse | look around (click to capture), wheel to zoom |
| C, E, R, M | camera, shaka, back to the line-up, sound |
| ` | frame rate, draw calls and memory |

Arrow keys work too, and phones get buttons.

## How it fits together

React and React Three Fiber host the game, Zustand carries what the interface shows, Rapier throws people off boards.

| Folder | What it does |
|---|---|
| `src/ocean` | The sea. `OceanField` simulates swell and breaking waves; `OceanSurface` and `wavesGLSL` draw the same sea on the GPU |
| `src/surf` | `SurfPhysics` moves the board; `Tumble` is the rigid-body wipeout |
| `src/character` | The surfer: rig, poses, hair, board, leash |
| `src/camera` | Follow camera, mouse look, title shot |
| `src/world` | Sky, sun, land, and `destinations.ts`, which describes each surf spot |
| `src/fx`, `src/audio`, `src/ui` | Spray and film look, sound, interface |
| `src/game` | `Session` steps the systems in order; `Scene` connects them to React |
| `src/core` | Input, stores, device quality, maths |

Physics, camera and spray know the sea only through `OceanSampler` in `src/ocean/types.ts`: height, normal, water velocity,
depth and turbulence at any world position. `SurfPhysics` never draws, so it is tested headless.
The wave's shape lives in two places, `OceanField.ts` and `wavesGLSL.ts`. Change both, then run `npm run check:ocean`.

Motion is kept even by `src/core/pace.ts`: it smooths the frame times the browser reports, and lowers the resolution within a second when a machine cannot keep up.

Picture quality drops by itself on slow machines. Add `?full` to the address to lock it at best, or `?low` for the lightest version.
In the browser console, `game` is the running session and `stage` the scene.

Files in `public/` are made by the scripts in `tools/`.

## Credits

- Surfer's body and skin: [MakeHuman](https://static.makehumancommunity.org/), CC0
- From [Poly Haven](https://polyhaven.com), all CC0: sky [Table Mountain 1](https://polyhaven.com/a/table_mountain_1_puresky),
  sand [Sand 02](https://polyhaven.com/a/sand_02), trees [Jacaranda](https://polyhaven.com/a/jacaranda_tree) and
  [Searsia Lucida](https://polyhaven.com/a/searsia_lucida), rocks [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01)
