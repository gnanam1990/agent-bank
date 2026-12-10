import { Vector3 } from "three";
import { popFor, type Actor, type ActorBeat, type MallBeat, type Stage } from "../lib/mallScript";
import type { MallLabels } from "./labels";
import { SPOTS, type MallProps } from "./props";
import { RING_DIM, type ScoutRig } from "./scout";
import { HERO_SHOP, shopFor, type ShopSite } from "./shops";
import type { Timeline } from "./timeline";

// What each beat looks like in the mall. Every step is awaited on mall time, so a beat can be paused mid-move.

export interface Home {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
}

export interface Stagehands {
  readonly scouts: Partial<Record<Actor, ScoutRig>>;
  readonly homes: Partial<Record<Actor, Home>>;
  readonly props: MallProps;
  readonly labels: MallLabels;
  readonly timeline: Timeline;
}

const FACE_SHOP = Math.PI / 2;
const DEG = Math.PI / 180;
const REVOKED_LIGHTS = 0.3;
/** How far above a Scout's feet its pop-up starts. */
const OVERHEAD = 1.9;

function overhead(scout: ScoutRig): Vector3 {
  return scout.mover.getWorldPosition(new Vector3()).setY(OVERHEAD);
}

/** Floats the beat's amount or verdict up from a spot; nothing for beats that move no money. */
function popAt(beat: MallBeat, at: Vector3, hands: Stagehands): Promise<void> {
  const pop = popFor(beat);
  return pop ? hands.labels.pop(pop.text, pop.tone, at) : Promise.resolve();
}

/** Where each Scout rests: side by side for a plan, the only one in the middle on a public page. */
export function homesFor(cast: readonly Actor[]): Partial<Record<Actor, Home>> {
  if (cast.length === 1 && cast[0]) return { [cast[0]]: { x: 0.2, z: 0.4, heading: 0 } };
  // Left of the shop front as the camera sees it, so a Scout at the shop is never hidden behind the other one.
  return { a: { x: -1.9, z: 1.0, heading: 10 * DEG }, b: { x: -0.2, z: 0.2, heading: -10 * DEG } };
}

/** Walks to a spot by the shop, by way of the lane behind the resting Scouts. */
async function goToShop(scout: ScoutRig, spot: { readonly x: number; readonly z: number }): Promise<void> {
  await scout.walkTo(SPOTS.lane.x, SPOTS.lane.z);
  await scout.walkTo(spot.x, spot.z);
}

async function goHome(scout: ScoutRig, home: Home | undefined): Promise<void> {
  if (!home) return;
  await scout.walkTo(SPOTS.lane.x, SPOTS.lane.z);
  await scout.walkTo(home.x, home.z);
  await scout.turnTo(home.heading);
}

async function walkHome(scout: ScoutRig, home: Home | undefined): Promise<void> {
  if (!home) return;
  await scout.walkTo(home.x, home.z);
  await scout.turnTo(home.heading);
}

async function arrive(scout: ScoutRig, home: Home | undefined, hands: Stagehands): Promise<void> {
  await scout.setGlow(0, 1);
  scout.place(SPOTS.corridor.x, SPOTS.corridor.z, Math.PI);
  await walkHome(scout, home);
  await Promise.all([scout.setGlow(1.8, 500), scout.hop()]);
  await Promise.all([scout.setGlow(1, 600), scout.wave(2)]);
  await hands.timeline.wait(200);
}

/** Walks to the shop of the stock bought (the hero shop when the mall has none for it) and pays at the counter. */
async function buy(scout: ScoutRig, home: Home | undefined, hands: Stagehands, beat: ActorBeat): Promise<void> {
  const own = beat.fill ? shopFor(beat.fill.symbol) : null;
  const shop = own ?? HERO_SHOP;
  const inside = new Vector3(shop.inside.x, shop.inside.y, shop.inside.z);
  await goToShop(scout, shop.stand);
  await scout.turnTo(shop.face);
  await scout.arm("px", 70, 280);
  await hands.props.flyCoin(scout.hand("px"), inside, 800, 0.6);
  if (own) hands.labels.countBuy(own);
  // The shares float out of the shop's opening, clear of the amount over the Scout.
  const doorway = new Vector3(shop.stand.x + (shop.inside.x - shop.stand.x) * 0.6, 1.5, shop.stand.z - 0.4);
  const gain = beat.fill ? hands.labels.pop(`+${beat.fill.display} ${beat.fill.symbol}`, "gain", doorway) : Promise.resolve();
  await Promise.all([hands.props.flashShop(shop), scout.hop(), scout.arm("px", 0, 400), popAt(beat, overhead(scout), hands), gain]);
  await goHome(scout, home);
}

