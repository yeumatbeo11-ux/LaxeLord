import { SRGBColorSpace, Texture, TextureLoader } from "three";
import type { Material } from "three";

const GLOW_PAGES = new Set(
  [`0c912a16`, `1e8d44ca`, `3013de05`, `34cf00a9`, `45ca9dca`, `55dc6b76`, `975b7186`, `a1690377`, `acd1bf74`, `fb1bbb89`].map((id) => `page_${id}.webp`),
);
const GLOW_OUTSIDE = new Set([`mioden_far.webp`, `mioden_far_e.webp`]);

export const GLOW_LINE = `outgoingLight = max(outgoingLight, texture2D(atGlow, vMapUv).rgb * 1.25);`;

export const GLOW = { on: true };

const cache = new Map<string, { uniform: { value: Texture }; users: number }>();
const blank = new Texture();

export function glowUniform(material: Material & { map?: Texture | null }): { value: Texture } | null {
  const name = material.map?.name;
  if (!GLOW.on || !name || !(GLOW_PAGES.has(name) || GLOW_OUTSIDE.has(name))) return null;
  let entry = cache.get(name);
  if (!entry) {
    const fresh = (entry = { uniform: { value: blank }, users: 0 });
    cache.set(name, fresh);
    new TextureLoader().loadAsync(`/assets/maps2/${GLOW_OUTSIDE.has(name) ? `outside/` : ``}tex/glow/${name}`).then(
      (texture) => {
        if (cache.get(name) === fresh) {
          texture.flipY = false;
          texture.colorSpace = SRGBColorSpace;
          fresh.uniform.value = texture;
        }
      },
      () => console.warn(`no glow for ${name}`),
    );
  }
  const shared = entry;
  shared.users++;
  const release = () => {
    material.removeEventListener(`dispose`, release);
    if (!--shared.users) {
      cache.delete(name);
      if (shared.uniform.value !== blank) shared.uniform.value.dispose();
    }
  };
  material.addEventListener(`dispose`, release);
  return shared.uniform;
}
