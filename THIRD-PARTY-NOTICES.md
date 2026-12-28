# Third-party notices

Shoalsong's own source code, song data, documentation, screenshots, and procedural Umbrelline 3D model are licensed under the [MIT License](LICENSE).

## AI-assisted creative provenance

No third-party audio samples, fonts, or AI-generated image files are distributed in this repository. For transparency:

- Both musical scores (_First Light_ and _Saltglass Reel_) were drafted and revised by AI agents under the owner's direction.
- The procedural 3D model [content/creatures/umbrelline/umbrelline.glb](content/creatures/umbrelline/umbrelline.glb) is built and painted in code by [tools/blender/umbrelline.py](tools/blender/umbrelline.py), which was authored to follow AI-generated reference drawings (see [docs/umbrelline.md](docs/umbrelline.md)).

## Development and build packages

All browser application code uses standard Web APIs (DOM and Web Audio) with no third-party npm runtime libraries. A production build (`dist/`) contains only this project's own code.

Direct development and build dependencies installed via `package.json` and `bun.lock`:

| Package           | Version | License           |
| ----------------- | ------- | ----------------- |
| `@biomejs/biome`  | 2.6.11  | MIT OR Apache-2.0 |
| `@types/bun`      | 1.4.5   | MIT               |
| `playwright-core` | 1.66.0  | Apache-2.0        |
| `typescript`      | 7.0.2   | Apache-2.0        |
| `vite`            | 8.4.4   | MIT               |
| `zod`             | 4.6.7   | MIT               |

Notable transitive build dependencies in `bun.lock` include `lightningcss` (MPL-2.0), `rolldown` (MIT), `postcss` (MIT), `picocolors` (ISC), `source-map-js` (BSD-3-Clause), and `detect-libc` (Apache-2.0). Most packages install license files under `node_modules/`; `bun-types` and platform binary packages (`@biomejs/cli-*`, `@rolldown/binding-*`) declare their SPDX license in `package.json` without a separate `LICENSE` file.
