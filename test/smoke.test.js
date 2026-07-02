// End-to-end smoke tests with synthetic glb / b3dm / i3dm content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseGlb, gltfLocalBox } from '../src/gltf.js';
import { b3dmBox, i3dmBox } from '../src/geometry.js';
import { runPipeline } from '../src/pipeline.js';

// ---------- binary builders ----------
function pad4(buf, fill = 0) {
  const p = (4 - (buf.length % 4)) % 4;
  return p ? Buffer.concat([buf, Buffer.alloc(p, fill)]) : buf;
}

function encodeGlb(json, bin) {
  // glTF spec: JSON chunk padded with 0x20 spaces, BIN chunk with 0x00.
  const jsonBuf = pad4(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
  const binBuf = bin && bin.length ? pad4(Buffer.from(bin)) : Buffer.alloc(0);
  const hasBin = bin && bin.length;
  const total = 12 + 8 + jsonBuf.length + (hasBin ? 8 + binBuf.length : 0);
  const out = Buffer.alloc(total);
  out.write('glTF', 0, 'ascii');
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  let o = 12;
  out.writeUInt32LE(jsonBuf.length, o);
  out.write('JSON', o + 4, 'ascii');
  jsonBuf.copy(out, o + 8);
  o += 8 + jsonBuf.length;
  if (hasBin) {
    out.writeUInt32LE(binBuf.length, o);
    out.writeUInt32LE(0x004e4942, o + 4); // 'BIN\0'
    binBuf.copy(out, o + 8);
  }
  return out;
}

function minMaxOf(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let c = 0; c < 3; c++) {
      const v = positions[i + c];
      if (v < min[c]) min[c] = v;
      if (v > max[c]) max[c] = v;
    }
  }
  return { min, max };
}

function buildGlb(positions, node = {}) {
  const { min, max } = minMaxOf(positions);
  const bin = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const json = {
    asset: { version: '2.0', generator: 'test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }],
    buffers: [{ byteLength: positions.byteLength }],
  };
  return encodeGlb(json, bin);
}

function buildB3dm(glb) {
  const h = Buffer.alloc(28);
  h.write('b3dm', 0, 'ascii');
  h.writeUInt32LE(1, 4);
  h.writeUInt32LE(28 + glb.length, 8);
  h.writeUInt32LE(0, 12); h.writeUInt32LE(0, 16); h.writeUInt32LE(0, 20); h.writeUInt32LE(0, 24);
  return Buffer.concat([h, glb]);
}

function buildI3dm(glb, positions, opts = {}) {
  const n = positions.length / 3;
  const ftJson = pad4(Buffer.from(JSON.stringify({ INSTANCES_LENGTH: n, POSITION: { byteOffset: 0 }, ...opts })));
  const ftBin = pad4(Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength));
  const h = Buffer.alloc(32);
  h.write('i3dm', 0, 'ascii');
  h.writeUInt32LE(1, 4);
  h.writeUInt32LE(32 + ftJson.length + ftBin.length + glb.length, 8);
  h.writeUInt32LE(ftJson.length, 12); // ftJsonLen
  h.writeUInt32LE(ftBin.length, 16);  // ftBinLen
  h.writeUInt32LE(0, 20);             // btJsonLen
  h.writeUInt32LE(0, 24);             // btBinLen
  h.writeUInt32LE(1, 28);             // gltfFormat = embedded glb
  return Buffer.concat([h, ftJson, ftBin, glb]);
}

function bufView(bin) {
  return [{ buffer: bin.buffer, byteOffset: bin.byteOffset }];
}

function close(a, b, eps = 1e-4, msg = '') {
  for (let i = 0; i < a.length; i++) {
    assert.ok(Math.abs(a[i] - b[i]) <= eps, `${msg} idx ${i}: ${a[i]} ~= ${b[i]}`);
  }
}

const NO_CTX = { resolveExternal: () => { throw new Error('no external expected'); }, fetchBytes: async () => null };

// ---------- tests ----------
test('glb box from accessor min/max', () => {
  const glb = buildGlb(Float32Array.of(1, 2, 3, 10, 20, 30, 5, 5, 5));
  const { gltf, bin } = parseGlb(glb);
  const box = gltfLocalBox(gltf, bufView(bin));
  close(box.min, [1, 2, 3]);
  close(box.max, [10, 20, 30]);
});

test('glb box decodes when min/max absent', () => {
  const glb = buildGlb(Float32Array.of(1, 2, 3, 10, 20, 30));
  const { gltf, bin } = parseGlb(glb);
  delete gltf.accessors[0].min;
  delete gltf.accessors[0].max;
  const box = gltfLocalBox(gltf, bufView(bin));
  close(box.min, [1, 2, 3]);
  close(box.max, [10, 20, 30]);
});

test('glb applies node TRS transform', () => {
  const glb = buildGlb(Float32Array.of(0, 0, 0, 1, 1, 1), { translation: [10, 20, 30], scale: [2, 2, 2] });
  const { gltf, bin } = parseGlb(glb);
  const box = gltfLocalBox(gltf, bufView(bin));
  close(box.min, [10, 20, 30]);
  close(box.max, [12, 22, 32]);
});

