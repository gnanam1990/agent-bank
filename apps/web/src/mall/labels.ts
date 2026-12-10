import { CanvasTexture, Group, SRGBColorSpace, Sprite, SpriteMaterial, type Vector3 } from "three";
import type { Tone } from "../lib/mallScript";
import type { ShopSite } from "./shops";
import { easeOut, linear, type Timeline } from "./timeline";

// Words that float in the mall: the amount over a Scout as a buy lands ("−12.00 USDC"), "Refused" at the gate, the
// shares a shop hands over ("+0.0295 TSLAc"), and a running buy count over each shop that has sold something.

export type LabelTone = Tone | "gain";

const INK: Record<LabelTone, { readonly text: string; readonly edge: string }> = {
  spent: { text: "#FF8A95", edge: "#FF5A6A" },
  refused: { text: "#FFFFFF", edge: "#FF3B4E" },
  held: { text: "#FFD08A", edge: "#FFB020" },
  gain: { text: "#7FF0B0", edge: "#2BD47D" },
  plan: { text: "#CFE0FF", edge: "#7FB2FF" },
  revoked: { text: "#CFE0FF", edge: "#7FB2FF" },
};

const FONT = "600 44px system-ui, sans-serif";
/** Canvas pixels per mall unit: pop-ups read larger than the shops' standing badges. */
const POP_PX_PER_UNIT = 150;
const BADGE_PX_PER_UNIT = 200;
const RISE = 0.9;
const POP_MS = 1500;

function textWidth(text: string): number {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * 24;
  ctx.font = FONT;
  return ctx.measureText(text).width;
}

function pill(text: string, tone: LabelTone): CanvasTexture {
  const canvas = document.createElement("canvas");
  const width = Math.ceil(textWidth(text) + 56);
  canvas.width = width;
  canvas.height = 80;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const ink = INK[tone];
    ctx.fillStyle = tone === "refused" ? ink.edge : "rgba(6, 11, 28, 0.96)";
    ctx.strokeStyle = ink.edge;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(4, 4, width - 8, 72, 36);
    ctx.fill();
    ctx.stroke();
    ctx.font = FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = ink.text;
    ctx.fillText(text, width / 2, 42);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** A pop-up is drawn over everything so nothing hides it; a badge sits in the mall, behind what stands in front. */
function sprite(text: string, tone: LabelTone, kind: "pop" | "badge"): Sprite {
  const map = pill(text, tone);
  const material = new SpriteMaterial({ map, transparent: true, toneMapped: false, depthWrite: false, depthTest: kind === "badge" });
  const label = new Sprite(material);
  const image = map.image as HTMLCanvasElement;
  const perUnit = kind === "pop" ? POP_PX_PER_UNIT : BADGE_PX_PER_UNIT;
  label.scale.set(image.width / perUnit, image.height / perUnit, 1);
  label.renderOrder = kind === "pop" ? 20 : 10;
  return label;
}

function release(label: Sprite): void {
  label.material.map?.dispose();
  label.material.dispose();
}

export class MallLabels {
  readonly root = new Group();
  private readonly badges = new Map<string, { readonly sprite: Sprite; readonly count: number }>();

  constructor(private readonly timeline: Timeline) {}

  /** Floats a word or an amount up from a spot, then fades it out. */
  async pop(text: string, tone: LabelTone, at: Vector3): Promise<void> {
    const label = sprite(text, tone, "pop");
    label.position.copy(at);
    this.root.add(label);
    const y = at.y;
    await this.timeline.tween(
      POP_MS,
      (t) => {
        label.position.y = y + RISE * easeOut(t);
        label.material.opacity = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      },
      linear,
    );
    this.root.remove(label);
    release(label);
  }

  /** One more buy at a shop: its badge counts up. */
  countBuy(shop: ShopSite): void {
    this.showBadge(shop, (this.badges.get(shop.tag)?.count ?? 0) + 1);
  }

  /** Replaces every badge with these counts: the buys the ledger already lists. */
  setCounts(counts: ReadonlyMap<ShopSite, number>): void {
    for (const tag of [...this.badges.keys()]) this.dropBadge(tag);
    for (const [shop, count] of counts) if (count > 0) this.showBadge(shop, count);
  }

  private showBadge(shop: ShopSite, count: number): void {
    this.dropBadge(shop.tag);
    const badge = sprite(`${shop.symbol} · ${count} ${count === 1 ? "buy" : "buys"}`, "gain", "badge");
    badge.position.set(shop.badge.x, shop.badge.y, shop.badge.z);
    this.root.add(badge);
    this.badges.set(shop.tag, { sprite: badge, count });
  }

  private dropBadge(tag: string): void {
    const badge = this.badges.get(tag);
    if (!badge) return;
    this.root.remove(badge.sprite);
    release(badge.sprite);
    this.badges.delete(tag);
  }

  dispose(): void {
    for (const child of [...this.root.children]) if (child instanceof Sprite) release(child);
    this.root.clear();
    this.badges.clear();
  }
}
