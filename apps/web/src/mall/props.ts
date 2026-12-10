import {
  BoxGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Plane,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
  type Light,
  type Object3D,
} from "three";
import { HERO_SHOP, MALL_STOCKS, shopFor, type ShopSite } from "./shops";
import { easeOut, linear, type Timeline } from "./timeline";

// The mall's moving set pieces: the red gate that stops a refused spend, the "market data stale" sign, the coin that
// changes hands, the shop that lights up on a buy, the ticker tape, and the house lights a revoke turns down.

/** Where things stand, in glTF/three.js units (Y up; the corridor runs toward -Z). */
export const SPOTS = {
  /** Behind the resting Scouts: the way to and from the shop, so one never walks through the other. */
  lane: { x: 0.5, z: -1.6 },
  gate: { x: 2.6, z: -2.6 },
  gateStop: { x: 1.85, z: -2.6 },
  stale: { x: 2.75, z: -2.6 },
  corridor: { x: 0.2, z: -9 },
} as const;

const GATE_RED = "#FF3B4E";
const TAPE_FROM = -4.0;
const TAPE_TO = -26.4;
const TAPE_LOOP_MS = 16_000;
const BOARD_HALF_WIDTH = 4.4;

function standardMaterialsOf(node: Object3D): MeshStandardMaterial[] {
  const found = new Set<MeshStandardMaterial>();
  node.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    const list: unknown[] = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of list) if (material instanceof MeshStandardMaterial) found.add(material);
  });
  return [...found];
}

/** Gives the node its own copies of its materials, so changing them leaves other meshes alone. */
function ownMaterials(root: Object3D, node: Object3D, tune: (copy: MeshStandardMaterial) => void): MeshStandardMaterial[] {
  return standardMaterialsOf(node).map((original) => {
    const copy = original.clone();
    tune(copy);
    root.traverse((child) => {
      if (child instanceof Mesh && child.material === original) child.material = copy;
    });
    return copy;
  });
}

