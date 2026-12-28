# Shoalsong

This is an interactive browser sound bench and song engine, not a finished game. Place six lost sea objects across two depths to hear neighbors reshape the song in real time.

Status: **Paused**. Built in December 2026. This public repository starts from a clean snapshot.

**[Try the sound bench in your browser](https://gridwork-dev.github.io/shoalsong/)**: turn the sound on, press **Dive**, then drag the creatures.

![Shoalsong sound bench playing First Light with six creatures arranged across Shore and Harbor](docs/media/bench-playing.png)

## Quick start

Requires [Bun](https://bun.sh) 1.4.5 or newer.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local address printed by Vite (typically `http://localhost:5173`) and click **Dive** to hear the loop. Voices synthesize incrementally in the background so the controls appear right away.

## Controls

- **Dive / Pause:** Start or pause the live Web Audio loop.
- **Rearrange creatures:** Drag any creature onto another spot, or click/tap a creature and then a destination spot. Empty spots separate neighbors; creatures in different rows are not neighbors.
- **Keyboard:** Focus a spot, use arrow keys to move between spots, press `Enter` or `Space` to pick up or place a creature, and press `Escape` to put it back down.
- **Song:** Switch between _First Light_ (80 bpm, 24 s loop) and _Saltglass Reel_ (108 bpm, 17.8 s loop).
- **Listen from (Shore / Harbor / Everything):** Listen clearly to one depth while the other depth sounds muffled through water, or hear everything clear at once.
- **Shuffle:** Deal all six creatures into a random arrangement with one empty spot per row.
- **Mute / Solo:** Silence or isolate individual creatures under **Voices**.
- **Shareable link:** The URL hash records both the selected song and the creature arrangement so reloading or sharing the link restores the same bench.

## What works and what does not

**What works today:**

- Interactive browser **sound bench** (`src/bench/`) for rearranging all six creatures, toggling depths, switching between two songs, muting/soloing voices, sharing arrangements by URL, and reading live descriptions of every touching neighbor pair.
- Pure, deterministic **song and neighbor rules engine** (`src/song/`), covered by 1,080 pair/trio clash-free arrangement checks per song and a 92,108-note regression digest. With all six creatures at once, only the opening layout of _First Light_ is checked for clashes. By measurement, most neighbor effects change the sound clearly, though a few subtler pairs sit low in the mix; see [docs/song-rules.md](docs/song-rules.md).
- Live **Web Audio mixer and scheduler** (`src/audio/`) with water-muffling filter, soft-clip ceiling, and 17 deterministic code-synthesized voices (`src/audio/synth.ts`).
- Offline **WAV renderer** (`bun run render`) that exports solos, ensembles, and all 15 touching pairs per song to `renders/`.
- Headless **game state machine and save validator** (`src/game/`) for waking silent objects with duets. See [docs/game-rules.md](docs/game-rules.md).
- One procedural animated **3D creature model** for Umbrelline (`content/creatures/umbrelline/umbrelline.glb`) plus its Blender generator and binary GLB tests. See [docs/umbrelline.md](docs/umbrelline.md).

![Umbrelline 3D model rendered in open and closed poses](docs/media/umbrelline-model.png)

**What does not exist:**

- There is no 3D island, ocean scene, or playable game screen. The headless rules in `src/game/` are not wired to a UI.
- Five of the six creatures have no 3D models.
- The original prototype used AI-generated audio samples whose vendor terms forbid redistributing isolated sound files; those files were removed and replaced with code-synthesized voices in `src/audio/synth.ts`. The synthesized mix levels were tuned by measurement against the earlier mixes and still await a human listening pass by ear.

## Scripts

```sh
bun run check         # lint, typecheck, record/link validation, unit tests, production build
bun run test          # unit tests across src/ and tools/
bun run test:browser  # headless Chrome tests (requires Google Chrome)
bun run render        # write offline 48 kHz mono WAV mixes to renders/
bun run build         # build static site to dist/
```

## How it was built

Under the owner's direction, AI agents wrote the code, both tunes (_First Light_ and _Saltglass Reel_), the 17 synthesized voices, the procedural Blender script for Umbrelline, and the automated tests, and ran the unit, record, GLB, and headless Chrome checks. Umbrelline's 3D model was built in Blender to follow AI-generated reference drawings (no AI image files are included in this repository).

## License

MIT License — see [LICENSE](LICENSE), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), and [ASSETS.json](ASSETS.json).
