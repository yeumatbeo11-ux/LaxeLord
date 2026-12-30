import { WebGLRenderer, Group, DirectionalLight, PerspectiveCamera, Scene, AnimationMixer, HemisphereLight } from "three";
import type { AnimationAction, AnimationClip } from "three";
import { createPlayers } from "../characters/players.js";
import type { PlayerActor } from "../characters/players.js";
import type { PlayerLook } from "../characters/pc-assembly.js";
import type { Quality } from "../assets/asset-store.js";
import { fightAnims } from "../data/combat.js";
import { viewGap, whenAwake } from "../engine/power.js";

const CAMERA_Y = -0.1;
const FRAME_ASPECT = 1.35;
const FOV = 18;
const TURN = 0.32;
const SPEAR_STANCE = 5;
const SPEAR_TURN = 0.4;
const MAX_DPR: Record<Quality, number> = { phone: 1.5, tablet: 1.5, desktop: 2 };
const FRAME_MS: Record<Quality, number> = { phone: 30, tablet: 15, desktop: 0 };

export interface FigureView {
  show(look: PlayerLook): Promise<void>;
  turn(by: number): void;
  close(): void;
}

export interface FigureStage {
  view(canvas: HTMLCanvasElement): FigureView;
  dispose(): void;
}

export function createFigures({ quality, base }: { quality: Quality; base?: string }): FigureStage {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  const sun = new DirectionalLight(0xffe9c8, 2.6);
  sun.position.set(-1.2, 2, 2.4);
  scene.add(sun, new HemisphereLight(0xf2f4ff, 0xb89a78, 2.4));
  const players = createPlayers({ quality, ...(base && { base }) });
  const views = new Set<View>();
  let width = 0;
  let height = 0;
  let last = performance.now();
  let frame = 0;
  let disposed = false;
  next();

  class View implements FigureView {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    stand = new Group();
    actor: PlayerActor | null = null;
    mixer: AnimationMixer | null = null;
    action: AnimationAction | null = null;
    clip: AnimationClip | null = null;
    sex = 0;
    idle = 0;
    calls = 0;
    closed = false;
    extraTurn = 0;

    constructor(canvas: HTMLCanvasElement) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d")!;
      this.stand.rotation.y = TURN;
      this.stand.visible = false;
      scene.add(this.stand);
    }

    async show(look: PlayerLook): Promise<void> {
      const call = ++this.calls;
      if (this.actor && this.sex === look.sex) {
        await this.actor.wear(look);
        if (call === this.calls) this.pose(look);
        return;
      }
      const actor = await players.actor(look);
      if (call !== this.calls || this.closed) actor.release();
      else {
        this.drop();
        this.actor = actor;
        this.sex = look.sex;
        this.pose(look);
        this.mixer = new AnimationMixer(actor.scene);
        this.stand.add(actor.scene);
      }
    }

    pose(look: PlayerLook): void {
      const { idle, stance } = fightAnims(look.equip);
      const extra = stance === SPEAR_STANCE ? SPEAR_TURN : 0;
      this.idle = idle;
      this.turn(extra - this.extraTurn);
      this.extraTurn = extra;
    }

    turn(by: number): void {
      this.stand.rotation.y += by;
    }

    close(): void {
      this.closed = true;
      this.calls++;
      this.drop();
      this.stand.removeFromParent();
      views.delete(this);
    }

    drop(): void {
      this.mixer?.stopAllAction();
      this.actor?.release();
      this.actor = this.mixer = this.action = this.clip = null;
    }

    step(seconds: number): boolean {
      const clip = this.actor?.clips.get(this.idle);
      if (!clip || !this.mixer) return false;
      if (clip !== this.clip) {
        const action = this.mixer.clipAction(clip).reset().play();
        if (this.action) action.crossFadeFrom(this.action, 0.25, false);
        this.action = action;
        this.clip = clip;
      }
      this.mixer.update(seconds);
      return true;
    }
  }

  function next(): void {
    whenAwake(() => {
      if (!disposed) frame = requestAnimationFrame(draw);
    });
  }

  function draw(time: number): void {
    next();
    const seconds = Math.min(0.1, (time - last) / 1e3);
    if (time - last < viewGap(FRAME_MS[quality]) || renderer.getContext().isContextLost()) return;
    last = time;
    const dpr = Math.min(devicePixelRatio, MAX_DPR[quality]);
    const shown = [...views].flatMap((view) => {
      const rect = view.canvas.getBoundingClientRect();
      return view.canvas.isConnected &&
        rect.width >= 1 &&
        rect.height >= 1 &&
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < innerHeight &&
        rect.left < innerWidth &&
        view.step(seconds)
        ? [{ view, w: Math.round(rect.width * dpr), h: Math.round(rect.height * dpr) }]
        : [];
    });
    const w = Math.max(width, ...shown.map((s) => s.w));
    const h = Math.max(height, ...shown.map((s) => s.h));
    if (w !== width || h !== height) renderer.setSize((width = w), (height = h), false);
    for (const { view, w: vw, h: vh } of shown) {
      const { canvas, ctx, stand } = view;
      const span = Math.max(2.22, (FRAME_ASPECT * vh) / vw);
      camera.aspect = vw / vh;
      camera.position.set(0, CAMERA_Y + span / 2, span / 2 / Math.tan((FOV * Math.PI) / 360));
      camera.updateProjectionMatrix();
      stand.visible = true;
      renderer.setViewport(0, 0, vw, vh);
      renderer.clear();
      renderer.render(scene, camera);
      stand.visible = false;
      if (canvas.width !== vw || canvas.height !== vh) Object.assign(canvas, { width: vw, height: vh });
      else ctx.clearRect(0, 0, vw, vh);
      ctx.drawImage(renderer.domElement, 0, height - vh, vw, vh, 0, 0, vw, vh);
    }
  }

  return {
    view(canvas) {
      const view = new View(canvas);
      views.add(view);
      return view;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      for (const view of [...views]) view.close();
      players.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
