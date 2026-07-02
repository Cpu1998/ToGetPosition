// Load tileset.json and walk the tile tree, accumulating the per-tile transform.
import { mat4 } from 'gl-matrix';
import { fetchText } from './fetch.js';

export async function loadTileset(source) {
  const text = await fetchText(source);
  const json = JSON.parse(text);
  const root = json.root;
  if (!root) throw new Error('tileset.json has no root');

  const rootTransform = root.transform ? mat4.fromValues(...root.transform) : mat4.create();
  const tiles = [];

  (function walk(node, parentWorld) {
    const local = node.transform ? mat4.fromValues(...node.transform) : mat4.create();
    const world = mat4.create();
    mat4.multiply(world, parentWorld, local);

    if (node.content) {
      const uri = node.content.uri || node.content.url;
      if (uri) tiles.push({ uri, transform: world });
    }
    if (node.children) for (const c of node.children) walk(c, world);
  })(root, mat4.create());

  return { tiles, rootTransform, rootBoundingVolume: root.boundingVolume };
}
