# How the song and neighbor rules work

Shoalsong's music engine ([src/song/arrange.ts](../src/song/arrange.ts)) is a pure function: given who sits in each spot and which song is active, it returns a deterministic list of notes (`bpm`, `loopBeats`, and sorted `notes`). Both the live Web Audio player ([src/audio/player.ts](../src/audio/player.ts)) and the offline WAV renderer ([tools/render/index.ts](../tools/render/index.ts)) read that same output.

## Shared loop and depths

Every arrangement shares one loop length and chord progression so creatures never drift out of key or out of time:

- **First Light** (`original`, [content/song/parts.json](../content/song/parts.json)): 32 beats at 80 bpm (24.0 seconds) across four 8-beat chords.
- **Saltglass Reel** (`saltglass-reel`, [content/song/saltglass-reel.json](../content/song/saltglass-reel.json)): 32 beats at 108 bpm (17.78 seconds) in F major across eight 4-beat chords.

Creatures live in two rows: **Shore** (`postling`, `umbrelline`, `mirrorwick`) and **Harbor** (`moorling`, `clatterkin`, `bellowsby`). Each row has four spots, leaving room for empty gaps.

- Touching spots in the same row are **neighbors**.
- An empty spot separates the creatures on either side.
- Creatures in different rows are never neighbors.

## The deep voice

Moving a shore creature down into the harbor changes its voice without breaking the loop length or clashing against the chords:

- Within each chord, only the first half of the creature's phrase is kept (4 beats of each 8-beat chord in _First Light_; 2 beats of each 4-beat chord in _Saltglass Reel_).
- Those notes are stretched to double length (half speed) and dropped one octave (`pitch` down an octave, or `-1200` cents for unpitched noises).
- Harbor creatures placed on the shore keep their home part.

In the live mixer ([src/audio/mixer.ts](../src/audio/mixer.ts)), choosing **Listen from Shore** or **Harbor** applies a 550 Hz low-pass filter and lowers volume on the other depth so it sounds muffled through water.

## Order of neighbor rules

Because a creature can sit between two neighbors, `arrange()` applies effects in one fixed order so the result never depends on the order in which you moved creatures:

1. **Clatterkin speed.** Beside `umbrelline` or `bellowsby`, Clatterkin repeats each chord's pattern twice at double speed (still doubled only once if beside both). Beside `moorling` (which takes priority), Clatterkin drops every other hit of each utensil and the drawer.
2. **Mirrorwick yields.** When `mirrorwick` has any neighbor, it gives up its own written part and waits to copy its neighbor in step 6.
3. **Postling replies.** Any neighbor of `postling` adds the song's written reply phrase in that neighbor's own first pitched voice (or its first unpitched sound for `clatterkin`: spoon taps in _First Light_, wooden drawer bumps in _Saltglass Reel_), layered over its own part.
4. **Deep voice.** Shore creatures sitting in the harbor apply the half-speed, octave-down rule to their part and any reply.
5. **Moorling rhythmic snap.** Any neighbor of `moorling` moves its note attacks to the nearest Moorling pluck inside the same chord (ties go earlier). Multiple attacks of the same sound that collapse onto one beat keep the closest attack; simultaneous chord tones and different sounds stay intact.
6. **Mirrorwick echo.** `mirrorwick` copies its left neighbor (or its right neighbor if the left spot is empty) one beat late in its first pitched voice (`mirrorwick-glass` in _First Light_, `mirrorwick-tap` in _Saltglass Reel_), detuned 20 cents flat. In _Saltglass Reel_, pitched echoes play at 55% of the source note's gain. For unpitched `clatterkin` taps, it copies the rhythm using its own written pitch at or before that beat (an octave lower in the harbor). Copies ignore paper and umbrella noises, skip starts at or past the next chord boundary, and trim tails at chord changes.
7. **Umbrelline sustain and Bellowsby breath.** `umbrelline` extends short pitched notes that end before the chord midpoint so they ring to the midpoint. `bellowsby` scales each neighbor's attack gain linearly from half volume at chord edges up to full volume at the midpoint and back down.
8. **Clash protection.** In _First Light_, any `A3` that overlaps a `Bb3` anywhere across both rows (including across the loop seam) lifts to `A4` so the harmony keeps a major seventh instead of a semitone rub (in the written score, only dropped shore notes produce that overlap).

Automated tests in [src/song/arrange.test.ts](../src/song/arrange.test.ts) verify all 1,080 pair and trio arrangements across both depths and both songs have zero semitone/minor-ninth clashes (1, 13, or 25 semitones apart), and verify the original song's 92,108 output notes against a pinned SHA-256 digest in [src/song/sha256sum.txt](../src/song/sha256sum.txt).

## Voices and audibility

All 17 voices in [content/sounds/sounds.json](../content/sounds/sounds.json) are synthesized deterministically in TypeScript at 48 kHz mono by [src/audio/synth.ts](../src/audio/synth.ts) (formant-filtered voice, struck aluminum bar, bowed glass, Karplus-Strong plucked strings, cutlery percussion, and musette accordion reeds).

By measurement, most neighbor effects change the sound of a pair clearly, though three effects sit quieter against their pair (measured by average RMS difference against the pair loop):

- **Clatterkin answering Postling** (_First Light_): about −18.6 dB relative to the pair (short spoon taps).
- **Bellowsby holding notes longer beside Umbrelline** (_Saltglass Reel_): about −17.1 dB relative to the pair.
- **Bellowsby answering Postling** (_Saltglass Reel_): about −17.0 dB relative to the pair.

Run `bun run render` to export 23 WAV loops per song (6 solos, separated ensemble, home neighbors, and all 15 touching pairs) into `renders/` for offline comparison.
