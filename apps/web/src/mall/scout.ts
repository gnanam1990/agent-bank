import { Group, Mesh, MeshStandardMaterial, Vector3, type Object3D } from "three";
import { easeInOut, easeOut, linear, type Timeline } from "./timeline";

// One Scout, rigged from the Blender export: a root, a head pivot, two arm pivots (rotation.z raises them: + for the
// +X arm, - for the -X arm) and the glowing ring under it that marks the plan's current agent.

/** Units a second when walking across the mall. */
const WALK_SPEED = 2.4;
const TURN_MS = 260;
const HOVER = 0.05;
/** Ring glow for a Scout that is in the mall but not the plan's agent. */
export const RING_DIM = 0.12;

export type ArmSide = "px" | "nx";

function standardMaterials(node: Object3D): MeshStandardMaterial[] {
  const found: MeshStandardMaterial[] = [];
  node.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const list: unknown[] = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of list) if (material instanceof MeshStandardMaterial) found.push(material);
  });
  return found;
}

function shortestTurn(from: number, to: number): number {
  const full = Math.PI * 2;
  const delta = ((((to - from) % full) + full * 1.5) % full) - Math.PI;
  return from + delta;
}

export class ScoutRig {
  /** Moves and turns the Scout; the model inside it hovers. */
  readonly mover = new Group();
  private readonly model: Object3D;
  private readonly head: Object3D | undefined;
  private readonly arms: Record<ArmSide, Object3D | undefined>;
  private readonly grips: Record<ArmSide, Object3D | undefined>;
  private readonly eyes: Object3D[];
  private readonly ring: MeshStandardMaterial[];
  private readonly ringBase: number[];
  private glow = 1;
  private readonly phase: number;

  constructor(
    model: Object3D,
    tag: "A" | "B",
    private readonly timeline: Timeline,
  ) {
    this.model = model;
    this.mover.add(model);
    this.head = model.getObjectByName(`${tag}_head_pivot`);
    this.arms = { px: model.getObjectByName(`${tag}_arm_px`), nx: model.getObjectByName(`${tag}_arm_nx`) };
    this.grips = { px: model.getObjectByName(`${tag}_grip_px`), nx: model.getObjectByName(`${tag}_grip_nx`) };
    this.eyes = [`${tag}_eye_l`, `${tag}_eye_r`].flatMap((name) => model.getObjectByName(name) ?? []);
    const ringNode = model.getObjectByName(`${tag}_ring`);
    this.ring = ringNode ? standardMaterials(ringNode) : [];
    this.ringBase = this.ring.map((m) => m.emissiveIntensity);
    this.phase = tag === "A" ? 0 : 1.7;
  }

  place(x: number, z: number, heading: number): void {
    this.mover.position.set(x, 0, z);
    this.mover.rotation.set(0, heading, 0);
  }

  /** Hover, sway and blink; driven by mall time so a pause freezes them too. */
  idle(nowMs: number): void {
    const s = nowMs / 1000 + this.phase;
    this.model.position.y = Math.sin(s * 2.1) * HOVER;
    if (this.head) this.head.rotation.z = Math.sin(s * 0.9) * 0.045;
    const blink = s % 4.3 < 0.12 ? 0.15 : 1;
    for (const eye of this.eyes) eye.scale.y = blink;
  }

  async turnTo(heading: number, ms = TURN_MS): Promise<void> {
    const from = this.mover.rotation.y;
    const to = shortestTurn(from, heading);
    await this.timeline.tween(ms, (t) => (this.mover.rotation.y = from + (to - from) * t));
  }

  async walkTo(x: number, z: number): Promise<void> {
    const start = this.mover.position.clone();
    const dx = x - start.x;
    const dz = z - start.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.01) return;
    await this.turnTo(Math.atan2(dx, dz));
    const ms = (distance / WALK_SPEED) * 1000;
    await this.timeline.tween(
      ms,
      (t) => {
        this.mover.position.set(start.x + dx * t, 0, start.z + dz * t);
        this.mover.rotation.x = Math.sin(t * Math.PI) * 0.12;
      },
      easeInOut,
    );
  }

  /** Raises an arm by the given degrees (0 hangs it down again). */
  async arm(side: ArmSide, degrees: number, ms = 300): Promise<void> {
    const pivot = this.arms[side];
    if (!pivot) return this.timeline.wait(ms);
    const from = pivot.rotation.z;
    const to = ((side === "px" ? 1 : -1) * degrees * Math.PI) / 180;
    await this.timeline.tween(ms, (t) => (pivot.rotation.z = from + (to - from) * t), easeOut);
  }

  async wave(times = 3): Promise<void> {
    await this.arm("px", 120, 260);
    for (let i = 0; i < times; i++) {
      await this.arm("px", 145, 180);
      await this.arm("px", 105, 180);
    }
    await this.arm("px", 0, 320);
  }

  /** Shakes the head: no. */
  async shake(): Promise<void> {
    const head = this.head;
    if (!head) return this.timeline.wait(700);
    await this.timeline.tween(700, (t) => (head.rotation.y = Math.sin(t * Math.PI * 4) * 0.45 * (1 - t)), linear);
  }

  /** Tilts the head up toward something overhead, holds, and looks back down. */
  async lookUp(holdMs: number): Promise<void> {
    const head = this.head;
    if (!head) return this.timeline.wait(holdMs);
    await this.timeline.tween(350, (t) => (head.rotation.x = -0.35 * t));
    await this.timeline.wait(holdMs);
    await this.timeline.tween(350, (t) => (head.rotation.x = -0.35 * (1 - t)));
  }

  /** A small hop of joy. */
  async hop(): Promise<void> {
    await this.timeline.tween(420, (t) => (this.mover.position.y = Math.sin(t * Math.PI) * 0.35), linear);
  }

  /** Drops the head (refused, revoked) or lifts it again. */
  async slump(isDown: boolean): Promise<void> {
    const head = this.head;
    if (!head) return this.timeline.wait(400);
    const from = head.rotation.x;
    const to = isDown ? 0.3 : 0;
    await this.timeline.tween(400, (t) => (head.rotation.x = from + (to - from) * t));
  }

  /** The ring's glow: 1 under the plan's agent, dim otherwise, 0 when revoked. Flares above 1 briefly. */
  async setGlow(level: number, ms = 600): Promise<void> {
    const from = this.glow;
    await this.timeline.tween(ms, (t) => this.applyGlow(from + (level - from) * t));
  }

  /** World position of a hand, for handing the coin over. */
  hand(side: ArmSide): Vector3 {
    const out = new Vector3();
    const grip = this.grips[side];
    if (grip) return grip.getWorldPosition(out);
    return this.mover.getWorldPosition(out).setY(0.4);
  }

  private applyGlow(level: number): void {
    this.glow = level;
    this.ring.forEach((material, i) => {
      material.emissiveIntensity = (this.ringBase[i] ?? 1) * Math.max(level, 0);
    });
  }
}
