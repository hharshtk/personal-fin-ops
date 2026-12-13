import { isLane, type Board, type BoardBase } from "@myfinancespace/core/import-progress";
import type { PayeeDecision } from "@myfinancespace/core/imports";
import { placeOf, type EngineView, type ImportProcess } from "./process";

/**
 * The board's motion: what moves on screen, kept apart from what happened
 * (`process.ts`), which it follows and never changes.
 *
 * - Lanes: the decision model's payees on their way keep a slot each, so a
 *   payee stays put while it is decided and shows its verdict briefly before
 *   the slot frees.
 * - Order: categories keep the place they first took, so counts tick up
 *   without the tiles jumping about.
 * - Pulses: a place flashes as rows land in it.
 * - Flights: when rows change place, a few of them (the real rows, never
 *   made up) fly from where they were to where they now are, using transforms
 *   and opacity only. They take off one after another at a steady, readable
 *   pace; a burst of hundreds flies as a handful with a count, and once the
 *   queue holds a couple of seconds' worth, further moves land at once. So
 *   the totals stay exact, the picture never trails the import by more than a
 *   few seconds, and the processing is never held back.
 * - In flight: rows that have taken off and not yet landed. A place's count
 *   leaves them out until they land, so it rises as they arrive; the strip
 *   at the top always shows the import as it stands.
 *
 * With reduced motion, nothing flies and nothing pulses.
 */

export interface LaneSlot {
  /** Stable for the slot's payee, for React keys. */
  id: number;
  name: string;
  rows: number;
  amount: number;
  state: "deciding" | "verdict";
  decision?: PayeeDecision;
}

export interface MotionSnapshot {
  lanes: (LaneSlot | null)[];
  /** Category buckets in the order they first took rows. */
  order: string[];
  /** Bumps each time rows land in a bucket (or lane), to replay its flash. */
  pulses: Record<string, number>;
  /** Rows on their way to a place (`placeOf`), not landed yet. */
  inFlight: Record<string, number>;
}

/** How long a payee's verdict stays in its lane. */
const VERDICT_MS = 2_000;
/** One flight, take-off to landing. */
const FLIGHT_MS = 1_500;
/** Between two take-offs, so rows leave one after another. */
const GAP_MS = 140;
/** The most take-offs waiting at once; past it, moves land without flying. */
const MAX_WAIT_MS = 2_400;
/** The most rows one move shows flying; the last carries a count of the rest. */
const PER_MOVE = 4;

interface Flight {
  from: DOMRect;
  to: string;
  label: string;
  amount?: number;
  /** Rows this token stands for: itself and the `more` it carries. */
  rows: number;
  more: number;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export class ImportMotion {
  private listeners = new Set<() => void>();
  private snapshot: MotionSnapshot = { lanes: [], order: [], pulses: {}, inFlight: {} };
  private root: HTMLElement | null = null;
  private engine: EngineView | undefined;
  private slotId = 0;
  private timers = new Set<number>();
  private unsubscribe: (() => void)[] = [];
  private format: (amount: number) => string = (n) => String(n);
  /** When the next row may take off (`performance.now()`). */
  private nextTakeOff = 0;
  /** Bumped whenever flights are dropped, so their landings are ignored. */
  private generation = 0;

  constructor(private process: ImportProcess) {
    this.snapshot = { ...this.snapshot, order: orderOf([], process.getSnapshot().board) };
  }

  /** Follow the process while the board is on screen; the returned function stops it (and can be followed by another `connect`). */
  connect(root: HTMLElement | null): () => void {
    this.root = root;
    this.unsubscribe.push(this.process.subscribe(() => this.onProcess()));
    this.unsubscribe.push(this.process.onBoard((prev, next, base) => this.onBoard(prev, next, base)));
    // Timers crawl in a hidden tab: land everything rather than hold counts back.
    const onVisibility = () => {
      if (document.visibilityState !== "visible") this.landAll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    this.unsubscribe.push(() => document.removeEventListener("visibilitychange", onVisibility));
    // Catch up with anything that happened while it wasn't following.
    this.set({ order: orderOf(this.snapshot.order, this.process.getSnapshot().board) });
    this.onProcess();
    return () => this.disconnect();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  /** How a flying row's amount is written (the user's number system). */
  setFormat(format: (amount: number) => string) {
    this.format = format;
  }

  private disconnect() {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    for (const t of this.timers) window.clearTimeout(t);
    this.timers.clear();
    this.root?.querySelector("[data-flight-layer]")?.replaceChildren();
    this.root = null;
    this.generation += 1;
    this.nextTakeOff = 0;
    // Verdicts waiting on a timer would stay: clear them, and let the next `connect` place the lanes again.
    const lanes = this.snapshot.lanes.some((s) => s?.state === "verdict") ? this.snapshot.lanes.map((s) => (s?.state === "verdict" ? null : s)) : this.snapshot.lanes;
    this.snapshot = { ...this.snapshot, lanes, inFlight: {} };
    this.engine = undefined;
  }

  /** Drop every flight and show every count as it stands. */
  private landAll() {
    this.generation += 1;
    this.nextTakeOff = 0;
    this.root?.querySelector("[data-flight-layer]")?.replaceChildren();
    if (Object.keys(this.snapshot.inFlight).length) this.set({ inFlight: {} });
  }

  private later(ms: number, run: () => void) {
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      run();
    }, ms);
    this.timers.add(t);
  }

  private set(next: Partial<MotionSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next };
    for (const l of this.listeners) l();
  }

