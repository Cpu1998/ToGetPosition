// Minimal glTF 2.0 binary (glb) parser + accessor decoding + tight AABB.
// Reads accessor.min/max (fast path, required by spec for POSITION) and falls
// back to decoding the buffer view.
import { mat4 } from 'gl-matrix';
import { emptyBox, transformBox, unionInto, isEmpty } from './math.js';

export const COMP = {
  5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array,
  5124: Int32Array, 5125: Uint32Array, 5126: Float32Array,
};
export const NUMC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

const GLB_MAGIC = 0x46546c67;   // 'glTF'
const CHUNK_JSON = 0x4e4f534a;  // 'JSON'
const CHUNK_BIN = 0x004e4942;   // 'BIN\0'

// Parse a .glb into { gltf, bin } where bin is a Uint8Array over the glb's buffer.
export function parseGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12 || dv.getUint32(0, true) !== GLB_MAGIC) {
    throw new Error('Not a glb (bad magic)');
  }
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new Error(`Unsupported glb version ${version} (only v2)`);
  const total = dv.getUint32(8, true);
  let off = 12;
  let json = null, bin = null;
  while (off + 8 <= total) {
    const clen = dv.getUint32(off, true);
    const ctype = dv.getUint32(off + 4, true);
    const start = bytes.byteOffset + off + 8;
    if (ctype === CHUNK_JSON) {
      // Spec pads the JSON chunk with 0x20 spaces; tolerate 0x00 padding too
      // by cutting at the first null byte (valid JSON contains none).
      const txt = new TextDecoder().decode(new Uint8Array(bytes.buffer, start, clen));
      json = JSON.parse(txt.replace(/\0[\s\S]*$/, ''));
    } else if (ctype === CHUNK_BIN) {
      bin = new Uint8Array(bytes.buffer, start, clen);
    }
    off += 8 + clen;
  }
  if (!json) throw new Error('glb missing JSON chunk');
  return { gltf: json, bin: bin || new Uint8Array(0) };
}

// Return a typed array view for an accessor's data (handles interleaved buffer views).
export function getAccessorData(gltf, accessorIndex, buffers) {
  const acc = gltf.accessors[accessorIndex];
  if (!acc || acc.bufferView == null) return null; // sparse-only unsupported
  const bv = gltf.bufferViews[acc.bufferView];
  const buf = buffers[bv.buffer];
  if (!buf) return null;
  const ctor = COMP[acc.componentType];
  if (!ctor) return null;
  const nc = NUMC[acc.type] || 0;
  const baseByte = (buf.byteOffset || 0) + (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const stride = bv.byteStride || 0;
  if (stride && stride !== nc * ctor.BYTES_PER_ELEMENT) {
    // Interleaved: pack into a contiguous array.
    const dv = new DataView(buf.buffer, baseByte, stride * (acc.count - 1) + nc * ctor.BYTES_PER_ELEMENT);
    const out = new ctor(nc * acc.count);
    for (let i = 0; i < acc.count; i++) {
      for (let c = 0; c < nc; c++) {
        out[i * nc + c] = readComp(dv, acc.componentType, i * stride + c * ctor.BYTES_PER_ELEMENT);
      }
    }
    return { arr: out, nc, count: acc.count };
  }
  const arr = new ctor(buf.buffer, baseByte, nc * acc.count);
  return { arr, nc, count: acc.count };
}

function readComp(dv, ct, off) {
  switch (ct) {
    case 5126: return dv.getFloat32(off, true);
    case 5123: return dv.getUint16(off, true);
    case 5121: return dv.getUint8(off);
    case 5122: return dv.getInt16(off, true);
    case 5120: return dv.getInt8(off);
    case 5125: return dv.getUint32(off, true);
    case 5124: return dv.getInt32(off, true);
    default: return 0;
  }
}

// Local AABB (min/max) of a POSITION accessor in the accessor's own frame.
export function accessorLocalBox(gltf, idx, buffers) {
  const acc = gltf.accessors[idx];
  if (!acc) return null;
  if (Array.isArray(acc.min) && Array.isArray(acc.max)) {
    return { min: acc.min.slice(0, 3), max: acc.max.slice(0, 3) };
  }
  const data = getAccessorData(gltf, idx, buffers);
  if (!data) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < data.count; i++) {
    for (let c = 0; c < 3; c++) {
      const v = data.arr[i * data.nc + c];
      if (v < min[c]) min[c] = v;
      if (v > max[c]) max[c] = v;
    }
  }
  return { min, max };
}

function getRtcCenter(gltf) {
  const ext = gltf.extensions && gltf.extensions['CESIUM_RTC'];
  return ext && ext.center ? ext.center : null;
}

export function countPositionVertices(gltf) {
  let n = 0;
  if (!gltf.meshes) return 0;
  for (const mesh of gltf.meshes) {
    for (const prim of mesh.primitives) {
      const pi = prim.attributes && prim.attributes.POSITION;
      if (pi != null && gltf.accessors[pi]) n += gltf.accessors[pi].count;
    }
  }
  return n;
}

// Tight AABB of a whole glTF in its local frame, walking the node hierarchy
// (TRS/matrix) and folding in CESIUM_RTC.
export function gltfLocalBox(gltf, buffers) {
  const rtc = getRtcCenter(gltf);
  const out = emptyBox();
  const m = mat4.create();
  for (const ni of resolveRootNodes(gltf)) walkNode(gltf, buffers, ni, m, rtc, out);
  return isEmpty(out) ? null : out;
}

function resolveRootNodes(gltf) {
  if (gltf.scenes && gltf.scene != null && gltf.scenes[gltf.scene] && gltf.scenes[gltf.scene].nodes) {
    return gltf.scenes[gltf.scene].nodes;
  }
  if (gltf.nodes) return gltf.nodes.map((_, i) => i);
  return [];
}

function walkNode(gltf, buffers, nodeIndex, parent, rtc, out) {
  const node = gltf.nodes[nodeIndex];
  if (!node) return;
  const local = mat4.create();
  if (node.matrix) {
    for (let i = 0; i < 16; i++) local[i] = node.matrix[i];
  } else {
    mat4.fromRotationTranslationScale(
      local,
      node.rotation || [0, 0, 0, 1],
      node.translation || [0, 0, 0],
      node.scale || [1, 1, 1]
    );
  }
  const world = mat4.create();
  mat4.multiply(world, parent, local);

  if (node.mesh != null && gltf.meshes) {
    const mesh = gltf.meshes[node.mesh];
    if (mesh) {
      for (const prim of mesh.primitives) {
        const pi = prim.attributes && prim.attributes.POSITION;
        if (pi == null) continue;
        const lb = accessorLocalBox(gltf, pi, buffers);
        if (!lb) continue;
        if (rtc) {
          for (let c = 0; c < 3; c++) { lb.min[c] += rtc[c]; lb.max[c] += rtc[c]; }
        }
        unionInto(out, transformBox(lb, world));
      }
    }
  }
  if (node.children) for (const c of node.children) walkNode(gltf, buffers, c, world, rtc, out);
}
