import { AmbientLight, AnimationMixer, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer, type AnimationAction } from "three";
import type { Quality } from "../assets/asset-store.js";
import { fightAnims } from "../data/combat.js";
import { viewGap } from "../engine/power.js";
import { pixelRatio } from "../ui/size.js";
import { createPlayers, type PlayerActor, type PlayerLook } from "./players.js";

const FOV = 20;
const LOOK_AT = 0.93;
const FRAME_MS = 33;

export interface FigureCharacter {
  classId: number;
  sex: number;
  face: number;
  hairStyle: number;
  hairColor: number;
  eye: number;
  bodySize?: number;
  equip: number[];
  weaponSet: number;
  costume?: number;
}

const lookOf = (character: FigureCharacter): PlayerLook => ({
  classId: character.classId,
  sex: character.sex === 2 ? 2 : 1,
  face: character.face,
  hair: character.hairStyle,
  colours: { hair: character.hairColor, eyes: character.eye },
  bodySize: character.bodySize,
  equip: [...character.equip],
  weaponSet: character.weaponSet,
  ...(character.costume && { costume: character.costume }),
});

export function createFigure(quality: Quality): {
  canvas: HTMLCanvasElement;
  wear(character: FigureCharacter): void;
  frame(nowMs: number): void;
  dispose(): void;
} {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  const { domElement: canvas } = renderer;
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 30);
  const light = new DirectionalLight(16773592, 1.7);
  const players = createPlayers({ quality, keepMs: 1e3 });
  canvas.className = "hs-figure";
  canvas.setAttribute("aria-hidden", "true");
  light.position.set(2, 4, 5);
  scene.add(new AmbientLight(13622527, 1.7), light);
  let shown: { asset: PlayerActor; mixer: AnimationMixer; sex: number } | null = null;
  let worn: FigureCharacter | null = null;
  let asked = 0;
  let yaw = 0.35;
  let last = 0;
  let idle = 0;
  let playing: AnimationAction | null = null;
  canvas.addEventListener("pointerdown", (event) => canvas.setPointerCapture(event.pointerId));
  canvas.addEventListener("pointermove", (event) => {
    if (canvas.hasPointerCapture(event.pointerId)) yaw += event.movementX * 0.02;
  });

  function clear(): void {
    if (!shown) return;
    shown.mixer.stopAllAction();
    shown.mixer.uncacheRoot(shown.asset.scene);
    shown.asset.release();
    [shown, playing] = [null, null];
  }

  async function put(character: FigureCharacter): Promise<void> {
    const turn = ++asked;
    try {
      if (shown?.sex === character.sex) {
        await shown.asset.wear(lookOf(character));
        return;
      }
      const asset = await players.actor(lookOf(character), { own: true });
      if (turn !== asked) {
        asset.release();
        return;
      }
      clear();
      scene.add(asset.scene);
      shown = { asset, mixer: new AnimationMixer(asset.scene), sex: character.sex };
    } catch (error) {
      console.warn("no figure in the bag", error);
    }
  }

  return {
    canvas,
    wear(character) {
      if (character === worn) return;
      worn = character;
      idle = fightAnims(character.equip, character.weaponSet).idle;
      void put(character);
    },
    frame(nowMs) {
      if (!shown || nowMs - last < viewGap(FRAME_MS) || !canvas.isConnected) return;
      const { clientWidth: width, clientHeight: tall } = canvas;
      const clip = shown.asset.clips.get(idle);
      if (width === 0 || tall === 0) return;
      if (clip && playing?.getClip() !== clip) {
        shown.mixer.stopAllAction();
        playing = shown.mixer.clipAction(clip).play();
      }
      shown.mixer.update(Math.min(0.1, (nowMs - last) / 1e3));
      last = nowMs;
      const ratio = Math.min(2, pixelRatio());
      const half = Math.tan(((FOV / 2) * Math.PI) / 180);
      const height = shown.asset.heightUnits / 25;
      if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(tall * ratio)) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(width, tall, false);
      }
      camera.aspect = width / tall;
      camera.position.set(0, height / 2 + 0.02, Math.max((height * 1.42) / 2 / half, 0.55 / half / camera.aspect));
      camera.lookAt(0, (height * LOOK_AT) / 2 + 0.06, 0);
      camera.updateProjectionMatrix();
      shown.asset.scene.rotation.y = yaw;
      renderer.render(scene, camera);
    },
    dispose() {
      asked++;
      clear();
      players.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