test('b3dm strips header and yields Z-up tile-local box', () => {
  // glTF Y-up box [1,2,3]-[10,20,30] -> Z-up (x,-z,y) = [1,-30,2]-[10,-3,20]
  const glb = buildGlb(Float32Array.of(1, 2, 3, 10, 20, 30));
  const r = b3dmBox(buildB3dm(glb));
  close(r.box.min, [1, -30, 2]);
  close(r.box.max, [10, -3, 20]);
});

test('i3dm unions instance boxes (no rotation)', async () => {
  // template Z-up box of [0,0,0]-[10,10,10] = [0,-10,0]-[10,0,10]; two instances at x=0,50
  const glb = buildGlb(Float32Array.of(0, 0, 0, 10, 10, 10));
  const positions = Float32Array.of(0, 0, 0, 50, 0, 0);
  const r = await i3dmBox(buildI3dm(glb, positions), NO_CTX);
  close(r.box.min, [0, -10, 0]);
  close(r.box.max, [60, 0, 10]);
  assert.equal(r.instances, 2);
});

test('i3dm honors uniform SCALE', async () => {
  const glb = buildGlb(Float32Array.of(0, 0, 0, 1, 1, 1)); // template 0..1
  const positions = Float32Array.of(0, 0, 0);
  const ftBin = pad4(Buffer.from(Float32Array.of(2).buffer)); // SCALE = 2
  // craft i3dm with SCALE property at byteOffset 0
  const n = 1;
  const ftJson = pad4(Buffer.from(JSON.stringify({ INSTANCES_LENGTH: n, POSITION: { byteOffset: 0 }, SCALE: { byteOffset: 12 } })));
  // positions need 12 bytes; place SCALE after -> offset 12
  const posBin = pad4(Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength));
  const binBody = Buffer.concat([posBin, ftBin]);
  const glbBuf = glb;
  const h = Buffer.alloc(32);
  h.write('i3dm', 0, 'ascii'); h.writeUInt32LE(1, 4);
  h.writeUInt32LE(32 + ftJson.length + binBody.length + glb.length, 8);
  h.writeUInt32LE(ftJson.length, 12); h.writeUInt32LE(binBody.length, 16);
  h.writeUInt32LE(0, 20); h.writeUInt32LE(0, 24); h.writeUInt32LE(1, 28); // gltfFormat embedded
  const r = await i3dmBox(Buffer.concat([h, ftJson, binBody, glbBuf]), NO_CTX);
  // template [0,0,0]-[1,1,1] Z-up = [0,-1,0]-[1,0,1]; SCALE=2 -> [0,-2,0]-[2,0,2]
  close(r.box.min, [0, -2, 0]);
  close(r.box.max, [2, 0, 2]);
});

test('i3dm skips batch table to reach embedded glb (real-world layout)', async () => {
  // Real i3dm: feature table JSON/binary, then a batch table JSON, then the
  // embedded glb; gltfFormat=1 lives at byte 28. This failed before the fix.
  const glb = buildGlb(Float32Array.of(0, 0, 0, 5, 5, 5)); // template 0..5
  const positions = Float32Array.of(10, 0, 0);
  const n = 1;
  const ftJson = pad4(Buffer.from(JSON.stringify({ INSTANCES_LENGTH: n, POSITION: { byteOffset: 0 } })));
  const ftBin = pad4(Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength));
  const btJson = pad4(Buffer.from(JSON.stringify({ name: ['tree-0'] })));
  const h = Buffer.alloc(32);
  h.write('i3dm', 0, 'ascii'); h.writeUInt32LE(1, 4);
  h.writeUInt32LE(32 + ftJson.length + ftBin.length + btJson.length + glb.length, 8);
  h.writeUInt32LE(ftJson.length, 12);
  h.writeUInt32LE(ftBin.length, 16);
  h.writeUInt32LE(btJson.length, 20); // batch table JSON present
  h.writeUInt32LE(0, 24);
  h.writeUInt32LE(1, 28); // gltfFormat embedded
  const r = await i3dmBox(Buffer.concat([h, ftJson, ftBin, btJson, glb]), NO_CTX);
  // template [0,0,0]-[5,5,5] Z-up = [0,-5,0]-[5,0,5]; instance at x=10 -> [10,-5,0]-[15,0,5]
  close(r.box.min, [10, -5, 0]);
  close(r.box.max, [15, 0, 5]);
});

test('full pipeline over a temp tileset (local frame)', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tgp-'));
  try {
    const glb = buildGlb(Float32Array.of(0, 0, 0, 10, 10, 10));
    await writeFile(path.join(dir, 'tile.b3dm'), buildB3dm(glb));
    const tileset = {
      asset: { version: '1.0' },
      geometricError: 1,
      root: {
        refine: 'ADD',
        boundingVolume: { box: [0, 0, 0, 5, 0, 0, 0, 5, 0, 0, 0, 5] },
        geometricError: 0,
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 200, 300, 1],
        content: { uri: 'tile.b3dm' },
      },
    };
    await writeFile(path.join(dir, 'tileset.json'), JSON.stringify(tileset));
    const data = await runPipeline(path.join(dir, 'tileset.json'), { concurrency: 2 });
    assert.equal(data.total, 1);
    assert.equal(data.coordSystem, 'tileset-local');
    // glTF [0,0,0]-[10,10,10] -> Z-up [0,-10,0]-[10,0,10] -> +translate(100,200,300)
    close(data.overall.min, [100, 190, 300]);
    close(data.overall.max, [110, 200, 310]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