  /* ───────────── Lanes ───────────── */

  private onProcess() {
    const engine = this.process.getSnapshot().engine;
    if (engine === this.engine) return;
    this.engine = engine;
    const running = engine.status === "running";
    const deciding = new Map(engine.deciding.map((d) => [d.name, d]));
    const lanes = [...this.snapshot.lanes];
    let changed = false;

    lanes.forEach((slot, i) => {
      if (!slot || slot.state !== "deciding") return;
      if (running && deciding.has(slot.name)) return;
      const decision = engine.byName[slot.name];
      changed = true;
      if (!decision) {
        lanes[i] = null;
        return;
      }
      const verdict: LaneSlot = { ...slot, state: "verdict", decision };
      lanes[i] = verdict;
      this.later(VERDICT_MS, () => {
        const now = [...this.snapshot.lanes];
        const at = now.findIndex((s) => s?.id === verdict.id);
        if (at < 0) return;
        now[at] = null;
        this.set({ lanes: now });
      });
    });

    if (running) {
      const placed = new Set(lanes.filter((s) => s?.state === "deciding").map((s) => s!.name));
      for (const [name, d] of deciding) {
        if (placed.has(name)) continue;
        const slot: LaneSlot = { id: ++this.slotId, name, rows: d.rows, amount: d.amount, state: "deciding" };
        const free = lanes.findIndex((s) => s === null);
        if (free >= 0) lanes[free] = slot;
        else lanes.push(slot);
        changed = true;
      }
      // As many slots as the engine has shown at once, so the lanes don't shrink between payees.
      while (lanes.length < Math.min(engine.parallel, 8)) {
        lanes.push(null);
        changed = true;
      }
    }
    if (engine.status === "standby" && lanes.length) {
      lanes.length = 0;
      changed = true;
    }
    if (changed) this.set({ lanes });
  }

  /* ───────────── Board changes: order, pulses, flights ───────────── */

  private onBoard(prev: Board, next: Board, base: BoardBase) {
    const order = orderOf(this.snapshot.order, next);
    if (order.length !== this.snapshot.order.length) this.set({ order });

    const flying = this.root && !reducedMotion() && document.visibilityState === "visible" ? this.fly(prev, next, base) : new Set<string>();

    // Places that gained rows with none flying there flash now; the others as each row lands.
    const before = new Map(prev.buckets.map((b) => [b.key, b.rows]));
    const gained = next.buckets.filter((b) => b.rows > (before.get(b.key) ?? 0) && !flying.has(b.key)).map((b) => b.key);
    if (next.counts.asked > prev.counts.asked && !flying.has("asked")) gained.push("asked");
    if (gained.length) this.pulse(gained);
  }

  private pulse(keys: string[]) {
    const pulses = { ...this.snapshot.pulses };
    for (const key of keys) pulses[key] = (pulses[key] ?? 0) + 1;
    this.set({ pulses });
  }

  /** Queue the rows that changed place to fly there; returns the pulse keys of the places they fly to. */
  private fly(prev: Board, next: Board, base: BoardBase): Set<string> {
    const root = this.root!;
    const flying = new Set<string>();
    const was = new Map(prev.rows.map((r) => [r.row, placeOf(r.phase, r.bucket)]));
    const items = new Map(base.items.map((i) => [i.row, i]));
    const groups = new Map<string, number[]>();
    for (const r of next.rows) {
      const from = was.get(r.row);
      const to = placeOf(r.phase, r.bucket);
      if (!from || from === to) continue;
      const key = `${from}\u0000${to}`;
      const rows = groups.get(key);
      if (rows) rows.push(r.row);
      else groups.set(key, [r.row]);
    }
    if (!groups.size) return flying;

    // Room for as many take-offs as fit the queue: one per move first, the biggest moves first, then more for the big ones.
    const now = performance.now();
    const waiting = Math.max(0, this.nextTakeOff - now);
    let room = Math.max(0, Math.floor((MAX_WAIT_MS - waiting) / GAP_MS));
    const moves = [...groups].sort((a, b) => b[1].length - a[1].length).map(([key, rows]) => ({ key, rows, shown: 0 }));
    for (let round = 0; round < PER_MOVE && room > 0; round++) {
      for (const move of moves) {
        if (room === 0) break;
        if (move.shown < Math.min(PER_MOVE, move.rows.length) && (round === 0 || move.shown > 0)) {
          move.shown += 1;
          room -= 1;
        }
      }
    }

    const dock = (place: string) => root.querySelector<HTMLElement>(`[data-dock="${CSS.escape(place)}"]`);
    const flights: Flight[] = [];
    for (const move of moves) {
      if (!move.shown) continue;
      const [from, to] = move.key.split("\u0000");
      const shown = move.rows.slice(0, move.shown);
      // Where the rows are now, measured before React moves them: rows on screen fly from where they are, the rest from their column.
      const rects = shown.map((row) => (root.querySelector<HTMLElement>(`[data-flight-row="${row}"]`) ?? dock(from))?.getBoundingClientRect());
      if (rects.some((rect) => !rect || (!rect.width && !rect.height))) continue;
      shown.forEach((row, i) => {
        const item = items.get(row);
        const more = i === shown.length - 1 ? move.rows.length - shown.length : 0;
        flights.push({ from: rects[i]!, to, label: item?.payee || item?.description || "Transaction", amount: item?.transaction?.amount ?? item?.amount, rows: 1 + more, more });
      });
    }
    if (!flights.length) return flying;

    const inFlight = { ...this.snapshot.inFlight };
    let at = Math.max(now, this.nextTakeOff);
    const generation = this.generation;
    for (const flight of flights) {
      inFlight[flight.to] = (inFlight[flight.to] ?? 0) + flight.rows;
      flying.add(pulseKey(flight.to));
      // After React has drawn the new board, so the flight lands where things now are.
      this.later(at - now, () => requestAnimationFrame(() => this.launch(flight, generation)));
      at += GAP_MS;
    }
    this.nextTakeOff = at;
    this.set({ inFlight });
    return flying;
  }

