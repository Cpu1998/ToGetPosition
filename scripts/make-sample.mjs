// Builds a tiny georeferenced sample tileset (one b3dm) for manual/CLI testing.
// Root transform places the model at ~Beijing (lon 116.4, lat 39.9, h 50) in ECEF.
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

function pad4(buf, fill = 0) {
  const p = (4 - (buf.length % 4)) % 4;
  return p ? Buffer.concat([buf, Buffer.alloc(p, fill)]) : buf;
}
function encodeGlb(json, bin) {
  const jb = pad4(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
  const bb = bin && bin.length ? pad4(Buffer.from(bin), 0) : Buffer.alloc(0);
  const hasBin = bin && bin.length;
  const total = 12 + 8 + jb.length + (hasBin ? 8 + bb.length : 0);
  const out = Buffer.alloc(total);
  out.write('glTF', 0, 'ascii'); out.writeUInt32LE(2, 4); out.writeUInt32LE(total, 8);
  let o = 12; out.writeUInt32LE(jb.length, o); out.write('JSON', o + 4, 'ascii'); jb.copy(out, o + 8); o += 8 + jb.length;
  if (hasBin) { out.writeUInt32LE(bb.length, o); out.writeUInt32LE(0x004e4942, o + 4); bb.copy(out, o + 8); }
  return out;
}
function buildGlb(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let c = 0; c < 3; c++) { const v = positions[i + c]; if (v < min[c]) min[c] = v; if (v > max[c]) max[c] = v; }
  const bin = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }],
    buffers: [{ byteLength: positions.byteLength }],
  };
  return encodeGlb(json, bin);
}
function buildB3dm(glb) {
  const h = Buffer.alloc(28);
  h.write('b3dm', 0, 'ascii'); h.writeUInt32LE(1, 4); h.writeUInt32LE(28 + glb.length, 8);
  h.writeUInt32LE(0, 12); h.writeUInt32LE(0, 16); h.writeUInt32LE(0, 20); h.writeUInt32LE(0, 24);
  return Buffer.concat([h, glb]);
}

// Compute ECEF from LLA so the sample lands exactly at the intended location.
const A = 6378137.0, B = 6356752.314245179, E2 = (A * A - B * B) / (A * A);
function llaToEcef(lon, lat, h) {
  const la = lat * Math.PI / 180, lo = lon * Math.PI / 180, s = Math.sin(la);
  const N = A / Math.sqrt(1 - E2 * s * s);
  return [
    (N + h) * Math.cos(la) * Math.cos(lo),
    (N + h) * Math.cos(la) * Math.sin(lo),
    (N * (1 - E2) + h) * s,
  ];
}
const ECEF = llaToEcef(116.4, 39.9, 50); // Beijing
const dir = path.resolve('sample-data');
await mkdir(dir, { recursive: true });
const glb = buildGlb(Float32Array.of(0, 0, 0, 10, 10, 10));
await writeFile(path.join(dir, 'tile.b3dm'), buildB3dm(glb));
const tileset = {
  asset: { version: '1.0' },
  geometricError: 1,
  root: {
    refine: 'ADD',
    boundingVolume: { box: [...ECEF, 5, 0, 0, 0, 5, 0, 0, 0, 5] },
    geometricError: 0,
    transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ECEF[0], ECEF[1], ECEF[2], 1],
    content: { uri: 'tile.b3dm' },
  },
};
await writeFile(path.join(dir, 'tileset.json'), JSON.stringify(tileset, null, 2));
console.log('sample written to', dir);
