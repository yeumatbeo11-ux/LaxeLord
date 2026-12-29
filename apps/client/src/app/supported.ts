export function supportsReimagined(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2");
  const ok =
    !!gl &&
    (gl.getExtension("EXT_color_buffer_float") !== null || gl.getExtension("EXT_color_buffer_half_float") !== null);
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return ok;
}
