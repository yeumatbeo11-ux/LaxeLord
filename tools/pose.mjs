/** a * b of two matrices, column after column as in glTF. */
const times = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k], 0));

const matrixOf = ([tx, ty, tz], [x, y, z, w], [sx, sy, sz]) => [
  (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
  2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
  2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
  tx, ty, tz, 1,
];

/**
 * The highest point of the scene when the animation begins. Not getBounds(): it knows nothing of
 * bones, and the pose a model is bound in can be half or twice as high as the one it stands in.
 */
export function topOfPose(scene, animation) {
  const pose = new Map();
  for (const channel of animation.listChannels()) {
    const node = channel.getTargetNode();
    pose.set(node, { ...pose.get(node), [channel.getTargetPath()]: channel.getSampler().getOutput().getElement(0, []) });
  }
  const world = new Map();
  const place = (node, parent) => {
    const { translation, rotation, scale } = pose.get(node) ?? {};
    const own = matrixOf(translation ?? node.getTranslation(), rotation ?? node.getRotation(), scale ?? node.getScale());
    world.set(node, parent ? times(parent, own) : own);
    for (const child of node.listChildren()) place(child, world.get(node));
  };
  for (const node of scene.listChildren()) place(node);

  let top = -Infinity;
  for (const [node, matrix] of world) {
    const skin = node.getSkin();
    const bones = skin?.listJoints().map((joint, i) => times(world.get(joint), skin.getInverseBindMatrices().getElement(i, [])));
    for (const part of node.getMesh()?.listPrimitives() ?? []) {
      const [points, joints, weights] = ["POSITION", "JOINTS_0", "WEIGHTS_0"].map((name) => part.getAttribute(name));
      for (let i = 0; i < points.getCount(); i++) {
        const [x, y, z] = points.getElement(i, []);
        const height = (m) => m[1] * x + m[5] * y + m[9] * z + m[13];
        const weight = bones && weights.getElement(i, []);
        top = Math.max(top, bones ? joints.getElement(i, []).reduce((sum, bone, k) => sum + (weight[k] ? weight[k] * height(bones[bone]) : 0), 0) : height(matrix));
      }
    }
  }
  return top;
}
