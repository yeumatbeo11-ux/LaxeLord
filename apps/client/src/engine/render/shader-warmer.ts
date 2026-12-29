import { Mesh } from "three";
import type { Camera, Material, Object3D, Scene, WebGLRenderer, WebGLRenderTarget } from "three";

const WARM_TIMEOUT_MS = 2000;

export class ShaderWarmer {
  gl: WebGLRenderer;
  camera: Camera;
  scene: Scene;
  target: (mesh: Mesh) => WebGLRenderTarget | null;
  known = new WeakSet<Material>();

  constructor(gl: WebGLRenderer, camera: Camera, scene: Scene, target: (mesh: Mesh) => WebGLRenderTarget | null) {
    this.gl = gl;
    this.camera = camera;
    this.scene = scene;
    this.target = target;
  }

  forget(): void {
    this.known = new WeakSet();
  }

  make(root: Object3D): Promise<void> | null {
    const { gl, known } = this;
    const byTarget = new Map<WebGLRenderTarget | null, Mesh[]>();
    root.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      let fresh = false;
      for (const material of [child.material as Material | Material[]].flat()) {
        if (!known.has(material)) {
          known.add(material);
          fresh = true;
        }
      }
      if (!fresh) return;
      const target = this.target(child);
      const list = byTarget.get(target);
      if (list) list.push(child);
      else byTarget.set(target, [child]);
    });
    if (!byTarget.size) return null;
    const { camera, scene } = this;
    const before = gl.getRenderTarget();
    const mask = camera.layers.mask;
    const work: Promise<unknown>[] = [];
    try {
      for (const [target, meshes] of byTarget) {
        gl.setRenderTarget(target);
        camera.layers.mask = meshes[0]!.layers.mask || mask;
        if (byTarget.size === 1) work.push(gl.compileAsync(root, camera, scene));
        else for (const mesh of meshes) work.push(gl.compileAsync(mesh, camera, scene));
      }
    } catch (error) {
      console.warn(`no shader ahead`, error);
      return null;
    } finally {
      gl.setRenderTarget(before);
      camera.layers.mask = mask;
    }
    return Promise.race([
      Promise.all(work),
      new Promise((resolve) => {
        setTimeout(resolve, WARM_TIMEOUT_MS);
      }),
    ]).then(
      () => undefined,
      () => undefined,
    );
  }
}