async function refused(scout: ScoutRig, home: Home | undefined, hands: Stagehands, beat: ActorBeat): Promise<void> {
  await Promise.all([goToShop(scout, SPOTS.gateStop), hands.props.closeGate()]);
  await scout.turnTo(FACE_SHOP);
  const gate = new Vector3(SPOTS.gate.x, OVERHEAD, SPOTS.gate.z);
  await Promise.all([hands.props.flashGate(), scout.shake(), popAt(beat, gate, hands)]);
  await scout.slump(true);
  await Promise.all([goHome(scout, home), hands.props.openGate()]);
  await scout.slump(false);
}

async function skipped(scout: ScoutRig, home: Home | undefined, hands: Stagehands, beat: ActorBeat): Promise<void> {
  await goToShop(scout, SPOTS.stale);
  await scout.turnTo(FACE_SHOP);
  await hands.props.showStaleSign();
  await Promise.all([scout.lookUp(1600), popAt(beat, overhead(scout), hands)]);
  await Promise.all([hands.props.hideStaleSign(), goHome(scout, home)]);
}

async function handover(from: ScoutRig | undefined, to: ScoutRig | undefined, hands: Stagehands): Promise<void> {
  if (!from || !to || from === to) {
    await to?.setGlow(1.8, 400);
    await to?.setGlow(1, 600);
    return;
  }
  await Promise.all([from.arm("px", 55, 320), to.arm("nx", 80, 420)]);
  await hands.props.flyCoin(from.hand("px"), to.hand("nx"), 1000, 1.0);
  await Promise.all([from.setGlow(RING_DIM, 700), to.setGlow(1.9, 500), from.arm("px", 0, 400), to.arm("nx", 0, 400)]);
  await Promise.all([to.setGlow(1, 700), to.wave(2)]);
}

async function revoked(scouts: readonly ScoutRig[], hands: Stagehands): Promise<void> {
  await Promise.all([
    ...scouts.map((s) => s.setGlow(0, 900)),
    ...scouts.map((s) => s.slump(true)),
    hands.props.setHouseLights(REVOKED_LIGHTS, 1800),
  ]);
  await hands.timeline.wait(500);
}

/** Acts one beat out with the Scouts and set pieces in the mall. */
export async function performBeat(beat: MallBeat, hands: Stagehands): Promise<void> {
  if (beat.kind === "handover") return handover(hands.scouts[beat.from], hands.scouts[beat.to], hands);
  const scout = hands.scouts[beat.actor];
  if (!scout) return hands.timeline.wait(600);
  const home = hands.homes[beat.actor];
  switch (beat.kind) {
    case "arrive":
      return arrive(scout, home, hands);
    case "buy":
      return buy(scout, home, hands, beat);
    case "refused":
      return refused(scout, home, hands, beat);
    case "skipped":
      return skipped(scout, home, hands, beat);
    case "revoked":
      return revoked(Object.values(hands.scouts).filter((s): s is ScoutRig => s !== undefined), hands);
  }
}

/** How many of these beats bought at each shop the mall has. */
export function buysByShop(beats: readonly MallBeat[]): Map<ShopSite, number> {
  const counts = new Map<ShopSite, number>();
  for (const beat of beats) {
    const shop = beat.kind === "buy" && beat.fill ? shopFor(beat.fill.symbol) : null;
    if (shop) counts.set(shop, (counts.get(shop) ?? 0) + 1);
  }
  return counts;
}

/** Sets the glow and the lights to where the plan stands. */
export async function applyStage(stage: Stage, hands: Stagehands, ms = 500): Promise<void> {
  const moves: Promise<void>[] = [hands.props.setHouseLights(stage.revoked ? REVOKED_LIGHTS : 1, ms)];
  for (const [actor, scout] of Object.entries(hands.scouts) as [Actor, ScoutRig | undefined][]) {
    if (!scout) continue;
    const level = stage.revoked ? 0 : actor === stage.holder ? 1 : RING_DIM;
    moves.push(scout.setGlow(level, ms), scout.slump(stage.revoked));
  }
  await Promise.all(moves);
}
