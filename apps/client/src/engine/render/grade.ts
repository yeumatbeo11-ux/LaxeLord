import { ShaderChunk } from "three";
import type { WebGLRenderer } from "three";

const STOCK_CUSTOM = `vec3 CustomToneMapping( vec3 color ) { return color; }`;

const GRADE = `vec3 CustomToneMapping( vec3 color ) {
  vec3 c = sqrt( clamp( color * toneMappingExposure, 0.0, 1.0 ) );
  c *= 1.0 + vec3( 0.50, 0.46, 0.28 ) * ( 1.0 - c );
  c = clamp( mix( vec3( dot( c, vec3( 0.3, 0.59, 0.11 ) ) ), c, 1.12 ), 0.0, 1.0 );
  return c * c;
}`;

export function applyGrade(renderer: WebGLRenderer): void {
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(STOCK_CUSTOM, GRADE);
  renderer.toneMapping = 5;
}
