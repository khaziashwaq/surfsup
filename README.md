# Surfs Up

A browser game about learning to surf.

Vercel builds and deploys every push. One-time setup: import this repository at
https://vercel.com/new and keep the detected Vite settings.

    npm install
    npm run dev

## Look

Three.js draws everything. The breaking wave, foam, beach and hair are custom shaders (`src/ocean.ts`, `src/land.ts`, `src/hair.ts`);
the wave's shape in `src/ocean.ts` must stay in step with `waveHeight()` in `src/sim.ts`.
Picture quality drops by itself on slow machines. Add `?full` to the address to lock it at best, or `?low` for the lightest version.

Files in `public/` are made by the scripts in `tools/`.

## Credits

- Surfer's body and skin: [MakeHuman](https://static.makehumancommunity.org/), CC0
- From [Poly Haven](https://polyhaven.com), all CC0: sky [Table Mountain 1](https://polyhaven.com/a/table_mountain_1_puresky),
  sand [Sand 02](https://polyhaven.com/a/sand_02), trees [Jacaranda](https://polyhaven.com/a/jacaranda_tree) and
  [Searsia Lucida](https://polyhaven.com/a/searsia_lucida), rocks [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01)
