import { mkdirSync, writeFileSync } from "node:fs";
import catalog from "../../content/sounds/sounds.json";
import { synthesizeSound } from "../../src/audio/synth";
import { defaultSong, type SongChoice, songs } from "../../src/song/songs";
import { parseSounds, validateSongs } from "../records";
import { levels, mix, recordings } from "./mix";
import { decode, encode, sampleRate } from "./wav";

const sounds = parseSounds(catalog);
validateSongs(songs, sounds);
const bank = new Map(
  sounds.map(({ id, root }) => [id, { samples: synthesizeSound({ id, root }), root }] as const),
);

function render({ id, score }: SongChoice) {
  const directory = id === defaultSong.id ? "renders" : `renders/${id}`;
  const frames = Math.round(score.loopBeats * ((sampleRate * 60) / score.bpm));
  const tracks = recordings(id).map(({ name, song }) => {
    const samples = mix(song, bank);
    const { peak } = levels(samples);
    if (samples.length !== frames || !(peak > 0)) throw new Error(`Invalid mix: ${name}`);
    return { name, samples, peak, changed: song.notes.filter((n) => n.from).length };
  });
  // Preserve level differences within this song and leave headroom on the loudest peak.
  const gain = Math.min(1, 0.95 / Math.max(...tracks.map((t) => t.peak)));
  const db = (value: number) => (20 * Math.log10(value)).toFixed(2).padStart(10);
  mkdirSync(directory, { recursive: true });
  const used = new Set(
    Object.values(score.parts)
      .flat()
      .map((n) => n.sound),
  );
  process.stdout.write(`\n${id}: ${used.size} synthesized voices\n`);
  process.stdout.write("Recording                  Seconds  Peak dBFS  RMS dBFS  Changed\n");
  for (const { name, samples, changed } of tracks) {
    const file = encode(samples, gain);
    writeFileSync(`${directory}/${name}.wav`, file);
    const output = decode(file);
    const seconds = (output.length / sampleRate).toFixed(3);
    const { peak, rms } = levels(output);
    process.stdout.write(
      `${name.padEnd(28)}${seconds}${db(peak)}${db(rms)}${String(changed).padStart(9)}\n`,
    );
  }
}

for (const song of songs) render(song);
