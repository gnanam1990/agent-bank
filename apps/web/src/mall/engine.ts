import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  PMREMGenerator,
  Raycaster,
  Scene,
  Vector2,
  WebGLRenderer,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { Actor } from "../lib/mallScript";
import { applyStage, buysByShop, homesFor, performBeat, type Stagehands } from "./choreography";
import { MallLabels } from "./labels";
import { pickAt } from "./pick";
import { MallProps } from "./props";
import { ScoutRig } from "./scout";
import { Timeline } from "./timeline";
import type { CreateMallEngine, MallEngine } from "./types";

// The Stock Mall in WebGL: the Blender-built mall and Scouts (public/mall/*.glb), lit and bloomed to match the renders,
// acting out each beat. Loaded on demand so the dashboard's first paint never waits for three.js.

const BACKGROUND = "#0B1636";
// From the left of the corridor, looking across at the TSLAc shop: its opening, the gate and the stale-data sign stay
// in frame, and so does the STOCK MALL board down the far end.
const CAMERA_AT = { x: -1.7, y: 2.3, z: 6.8 };
const LOOK_AT = { x: 2.3, y: 1.2, z: -3.0 };
/** The widest the camera needs to see: both Scouts and the TSLAc shop front. */
const MIN_HORIZONTAL_FOV = 62;
const MAX_VERTICAL_FOV = 72;
const MAX_PIXEL_RATIO = 2;
const TAGS: Record<Actor, "A" | "B"> = { a: "A", b: "B" };
/** Only the signs, rings and skylights glow; the threshold sits above lit surfaces so the air stays clear. */
const BLOOM = { strength: 0.45, radius: 0.35, threshold: 1.6 } as const;
const EXPOSURE = 0.95;

function asset(name: string): string {
  return `${import.meta.env.BASE_URL}mall/${name}`;
}

function verticalFov(aspect: number): number {
  const half = MathUtils.degToRad(MIN_HORIZONTAL_FOV / 2);
  const fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(half) / Math.max(aspect, 0.1)));
  return Math.min(Math.max(fov, 30), MAX_VERTICAL_FOV);
}

function isTexture(value: unknown): value is Texture {
  return typeof value === "object" && value !== null && (value as { isTexture?: boolean }).isTexture === true;
}

function disposeTree(root: Object3D): void {
  const materials = new Set<Material>();
  root.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    child.geometry.dispose();
    const list: Material[] = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of list) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (isTexture(value)) value.dispose();
    material.dispose();
  }
}

function addLights(scene: Scene): (HemisphereLight | DirectionalLight)[] {
  const sky = new HemisphereLight("#CFE0FF", "#0B1636", 0.55);
  const key = new DirectionalLight("#FFF1DC", 1.8);
  key.position.set(3, 7, 6);
  const rim = new DirectionalLight("#7FA6F5", 1.1);
  rim.position.set(-4, 4, -6);
  scene.add(sky, key, rim);
  return [sky, key, rim];
}

export const createMallEngine: CreateMallEngine = async (canvas, options) => {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.localClippingEnabled = true;

  const scene = new Scene();
  scene.background = new Color(BACKGROUND);
  scene.fog = new Fog(BACKGROUND, 16, 44);
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.04);
  room.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.25;
  const releaseBase = (): void => {
    disposeTree(scene);
    environment.dispose();
    pmrem.dispose();
    renderer.dispose();
  };

  try {
    return await buildMall(canvas, options, { renderer, scene, releaseBase });
  } catch (err) {
    releaseBase();
    throw err;
  }
};

type Base = {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  /** Frees what createMallEngine made before the mall was built. */
  readonly releaseBase: () => void;
};

async function buildMall(canvas: HTMLCanvasElement, options: Parameters<CreateMallEngine>[1], base: Base): Promise<MallEngine> {
  const { renderer, scene, releaseBase } = base;
  const lights = addLights(scene);

  const camera = new PerspectiveCamera(40, 16 / 9, 0.1, 90);
  camera.position.set(CAMERA_AT.x, CAMERA_AT.y, CAMERA_AT.z);
  camera.lookAt(LOOK_AT.x, LOOK_AT.y, LOOK_AT.z);

  const loader = new GLTFLoader();
  const files = ["mall.glb", "coin.glb", ...options.cast.map((actor) => `scout-${actor}.glb`)];
  const models = (await Promise.all(files.map((name) => loader.loadAsync(asset(name))))).map((gltf) => gltf.scene);
  const [mall, coin, ...scoutModels] = models;
  if (!mall || !coin) {
    models.forEach(disposeTree);
    throw new Error("the Stock Mall assets did not load");
  }
  scene.add(mall);

  const timeline = new Timeline();
  const homes = homesFor(options.cast);
  const scouts: Partial<Record<Actor, ScoutRig>> = {};
  options.cast.forEach((actor, i) => {
    const model = scoutModels[i];
    if (!model) return;
    const rig = new ScoutRig(model, TAGS[actor], timeline);
    const home = homes[actor];
    if (home) rig.place(home.x, home.z, home.heading);
    scene.add(rig.mover);
    scouts[actor] = rig;
  });
  const props = new MallProps(mall, coin, lights, timeline);
  const labels = new MallLabels(timeline);
  scene.add(props.root, labels.root);
  const hands: Stagehands = { scouts, homes, props, labels, timeline };
  void applyStage(options.stage, hands, 0);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new Vector2(256, 256), BLOOM.strength, BLOOM.radius, BLOOM.threshold);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const resize = (): void => {
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    camera.aspect = width / height;
    camera.fov = verticalFov(camera.aspect);
    camera.updateProjectionMatrix();
  };
  resize();
  const sizeWatch = new ResizeObserver(resize);
  sizeWatch.observe(canvas);

  let visible = true;
  let last = performance.now();
  const frame = (time: number): void => {
    timeline.tick(time - last);
    last = time;
    if (!visible) return;
    for (const rig of Object.values(scouts)) rig?.idle(timeline.now);
    props.idle(timeline.now);
    composer.render();
  };
  // Only the public replay has a separate timeline that must advance while the canvas is out of view.
  const start = (): void => {
    last = performance.now();
    renderer.setAnimationLoop(frame);
  };
  const viewWatch = new IntersectionObserver((entries) => {
    // Only the newest entry says where the canvas is now.
    visible = entries.at(-1)?.isIntersecting ?? false;
    if (options.advanceOffscreen) return;
    if (visible) start();
    else renderer.setAnimationLoop(null);
  });
  viewWatch.observe(canvas);
  start();

  // A click on a Scout or a shop opens the inspector beside the mall.
  const raycaster = new Raycaster();
  const onClick = (event: MouseEvent): void => {
    const pick = pickAt(raycaster, camera, canvas, event, { scouts, mall });
    if (pick) options.onPick?.(pick);
  };
  canvas.addEventListener("click", onClick);

  let isDisposed = false;
  const engine: MallEngine = {
    play: (beat) => (isDisposed ? Promise.resolve() : performBeat(beat, hands)),
    setStage: (stage) => void applyStage(stage, hands),
    setBuys: (beats) => labels.setCounts(buysByShop(beats)),
    setPaused: (paused) => timeline.setPaused(paused),
    wait: (ms) => timeline.wait(ms),
    dispose: () => {
      if (isDisposed) return;
      isDisposed = true;
      timeline.stop();
      renderer.setAnimationLoop(null);
      sizeWatch.disconnect();
      viewWatch.disconnect();
      canvas.removeEventListener("click", onClick);
      props.dispose();
      labels.dispose();
      bloom.dispose();
      composer.dispose();
      releaseBase();
    },
  };
  return engine;
}
