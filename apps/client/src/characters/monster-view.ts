import {
  AmbientLight,
  AnimationMixer,
  Box3,
  DirectionalLight,
  Mesh,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
  type Material,
  type Object3D,
} from "three";
import type { ActorAsset } from "../assets/actors.js";
import { createAssetStore } from "../assets/asset-store.js";
import { viewGap } from "../engine/power.js";
import { pixelRatio } from "../ui/size.js";

const FOV = 24;
const FRAME_MS = 33;
const SHOWN_CLIP = 1;

interface Shown {
  asset: ActorAsset;
  root: Object3D;
  mixer: AnimationMixer;
  own: Material[];
}

export function createMonsterView(still: () => boolean): {
  canvas: HTMLCanvasElement;
  show(monster: { modelId: number } | null): void;
  frame(nowMs: number): void;
  dispose(): void;
} {
  const assets = createAssetStore({ quality: "phone" });
  const ready = assets.init();
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  const { domElement: canvas } = renderer;
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.05, 60);
  const light = new DirectionalLight(16773592, 1.7);
  const size = new Vector3();
  const center = new Vector3();
  canvas.className = "dg-monster";
  canvas.setAttribute("aria-hidden", "true");
  light.position.set(2, 4, 5);
  scene.add(new AmbientLight(13622527, 1.7), light);
  let shown: Shown | null = null;
  let asked = 0;
  let yaw = 0.45;
  let last = 0;
  let drawn = "";
  let height = 0;
  canvas.addEventListener("pointerdown", (event) => canvas.setPointerCapture(event.pointerId));
  canvas.addEventListener("pointermove", (event) => {
    if (canvas.hasPointerCapture(event.pointerId)) yaw += event.movementX * 0.02;
  });

  function clear(): void {
    if (!shown) return;
    shown.mixer.stopAllAction();
    shown.mixer.uncacheRoot(shown.root);
    scene.remove(shown.root);
    for (const material of shown.own) material.dispose();
    shown.asset.release();
    shown = null;
    drawn = "";
    renderer.clear();
  }

  function put(asset: ActorAsset): void {
    const root = asset.scene;
    const own: Material[] = [];
    root.traverse((child) => {
      if (child instanceof Mesh && !Array.isArray(child.material)) {
        const material = (child.material as Material).clone();
        own.push(material);
        child.material = material;
      }
    });
    const mixer = new AnimationMixer(root);
    const clip = asset.clips.get(SHOWN_CLIP);
    if (clip) mixer.clipAction(clip).play();
    mixer.update(0);
    scene.add(root);
    root.rotation.y = 0;
    new Box3().setFromObject(root).getSize(size);
    const box = new Box3();
    const samples = clip ? 12 : 1;
    for (let i = samples - 1; i >= 0; i--) {
      mixer.setTime(clip ? (clip.duration * i) / samples : 0);
      root.updateMatrixWorld(true);
      box.expandByObject(root, true);
    }
    box.getCenter(center);
    height = box.max.y - box.min.y;
    shown = { asset, root, mixer, own };
  }

  return {
    canvas,
    show(monster) {
      const turn = ++asked;
      if (monster) {
        ready
          .then(() => assets.actor({ kind: "monster", modelId: monster.modelId }))
          .then(
            (asset) => {
              if (turn === asked) {
                clear();
                put(asset);
              } else asset.release();
            },
            (error) => console.warn("no monster in the window", error),
          );
      } else clear();
    },
    frame(nowMs) {
      if (!shown || nowMs - last < viewGap(FRAME_MS) || !canvas.isConnected) return;
      const { clientWidth: width, clientHeight: tall } = canvas;
      const key = `${yaw} ${width} ${tall}`;
      if (width === 0 || tall === 0 || (still() && drawn === key)) return;
      if (!still()) shown.mixer.update(Math.min(0.1, (nowMs - last) / 1e3));
      last = nowMs;
      drawn = key;
      const ratio = Math.min(2, pixelRatio());
      if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(tall * ratio)) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(width, tall, false);
      }
      camera.aspect = width / tall;
      const half = Math.tan(((FOV / 2) * Math.PI) / 180);
      const across = Math.hypot(size.x, size.z);
      const distance = Math.max(size.y / 2 / half, height / 2 / half, across / 2 / half / camera.aspect) * 1.12 + across / 2;
      camera.position.set(0, center.y + distance * 0.12, distance);
      camera.lookAt(0, center.y, 0);
      camera.updateProjectionMatrix();
      shown.root.rotation.y = yaw;
      renderer.render(scene, camera);
    },
    dispose() {
      asked++;
      clear();
      renderer.dispose();
      canvas.remove();
    },
  };
}
