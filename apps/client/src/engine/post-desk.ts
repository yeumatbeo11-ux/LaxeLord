import type { Group } from "three";
import type { createPostScene, PostPlace } from "./post-scene.js";

type PostOptions = Parameters<typeof createPostScene>[0];
type PostScene = ReturnType<typeof createPostScene>;

export function lazyPostDesk(options: PostOptions): { show(places: PostPlace[]): void; objectAt(x: number, y: number): Group | null } {
  let scene: PostScene | null = null;
  let places: PostPlace[] = [];
  let loading = false;
  return {
    show(list) {
      places = list;
      if (scene) scene.show(list);
      else if (list.length > 0 && !loading) {
        loading = true;
        import("./post-scene.js").then(
          (module) => {
            scene = module.createPostScene(options);
            scene.show(places);
          },
          (error) => {
            loading = false;
            console.warn(`no post desk`, error);
          },
        );
      }
    },
    objectAt: (x, y) => scene?.objectAt(x, y) ?? null,
  };
}
