import type { Ear } from "../audio/mixer";
import { createPlayer } from "../audio/player";
import { defaultSong, songById, songs } from "../song/songs";
import { type CreatureId, creatures } from "../song/types";
import {
  atHome,
  fromHash,
  type Spots,
  shuffle,
  spotsPerDepth,
  swap,
  toArrangement,
  toHash,
} from "./spots";
import { describePairs, nameOf } from "./words";

const howTo = "Drag a creature, or choose one and then a spot. Arrow keys move between spots.";

export function find<T extends Element>(
  selector: string,
  type: { new (): T },
  within: ParentNode = document,
) {
  const element = within.querySelector(selector);
  if (!(element instanceof type)) throw new Error(`The page has no ${selector}`);
  return element;
}

const loadingPrefix = "Preparing voices";
export const heldBack = "The browser is holding the sound back. Tap to try again.";
/** Sound can take a moment to start after it has loaded. Longer than this and something is wrong. */
export const patience = 1000;

const dive = find("#dive", HTMLButtonElement);
const status = find("#status", HTMLElement);
const say = (words: string) => {
  status.textContent = words;
};

const initialLink = fromHash(location.hash);
let spots: Spots = initialLink?.spots ?? atHome;
let song = initialLink ? songById(initialLink.songId) : defaultSong;
let picked: number | null = null;
let wasPlaying = false;
let waitingForSound = false;
let waitTimer: ReturnType<typeof setTimeout> | undefined;
const muted = new Set<CreatureId>();
const solo = new Set<CreatureId>();

export const player = createPlayer(toArrangement(spots), song.id, (done, total) => {
  if (waitingForSound && !player.playing()) {
    say(done < total ? `${loadingPrefix} (${done}/${total})…` : `${loadingPrefix}…`);
  }
});
// For the browser test, and for a look at the queue from the console.
Object.assign(window, { bench: player });

dive.addEventListener("click", async () => {
  clearTimeout(waitTimer);
  if (player.playing()) {
    waitingForSound = false;
    return player.pause();
  }
  waitingForSound = true;
  say(`${loadingPrefix}…`);
  try {
    await player.dive();
    clearTimeout(waitTimer);
    waitTimer = setTimeout(() => {
      if (waitingForSound && !player.playing() && status.textContent?.startsWith(loadingPrefix)) {
        say(heldBack);
      }
    }, patience);
  } catch (error) {
    waitingForSound = false;
    say(`No sound yet: ${error instanceof Error ? error.message : error}. Tap Dive to try again.`);
  }
});

// Spots. The buttons stay put and only what they hold changes, so focus is never lost.

const rows = [...document.querySelectorAll<HTMLElement>(".row")];
const buttons = rows.flatMap((row) =>
  Array.from({ length: spotsPerDepth }, () => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "spot";
    button.innerHTML = `<span class="token"><i class="lamp" aria-hidden="true"></i><span class="name"></span></span>`;
    find(".spots", HTMLElement, row).append(button);
    return button;
  }),
);
const depthOf = (spot: number) => rows[Math.floor(spot / spotsPerDepth)]?.dataset.depth ?? "";
const placeOf = (spot: number) => `${depthOf(spot)} spot ${(spot % spotsPerDepth) + 1}`;

const isHeard = (creature: CreatureId) => (solo.size ? solo.has(creature) : !muted.has(creature));

function show() {
  for (const [i, button] of buttons.entries()) {
    const creature = spots[i] ?? null;
    const silent = creature !== null && !isHeard(creature);
    find(".name", HTMLElement, button).textContent = creature ? nameOf(creature) : "";
    button.classList.toggle("empty", !creature);
    button.classList.toggle("silent", silent);
    button.setAttribute("aria-pressed", String(picked === i));
    button.setAttribute(
      "aria-label",
      `${creature ? nameOf(creature) : "Empty"}, ${placeOf(i)}${silent ? ", silent" : ""}`,
    );
  }

  const pairs = describePairs(toArrangement(spots), song.id).map(({ left, right, words }) => {
    const item = document.createElement("li");
    const who = document.createElement("strong");
    who.textContent = `${nameOf(left)} + ${nameOf(right)}`;
    item.append(who, words);
    return item;
  });
  if (!pairs.length) {
    const nobody = document.createElement("li");
    nobody.textContent = "Nobody is touching.";
    pairs.push(nobody);
  }
  find("#pairs", HTMLElement).replaceChildren(...pairs);
  light();
}

function syncSongRadio() {
  for (const input of document.querySelectorAll<HTMLInputElement>("#songs input[name='song']")) {
    input.checked = input.value === song.id;
  }
}

function settle(next: Spots, nextSongId = song.id) {
  spots = next;
  song = songById(nextSongId);
  picked = null;
  syncSongRadio();
  history.replaceState(null, "", toHash(spots, song.id));
  player.rearrange(toArrangement(spots), song.id);
  show();
}

function move(from: number, to: number) {
  const [mover, other] = [spots[from], spots[to]];
  if (!mover || from === to) return;
  settle(swap(spots, from, to));
  say(
    other
      ? `${nameOf(mover)} and ${nameOf(other)} swapped places.`
      : `${nameOf(mover)} moved to ${placeOf(to)}.`,
  );
}

function putDown() {
  picked = null;
  say(howTo);
  show();
}

function choose(spot: number) {
  if (picked === spot) return putDown();
  if (picked !== null) return move(picked, spot);
  const creature = spots[spot];
  if (!creature) return;
  picked = spot;
  say(`${nameOf(creature)} is picked up. Choose a spot, or press Escape.`);
  show();
}

