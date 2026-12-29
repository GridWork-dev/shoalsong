import library from "../../content/sounds/sounds.json";
import { sampleRate, synthesizeSound } from "./synth";

export interface Sound {
  buffer: AudioBuffer;
  /** The note the voice plays at normal speed. A noise has none. */
  root: string | undefined;
}
export type Sounds = ReadonlyMap<string, Sound>;

const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Synthesizes every voice in code at 48 kHz mono, yielding between voices so the page stays
 * responsive and controls appear before synthesis finishes.
 */
export async function loadSounds(
  onProgress?: (done: number, total: number) => void,
): Promise<Sounds> {
  if (typeof AudioBuffer !== "function")
    throw new Error("Web Audio is not supported by this browser");
  const bank = new Map<string, Sound>();
  const total = library.sounds.length;
  for (const [index, { id, root }] of library.sounds.entries()) {
    await yieldTurn();
    const samples = synthesizeSound({ id, root });
    const buffer = new AudioBuffer({ length: samples.length, sampleRate });
    buffer.getChannelData(0).set(samples);
    bank.set(id, { buffer, root });
    onProgress?.(index + 1, total);
  }
  return bank;
}