function signTexture(lines: readonly [string, string]): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 200;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#1A1204";
    ctx.fillRect(0, 0, 512, 200);
    ctx.strokeStyle = "#FFB020";
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 496, 184);
    ctx.textAlign = "center";
    ctx.fillStyle = "#FFB020";
    ctx.font = "bold 50px system-ui, sans-serif";
    ctx.fillText(lines[0], 256, 90);
    ctx.fillStyle = "#FFE1A0";
    ctx.font = "32px system-ui, sans-serif";
    ctx.fillText(lines[1], 256, 150);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export class MallProps {
  readonly root = new Group();
  private readonly gate = new Group();
  private readonly gateBar: Group;
  private readonly gateMaterial: MeshStandardMaterial;
  private readonly sign: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** Each shop's lit parts, by shop tag, so a buy lights the shop that sold the stock. */
  private readonly shopGlow = new Map<string, { readonly material: MeshStandardMaterial; readonly base: number }[]>();
  private readonly house: { readonly material: MeshStandardMaterial; readonly base: number }[];
  private readonly lights: { readonly light: Light; readonly base: number }[];
  private readonly tape: Object3D | undefined;
  private houseLevel = 1;

  constructor(
    mall: Object3D,
    readonly coin: Object3D,
    lights: readonly Light[],
    private readonly timeline: Timeline,
  ) {
    this.gateMaterial = new MeshStandardMaterial({ color: GATE_RED, emissive: new Color(GATE_RED), emissiveIntensity: 2.5, roughness: 0.4 });
    this.gateBar = this.buildGate();
    this.sign = new Mesh(
      new PlaneGeometry(2.0, 0.78),
      new MeshBasicMaterial({
        map: signTexture(["MARKET DATA STALE", "price too old: holding back"]),
        transparent: true,
        opacity: 0,
        toneMapped: false,
        side: DoubleSide,
      }),
    );
    this.sign.position.set(SPOTS.stale.x + 0.15, 2.75, SPOTS.stale.z + 0.2);
    this.sign.rotation.y = -0.35;
    this.sign.visible = false;
    this.coin.visible = false;
    this.root.add(this.gate, this.sign, this.coin);

    for (const shop of MALL_STOCKS.flatMap((symbol) => shopFor(symbol) ?? [])) {
      const glow = ["light", "ticker", "led", "blade_ticker"]
        .flatMap((part) => {
          const node = mall.getObjectByName(`${shop.tag}_${part}`);
          return node ? ownMaterials(mall, node, () => undefined) : [];
        })
        .map((material) => ({ material, base: material.emissiveIntensity }));
      this.shopGlow.set(shop.tag, glow);
    }
    this.lights = lights.map((light) => ({ light, base: light.intensity }));

    this.tape = mall.getObjectByName("board_tape");
    if (this.tape) {
      const planes = [new Plane(new Vector3(1, 0, 0), BOARD_HALF_WIDTH), new Plane(new Vector3(-1, 0, 0), BOARD_HALF_WIDTH)];
      ownMaterials(mall, this.tape, (copy) => (copy.clippingPlanes = planes));
    }
    // Collected last, so the tape's clipped copy (the material actually drawn) dims with the house on revoke.
    this.house = standardMaterialsOf(mall).map((material) => ({ material, base: material.emissiveIntensity }));
  }

  /** Ticker tape scroll; called each frame with mall time. */
  idle(nowMs: number): void {
    if (!this.tape) return;
    const t = (nowMs % TAPE_LOOP_MS) / TAPE_LOOP_MS;
    this.tape.position.x = TAPE_FROM + (TAPE_TO - TAPE_FROM) * t;
  }

  /** The gate rises out of the floor and drops its bar across the path. */
  async closeGate(): Promise<void> {
    this.gate.visible = true;
    await this.timeline.tween(300, (t) => this.gate.scale.set(1, t, 1), easeOut);
    await this.timeline.tween(320, (t) => (this.gateBar.rotation.x = (-Math.PI / 2) * (1 - t)), easeOut);
  }

  async flashGate(times = 3): Promise<void> {
    for (let i = 0; i < times; i++) {
      await this.timeline.tween(260, (t) => (this.gateMaterial.emissiveIntensity = 2.5 + 6 * Math.sin(t * Math.PI)), linear);
    }
  }

  async openGate(): Promise<void> {
    await this.timeline.tween(320, (t) => (this.gateBar.rotation.x = (-Math.PI / 2) * t));
    await this.timeline.tween(260, (t) => this.gate.scale.set(1, 1 - t, 1));
    this.gate.visible = false;
  }

  /** The stale-data sign flickers on above the shop. */
  async showStaleSign(): Promise<void> {
    this.sign.visible = true;
    const material = this.sign.material;
    await this.timeline.tween(700, (t) => (material.opacity = t * (Math.sin(t * 40) > 0 ? 1 : 0.5)), linear);
    material.opacity = 1;
  }

  async hideStaleSign(): Promise<void> {
    const material = this.sign.material;
    await this.timeline.tween(350, (t) => (material.opacity = 1 - t));
    this.sign.visible = false;
  }

  /** Flies the coin along an arc, spinning, then hides it. */
  async flyCoin(from: Vector3, to: Vector3, ms = 900, lift = 1.0): Promise<void> {
    this.coin.visible = true;
    this.coin.position.copy(from);
    await this.timeline.tween(
      ms,
      (t) => {
        this.coin.position.lerpVectors(from, to, t);
        this.coin.position.y += Math.sin(t * Math.PI) * lift;
        this.coin.rotation.y = t * Math.PI * 4;
      },
      linear,
    );
    this.coin.visible = false;
  }

  /** The shop that sold the stock flares up: the (simulated) purchase landed. */
  async flashShop(shop: ShopSite = HERO_SHOP): Promise<void> {
    const glow = this.shopGlow.get(shop.tag) ?? [];
    await this.timeline.tween(
      900,
      (t) => {
        const boost = 1 + 2.2 * Math.sin(t * Math.PI);
        for (const { material, base } of glow) material.emissiveIntensity = base * boost * this.houseLevel;
      },
      linear,
    );
  }

  /** House lights: 1 is open for business, lower once a plan is revoked. */
  async setHouseLights(level: number, ms = 1500): Promise<void> {
    const from = this.houseLevel;
    await this.timeline.tween(ms, (t) => this.applyHouse(from + (level - from) * t));
  }

  dispose(): void {
    this.sign.material.map?.dispose();
    this.sign.material.dispose();
    this.sign.geometry.dispose();
    this.gateMaterial.dispose();
    this.gate.traverse((child) => {
      if (child instanceof Mesh) child.geometry.dispose();
    });
  }

  private applyHouse(level: number): void {
    this.houseLevel = level;
    for (const { material, base } of this.house) material.emissiveIntensity = base * level;
    for (const { light, base } of this.lights) light.intensity = base * (0.35 + 0.65 * level);
  }

  private buildGate(): Group {
    const post = new BoxGeometry(0.14, 1.25, 0.14);
    const left = new Mesh(post, this.gateMaterial);
    const right = new Mesh(post, this.gateMaterial);
    left.position.set(0, 0.62, -0.95);
    right.position.set(0, 0.62, 0.95);
    const barGeometry = new BoxGeometry(0.1, 0.1, 1.9);
    barGeometry.translate(0, 0, 0.95);
    const hinge = new Group();
    hinge.position.set(0, 1.1, -0.95);
    hinge.rotation.x = -Math.PI / 2;
    hinge.add(new Mesh(barGeometry, this.gateMaterial));
    this.gate.add(left, right, hinge);
    this.gate.position.set(SPOTS.gate.x, -0.42, SPOTS.gate.z);
    this.gate.scale.set(1, 0, 1);
    this.gate.visible = false;
    return hinge;
  }
}
