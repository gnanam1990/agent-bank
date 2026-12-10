import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster } from "three";
import { describe, expect, it } from "vitest";
import { pickAt } from "../../src/mall/pick";

// A camera at the origin looking down -Z at a 200x100 canvas; the centre of the canvas looks straight ahead.
function scene() {
  const camera = new PerspectiveCamera(60, 2, 0.1, 100);
  camera.updateMatrixWorld();
  const canvas = document.createElement("div");
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  const box = (name: string, z: number) => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
    mesh.name = name;
    mesh.position.set(0, 0, z);
    mesh.updateMatrixWorld();
    return mesh;
  };
  return { camera, canvas, box };
}

const CENTRE = { clientX: 100, clientY: 50 };

describe("pickAt", () => {
  it("names the Scout under the pointer", () => {
    const { camera, canvas, box } = scene();
    const mover = new Group();
    mover.add(box("B_body", -4));
    mover.updateMatrixWorld(true);
    expect(pickAt(new Raycaster(), camera, canvas, CENTRE, { scouts: { b: { mover } }, mall: new Group() })).toEqual({ kind: "scout", actor: "b" });
  });

  it("names the stock of the shop under the pointer, from any part of the shop", () => {
    const { camera, canvas, box } = scene();
    const mall = new Group();
    const shop = new Group();
    shop.name = "shop_0_1_4_band";
    shop.add(box("inner", -6));
    mall.add(shop);
    mall.updateMatrixWorld(true);
    expect(pickAt(new Raycaster(), camera, canvas, CENTRE, { scouts: {}, mall })).toEqual({ kind: "shop", symbol: "NVDAc" });
  });

  it("picks nothing when a wall stands in front, or when nothing is under the pointer", () => {
    const { camera, canvas, box } = scene();
    const mall = new Group();
    mall.add(box("board", -3), box("shop_0_1_0_light", -8));
    mall.updateMatrixWorld(true);
    expect(pickAt(new Raycaster(), camera, canvas, CENTRE, { scouts: {}, mall })).toBeNull();
    expect(pickAt(new Raycaster(), camera, canvas, { clientX: 0, clientY: 0 }, { scouts: {}, mall })).toBeNull();
  });

  it("ignores shops the mall sells no mapped stock in", () => {
    const { camera, canvas, box } = scene();
    const mall = new Group();
    mall.add(box("shop_0_1_5_light", -4));
    mall.updateMatrixWorld(true);
    expect(pickAt(new Raycaster(), camera, canvas, CENTRE, { scouts: {}, mall })).toBeNull();
  });
});
