import { arrange } from "../song/arrange";
import { defaultSong } from "../song/songs";
import { type Arrangement, type CreatureId, creatures, type Depth, depths } from "../song/types";
import { createMixer, type Ear } from "./mixer";
import { type Cue, createPlayhead } from "./schedule";
import { loadSounds, type Sounds } from "./sounds";

/** Notes are queued this many seconds ahead, so a new arrangement is heard well within one beat. */
const ahead = 0.15;
/** A hidden page may be woken only once a second, and nobody is moving anyone on it. */
const aheadWhenHidden = 1.5;
/** How often to look for notes to queue. The timer only wakes us up. The audio clock keeps time. */
const wakeEvery = 25;
/** From starting a loop to its first beat. */
const breath = 0.1;

export interface QueuedNote extends Cue {
  depth: Depth;
}

/**
 * Plays an arrangement forever. Several things can stop it at any moment: a pause, a failed load,
 * a hidden page, a phone call. So every event only records what is wanted and then calls `settle`,
 * which brings the sound in line with that from whatever state it is in.
 */
export function createPlayer(
  first: Arrangement,
  firstSongId = defaultSong.id,
  onProgress?: (done: number, total: number) => void,
) {
  let arrangement = first;
  let songId = firstSongId;
  let song = arrange(first, songId);
  let ear: Ear = "everything";
  let heard: ReadonlySet<CreatureId> = new Set(creatures);

  let wanted = false;
  /** Goes up with every request, so a slow one can tell that it has been overtaken. */
  let request = 0;
  let sounds: Sounds | undefined;
  let live: { context: AudioContext; mixer: ReturnType<typeof createMixer> } | undefined;
  /** Walks the loop that is playing or paused. A new loop gets a new one. */
  let playhead: ReturnType<typeof createPlayhead> | undefined;
  let queued: QueuedNote[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  /** Stops the sound once a pause has faded out. */
  let stopping: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;

  let loading: Promise<Sounds> | undefined;
  const load = () => {
    loading ??= loadSounds(onProgress).catch((error: unknown) => {
      loading = undefined; // The next tap tries again.
      throw error;
    });
    return loading;
  };

  const running = () => live?.context.state === "running";
  const playing = () => wanted && playhead !== undefined && running();

  /** Who can be heard at this moment, as it leaves the speaker. */
  function sounding(): Set<CreatureId> {
    if (!live || !playing()) return new Set();
    const { currentTime, outputLatency } = live.context;
    const now = currentTime - (outputLatency || 0); // Some browsers don't report it.
    const singing = queued.filter((cue) => cue.start <= now && now < cue.end);
    return new Set(singing.map((cue) => cue.note.creature).filter((c) => heard.has(c)));
  }

  // Whoever is watching is told only when something they could show has changed.
  const watchers: (() => void)[] = [];
  const state = () => [playing(), ...sounding()].join();
  let shown = state();
  function look() {
    const now = state();
    if (now !== shown) {
      shown = now;
      for (const tell of watchers) tell();
    }
    frame = wanted && running() ? requestAnimationFrame(look) : undefined;
  }

  function queue() {
    if (!live || !sounds || !playhead) return;
    const now = live.context.currentTime;
    // Kept a second past their end, because Bluetooth can be that far behind the clock.
    queued = queued.filter((cue) => cue.end > now - 1);
    for (const cue of playhead(song, now, document.hidden ? aheadWhenHidden : ahead)) {
      const sound = sounds.get(cue.note.sound);
      const depth = depths.find((d) => arrangement[d].includes(cue.note.creature));
      if (!sound || !depth) throw new Error(`Cannot play ${cue.note.sound}`);
      queued.push({ ...cue, depth, end: live.mixer.play(cue, sound, depth) });
    }
  }

  /** Lets go of the loop and everything ringing, so another song starts from its top on a new mixer. */
  function clear() {
    if (!live) return;
    live.mixer.close();
    live.mixer = createMixer(live.context);
    playhead = undefined;
    queued = [];
  }

  function settle() {
    if (live && wanted && !running() && live.context.state !== "closed" && !document.hidden)
      live.context.resume().catch(() => {}); // Refused until a tap, which settles again.

    // A loop that would start on a hidden page waits until someone can see it.
    if (
      live &&
      live.context.state !== "closed" &&
      sounds &&
      wanted &&
      !playhead &&
      !document.hidden
    ) {
      live.mixer.listenFrom(ear);
      live.mixer.hear(heard);
      playhead = createPlayhead(live.context.currentTime + breath);
    }
    if (playing()) {
      queue(); // At once, so the first beat can't be missed and a hidden page is covered.
      timer ??= setInterval(queue, wakeEvery);
    } else {
      clearInterval(timer);
      timer = undefined;
    }
    if (frame !== undefined) cancelAnimationFrame(frame);
    look();
  }
  document.addEventListener("visibilitychange", settle);
  document.addEventListener("click", settle);
  window.addEventListener("pageshow", settle);
  navigator.mediaDevices?.addEventListener?.("devicechange", settle);

  /** Call straight from a tap: phones only allow sound that starts inside one. */
  function ask() {
    if (typeof AudioContext !== "function")
      throw new Error("Web Audio is not supported by this browser");
    wanted = true;
    request++;
    clearTimeout(stopping);
    // Lets an iPhone play while its silent switch is on.
    if ("audioSession" in navigator) (navigator.audioSession as { type: string }).type = "playback";
    if (!live || live.context.state === "closed") {
      if (live) {
        playhead = undefined;
        queued = [];
      }
      const context = new AudioContext();
      live = { context, mixer: createMixer(context) };
      context.addEventListener("statechange", settle);
    }
    return { mine: request, live };
  }

  /** Silence. The loop keeps its place. */
  function rest() {
    wanted = false;
    request++;
    live?.mixer.fade(false);
    // Let the fade finish, or stopping would click. A newer pause has its own fade to wait for.
    clearTimeout(stopping);
    stopping = setTimeout(() => live?.context.suspend().catch(() => {}), 100);
    settle();
  }

  /** The sounds, or nothing if something else was asked for while they loaded. */
  async function ready(mine: number) {
    try {
      sounds = await load();
    } catch (error) {
      if (mine !== request) return;
      rest();
      throw error;
    }
    return mine === request ? sounds : undefined;
  }

  return {
    playing,
    sounding,
    /** Whether the voices are already synthesized and ready to play. */
    loaded: () => sounds !== undefined,
    /** Begins preparing the voices in the background after the page has painted. */
    preload() {
      load()
        .then((loaded) => {
          sounds = loaded;
        })
        .catch(() => {});
    },
    /** The notes queued, sounding or just finished. */
    queued: (): readonly QueuedNote[] => queued,
    /** Calls back whenever `playing` or `sounding` would answer differently. */
    watch(tell: () => void) {
      watchers.push(tell);
      tell();
    },

    /** Starts the loop, or goes on from where it was paused. */
    async dive() {
      const { mine, live } = ask();
      live.mixer.fade(true);
      settle();
      if (await ready(mine)) settle();
    },

    pause: rest,

    /**
     * Takes over from the next unqueued note. The loop keeps its place and ringing notes ring on.
     * Another song always starts from its top. Without an id the current song goes on.
     */
    rearrange(next: Arrangement, nextId = songId) {
      song = arrange(next, nextId); // First, because an unknown id throws and must change nothing.
      arrangement = next;
      const isAnother = nextId !== songId;
      songId = nextId;
      if (!isAnother || !playhead) return;
      clear();
      settle();
    },

    listenFrom(next: Ear) {
      ear = next;
      live?.mixer.listenFrom(ear);
    },

    hear(next: ReadonlySet<CreatureId>) {
      heard = next;
      live?.mixer.hear(heard);
    },
  };
}