  private launch(flight: Flight, generation: number) {
    if (generation !== this.generation) return;
    const layer = this.root?.querySelector<HTMLElement>("[data-flight-layer]");
    const target = this.root?.querySelector<HTMLElement>(`[data-dock="${CSS.escape(flight.to)}"]`)?.getBoundingClientRect();
    if (!layer || !target || (!target.width && !target.height) || document.visibilityState !== "visible") {
      this.land(flight, generation);
      return;
    }
    const el = document.createElement("div");
    el.className = "flight-token";
    const name = document.createElement("span");
    name.className = "flight-token-name";
    name.textContent = flight.label;
    el.append(name);
    if (flight.amount !== undefined) {
      const amount = document.createElement("span");
      amount.className = `flight-token-amount${flight.amount > 0 ? " is-in" : ""}`;
      amount.textContent = this.format(flight.amount);
      el.append(amount);
    }
    if (flight.more > 0) {
      const more = document.createElement("span");
      more.className = "flight-token-more";
      more.textContent = `+${flight.more.toLocaleString("en-IN")}`;
      el.append(more);
    }
    layer.append(el);
    const { from } = flight;
    const x0 = from.left + Math.min(from.width, 200) / 2 - 80;
    const y0 = from.top + from.height / 2 - 12;
    const x1 = target.left + target.width / 2 - 80;
    const y1 = target.top + Math.min(target.height, 64) / 2 - 12;
    const lift = Math.min(48, Math.abs(x1 - x0) / 8);
    const at = (k: number, up = 0) => `translate3d(${x0 + (x1 - x0) * k}px, ${y0 + (y1 - y0) * k - up}px, 0)`;
    // Lift off, glide over in an arc (gathering speed, then easing in), and settle into the place.
    const animation = el.animate(
      [
        { transform: `${at(0)} scale(0.94)`, opacity: 0, easing: "ease-out" },
        { transform: `${at(0, 6)} scale(1)`, opacity: 1, offset: 0.1, easing: "cubic-bezier(0.45, 0, 0.9, 0.6)" },
        { transform: `${at(0.5, lift)} scale(1)`, opacity: 1, offset: 0.48, easing: "cubic-bezier(0.1, 0.4, 0.55, 1)" },
        { transform: `${at(1)} scale(1)`, opacity: 1, offset: 0.86, easing: "ease-in" },
        { transform: `${at(1)} scale(0.86)`, opacity: 0 },
      ],
      { duration: FLIGHT_MS, easing: "linear", fill: "both" },
    );
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.remove();
      this.land(flight, generation);
    };
    animation.onfinish = finish;
    animation.oncancel = finish;
  }

  private land(flight: Flight, generation: number) {
    if (generation !== this.generation) return;
    const inFlight = { ...this.snapshot.inFlight };
    const left = (inFlight[flight.to] ?? 0) - flight.rows;
    if (left > 0) inFlight[flight.to] = left;
    else delete inFlight[flight.to];
    const key = pulseKey(flight.to);
    this.set({ inFlight, pulses: { ...this.snapshot.pulses, [key]: (this.snapshot.pulses[key] ?? 0) + 1 } });
  }
}

/** The key a place flashes under: a category's id, or the lane's own key. */
function pulseKey(place: string): string {
  return place.startsWith("bucket:") ? place.slice("bucket:".length) : place;
}

/** Category buckets in the order they first took rows; new ones go last. */
function orderOf(order: string[], board: Board): string[] {
  const known = new Set(order);
  const fresh = board.buckets.filter((b) => !isLane(b.key) && b.rows > 0 && !known.has(b.key)).map((b) => b.key);
  return fresh.length ? [...order, ...fresh] : order;
}
