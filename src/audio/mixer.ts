import { type CreatureId, creatures, type Depth, depths } from "../song/types";
import { type Cue, playbackRate } from "./schedule";
import type { Sound } from "./sounds";

/** Where the listener is. */
export type Ear = Depth | "everything";

/** Room for six creatures at once before the limiter has to work. */
const level = 0.4;

/** Heard from another depth: only what is below this many Hz, at this volume. */
const muffled = { hertz: 550, gain: 0.45 };
/** Cents above `muffled.hertz` that open the filter past everything we can hear. */
const open = 6200;

/** Seconds. Long enough that nothing clicks, short enough that a tap still sounds like a tap. */
const fadeIn = 0.004;
const fadeOut = 0.03;

/** Straight through up to 0.8, then bends. Nothing leaves it above 0.95, whatever goes in. */
function ceiling() {
  const knee = 0.8;
  const room = 0.18;
  return Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 1024 - 1;
    const over = Math.abs(x) - knee;
    return over <= 0 ? x : Math.sign(x) * (knee + room * Math.tanh(over / room));
  });
}

/** creature -> its depth's water -> master -> limiter -> ceiling -> speakers. */
export function createMixer(context: BaseAudioContext) {
  const master = new GainNode(context, { gain: level });
  const out = new WaveShaperNode(context, { curve: ceiling() });
  master
    .connect(
      new DynamicsCompressorNode(context, {
        threshold: -9,
        knee: 6,
        ratio: 20,
        attack: 0.002,
        release: 0.2,
      }),
    )
    .connect(out)
    .connect(context.destination);

  const fill = () => {
    const filter = new BiquadFilterNode(context, {
      type: "lowpass",
      frequency: muffled.hertz,
      detune: open,
      Q: -3,
    });
    const volume = new GainNode(context);
    filter.connect(volume).connect(master);
    const channels = new Map(
      creatures.map((creature) => {
        const channel = new GainNode(context);
        channel.connect(filter);
        return [creature, channel] as const;
      }),
    );
    return { filter, volume, channels };
  };
  const water: Record<Depth, ReturnType<typeof fill>> = { shore: fill(), harbor: fill() };

  /** Glides from wherever the value is now, so changing your mind halfway never jumps. */
  const glide = (param: AudioParam, value: number, seconds: number) =>
    param.setTargetAtTime(value, context.currentTime, seconds / 3);

  return {
    /** The depth you are in is clear and the others sound through water. */
    listenFrom(ear: Ear) {
      for (const depth of depths) {
        const clear = ear === "everything" || ear === depth;
        // The filter moves in cents, so it sweeps evenly by ear.
        glide(water[depth].filter.detune, clear ? open : 0, 0.8);
        glide(water[depth].volume.gain, clear ? 1 : muffled.gain, 0.8);
      }
    },

    /** Silences everyone who is not in the set, at any depth. */
    hear(heard: ReadonlySet<CreatureId>) {
      for (const depth of depths)
        for (const [creature, channel] of water[depth].channels)
          glide(channel.gain, heard.has(creature) ? 1 : 0, 0.05);
    },

    /** Fades everything in or out, for pausing. */
    fade(on: boolean) {
      glide(master.gain, on ? level : 0, 0.05);
    },

    /** Fades out for good and lets go of everything, for when another mixer takes over. */
    close() {
      glide(master.gain, 0, 0.05);
      setTimeout(() => out.disconnect(), 200);
    },

    /**
     * Queues one note and returns when it really ends, which is sooner if the voice runs out.
     * `ended` is called once it has.
     */
    play(cue: Cue, sound: Sound, depth: Depth, ended?: () => void): number {
      const { note } = cue;
      const rate = playbackRate(note, sound.root);
      const start = Math.max(cue.start, context.currentTime);
      const end = Math.min(cue.end, start + sound.buffer.duration / rate);
      const length = end - start;
      const channel = water[depth].channels.get(note.creature);
      if (!channel || length <= 0) return start;

      const envelope = new GainNode(context, { gain: 0 });
      envelope.gain
        .setValueAtTime(0, start)
        .linearRampToValueAtTime(note.gain, start + Math.min(fadeIn, length / 4))
        .setValueAtTime(note.gain, end - Math.min(fadeOut, length / 2))
        .linearRampToValueAtTime(0, end);
      const source = new AudioBufferSourceNode(context, {
        buffer: sound.buffer,
        playbackRate: rate,
      });
      source.connect(envelope).connect(channel);
      source.addEventListener("ended", () => {
        // The channel lives as long as the page. A finished note must not stay on it.
        source.disconnect();
        envelope.disconnect();
        ended?.();
      });
      source.start(start);
      source.stop(end);
      return end;
    },
  };
}
