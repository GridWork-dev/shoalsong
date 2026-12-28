import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { synthesizeSound } from "../src/audio/synth";
import { songs } from "../src/song/songs";
import { localLinks, parseGameObjects, parseSounds, validateSongs } from "./records";

const root = join(import.meta.dir, "..");
const json = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));
const problems: string[] = [];

const sounds = parseSounds(json("content/sounds/sounds.json"));
for (const entry of sounds) {
  const samples = synthesizeSound(entry);
  if (!samples.length) problems.push(`${entry.id}: synthesized empty audio`);
}
validateSongs(songs, sounds);
const objects = parseGameObjects(json("content/game/objects.json"));

if (!existsSync(join(root, "content/creatures/umbrelline/umbrelline.glb")))
  problems.push("content/creatures/umbrelline/umbrelline.glb: missing 3D model");

const pages = Array.from(new Bun.Glob("**/*.md").scanSync(root)).filter(
  (page) => !page.startsWith("node_modules/"),
);
if (pages.length < 4) problems.push(`Only ${pages.length} pages found, so links were not checked`);
for (const page of pages)
  for (const href of localLinks(readFileSync(join(root, page), "utf8")))
    if (!existsSync(join(root, dirname(page), decodeURI(href))))
      problems.push(`${page}: broken link ${href}`);

for (const problem of problems) process.stderr.write(`${problem}\n`);
process.stdout.write(
  `${songs.length} songs, ${sounds.length} sounds, ${objects.length} objects, ${pages.length} pages, ${problems.length} problems\n`,
);
process.exitCode = problems.length ? 1 : 0;