const steps: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -spotsPerDepth,
  ArrowDown: spotsPerDepth,
};

for (const [i, button] of buttons.entries()) {
  let from: { x: number; y: number; pointer: number } | null = null;
  let dragging = false;
  let over: HTMLButtonElement | null = null;

  const aim = (next: HTMLButtonElement | null) => {
    over?.classList.remove("over");
    next?.classList.add("over");
    over = next;
  };
  const letGo = () => {
    from = null;
    aim(null);
    button.classList.remove("dragging");
    button.style.removeProperty("--drag");
    // A click follows the drop at once. It must not count as choosing the spot.
    setTimeout(() => {
      dragging = false;
    });
  };

  button.addEventListener("click", () => {
    if (!dragging) choose(i);
  });
  button.addEventListener("keydown", (event) => {
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const sideways = Math.abs(step) === 1;
    if (!sideways || depthOf(i) === depthOf(i + step)) buttons[i + step]?.focus();
  });

  button.addEventListener("pointerdown", (event) => {
    if (from || event.button !== 0 || !spots[i]) return;
    from = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
    // From here on every move and the release come to this spot, wherever they happen.
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener("pointermove", (event) => {
    if (event.pointerId !== from?.pointer) return;
    const [x, y] = [event.clientX - from.x, event.clientY - from.y];
    if (!dragging) {
      if (Math.hypot(x, y) < 8) return; // Still a tap.
      dragging = true;
      button.classList.add("dragging");
      if (picked !== null) putDown();
    }
    button.style.setProperty("--drag", `${x}px ${y}px`);
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest(".spot");
    aim(buttons.find((b) => b === under && b !== button) ?? null);
  });
  button.addEventListener("pointerup", (event) => {
    if (event.pointerId !== from?.pointer) return;
    const target = over ? buttons.indexOf(over) : -1;
    const dropped = dragging && target >= 0;
    letGo();
    if (dropped) move(i, target);
  });
  // Also when the press is cancelled or taken away. After a normal release it changes nothing.
  button.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId !== from?.pointer) return;
    letGo();
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && picked !== null) putDown();
});
find("#shuffle", HTMLButtonElement).addEventListener("click", () => {
  settle(shuffle(Math.random));
  say("Shuffled.");
});
window.addEventListener("hashchange", () => {
  const linked = fromHash(location.hash);
  if (linked) {
    settle(linked.spots, linked.songId);
    say("Loaded arrangement from link.");
  } else {
    picked = null;
    show();
    say("That link was not a whole arrangement, so the bench stayed as it was.");
  }
});

// Voices.

function voiceButton(creature: CreatureId, label: string, group: Set<CreatureId>) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.setAttribute("aria-label", `${label} ${nameOf(creature)}`);
  button.setAttribute("aria-pressed", "false");
  button.addEventListener("click", () => {
    if (!group.delete(creature)) group.add(creature);
    button.setAttribute("aria-pressed", String(group.has(creature)));
    player.hear(new Set(creatures.filter(isHeard)));
    show();
  });
  return button;
}
find("#voices", HTMLElement).append(
  ...creatures.map((creature) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = nameOf(creature);
    item.append(name, voiceButton(creature, "Mute", muted), voiceButton(creature, "Solo", solo));
    return item;
  }),
);

// Listening depth.

const ears: Record<string, Ear> = { shore: "shore", harbor: "harbor", everything: "everything" };
function listen() {
  const ear = ears[find("#ears input:checked", HTMLInputElement).value] ?? "everything";
  player.listenFrom(ear);
  for (const row of rows) {
    const clear = ear === "everything" || row.dataset.depth === ear;
    row.classList.toggle("muffled", !clear);
    find(".ear", HTMLElement, row).textContent = clear ? "" : "muffled";
  }
}
find("#ears", HTMLElement).addEventListener("change", listen);

// Songs. With only one there is nothing to choose, and the empty switch stays out of sight.

const songSwitch = find("#songs", HTMLElement);
if (songs.length > 1) {
  const title = document.createElement("span");
  title.id = "songs-name";
  title.textContent = "Song";
  const choices = document.createElement("div");
  choices.append(
    ...songs.map(({ id, name }) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      Object.assign(input, { type: "radio", name: "song", value: id, checked: id === song.id });
      label.append(input, name);
      return label;
    }),
  );
  songSwitch.append(title, choices);
}
songSwitch.addEventListener("change", () => {
  song = songById(find("#songs input:checked", HTMLInputElement).value);
  history.replaceState(null, "", toHash(spots, song.id));
  player.rearrange(toArrangement(spots), song.id);
  show();
});

function light() {
  const playing = player.playing();
  if (playing) {
    waitingForSound = false;
    clearTimeout(waitTimer);
  }
  dive.textContent = playing ? "Pause" : "Dive";
  dive.classList.toggle("playing", playing);
  // Said out loud too, whether it was a tap or a phone call.
  if (playing !== wasPlaying)
    say(playing ? `Playing.${picked === null ? ` ${howTo}` : ""}` : "Paused.");
  wasPlaying = playing;
  const sounding = player.sounding();
  for (const [i, button] of buttons.entries()) {
    const creature = spots[i];
    button.classList.toggle("lit", Boolean(creature && sounding.has(creature)));
  }
}

const badLink = location.hash.length > 1 && !initialLink;
say(badLink ? "That link was not a whole arrangement, so everyone is at home." : howTo);
listen();
show();
player.watch(light);
// Render the full bench first, then synthesize voices incrementally in the background.
requestAnimationFrame(() => player.preload());
