import { Vector2, type Camera, type Object3D, type Raycaster } from "three";
import type { Actor } from "../lib/mallScript";
import { MALL_STOCKS, shopFor } from "./shops";
import type { MallPick } from "./types";

// Turns a click on the mall canvas into what was clicked: a Scout, or the shop of a stock the mall sells.

const SHOP_TAG = /^shop_0_-?1_\d+/;
const SYMBOL_BY_TAG = new Map(
  MALL_STOCKS.flatMap((symbol) => {
    const shop = shopFor(symbol);
    return shop ? [[shop.tag, shop.symbol] as const] : [];
  }),
);

export interface Pickable {
  readonly scouts: Partial<Record<Actor, { readonly mover: Object3D }>>;
  readonly mall: Object3D;
}

function isInside(node: Object3D, root: Object3D): boolean {
  for (let at: Object3D | null = node; at; at = at.parent) if (at === root) return true;
  return false;
}

function shopOf(node: Object3D): string | null {
  for (let at: Object3D | null = node; at; at = at.parent) {
    const tag = SHOP_TAG.exec(at.name)?.[0];
    if (tag) return SYMBOL_BY_TAG.get(tag) ?? null;
  }
  return null;
}

/** The Scout or sold-stock shop nearest the viewer under the pointer, or null for anything else. */
export function pickAt(
  raycaster: Raycaster,
  camera: Camera,
  canvas: HTMLElement,
  event: { readonly clientX: number; readonly clientY: number },
  world: Pickable,
): MallPick | null {
  const box = canvas.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return null;
  const pointer = new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const scouts = Object.entries(world.scouts).flatMap(([actor, rig]) => (rig ? [{ actor: actor as Actor, mover: rig.mover }] : []));
  // Only the nearest hit counts: whatever is in front is what the viewer clicked.
  const hit = raycaster.intersectObjects([...scouts.map((s) => s.mover), world.mall], true)[0];
  if (!hit) return null;
  const scout = scouts.find((s) => isInside(hit.object, s.mover));
  if (scout) return { kind: "scout", actor: scout.actor };
  const symbol = shopOf(hit.object);
  return symbol ? { kind: "shop", symbol } : null;
}
