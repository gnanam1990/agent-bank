// Where each stock's shop stands in the mall model. The layout mirrors build_mall() in
// assets/agents/blender/scouts.py: ground-floor shops sit at x = ±4.4, one every 4.6 units down the corridor
// (Blender y becomes three.js -z). Each stock maps to its nearest ground-floor shop, so a buy walks somewhere visible.

const WALL_X = 4.4;
const SHOP_PITCH = 4.6;
const FIRST_SHOP = 2.6;
/** A Scout stops this far in front of the shop front. */
const STAND_OFF = 1.25;
/** The coin lands this far inside the shop. */
const INSIDE = 1.2;

export interface ShopSite {
  /** Node name prefix in the mall model: shop_{level}_{side}_{i}. */
  readonly tag: string;
  readonly symbol: string;
  /** Where a buying Scout stops. */
  readonly stand: { readonly x: number; readonly z: number };
  /** Heading that faces the shop front. */
  readonly face: number;
  /** Where the coin lands, inside the shop. */
  readonly inside: { readonly x: number; readonly y: number; readonly z: number };
  /** Beside the shop's blade sign, toward the camera, clear of the stale-data sign: where its buy count shows. */
  readonly badge: { readonly x: number; readonly y: number; readonly z: number };
}

type Side = 1 | -1;

function site(symbol: string, side: Side, i: number): ShopSite {
  const z = -(FIRST_SHOP + i * SHOP_PITCH);
  return {
    tag: `shop_0_${side}_${i}`,
    symbol,
    stand: { x: side * (WALL_X - STAND_OFF), z },
    face: (side * Math.PI) / 2,
    inside: { x: side * (WALL_X + INSIDE), y: 1.1, z },
    badge: { x: side * (WALL_X - 1.05), y: 3.0, z: z + 2.1 },
  };
}

/** Each stock's nearest ground-floor shop, as scouts.py assigns tickers. */
const SITES: readonly ShopSite[] = [
  site("TSLAc", 1, 0),
  site("METAc", -1, 0),
  site("SNDKc", 1, 1),
  site("AAPLc", -1, 1),
  site("AMZNc", 1, 2),
  site("MSFTc", -1, 2),
  site("GOOGLc", -1, 3),
  site("NVDAc", 1, 4),
];

export const MALL_STOCKS: readonly string[] = SITES.map((s) => s.symbol);

/** TSLAc: the stock the demo pins, front right, with the gate and the stale-data sign beside it. */
export const HERO_SHOP: ShopSite = SITES[0] as ShopSite;

/** The bare ticker: "TSLAc" (Coinbase tokenized) and "bTSLA" (bridged) are both "TSLA". */
export function stockKey(symbol: string): string {
  return symbol.replace(/^b(?=[A-Z])/, "").replace(/c$/i, "").toUpperCase();
}

const BY_KEY = new Map(SITES.map((s) => [stockKey(s.symbol), s]));

/** The shop that sells a stock; null when the mall has no shop for it. */
export function shopFor(symbol: string): ShopSite | null {
  return BY_KEY.get(stockKey(symbol)) ?? null;
}
