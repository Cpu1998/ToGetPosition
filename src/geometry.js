// Per-format geometry: parse tile content and compute its LOCAL tight AABB
// (in the glTF / instance local frame, before the tile transform is applied).
import { mat4 } from 'gl-matrix';
import { parseGlb, gltfLocalBox, countPositionVertices, COMP, NUMC } from './gltf.js';
import { emptyBox, transformBox, unionInto, isEmpty, eastNorthUpMatrix, YUP_TO_ZUP } from './math.js';

// Rotate a glTF Y-up box into the 3D Tiles Z-up tile-local frame.
const zup = (b) => (b ? transformBox(b, YUP_TO_ZUP) : null);

// 3D Tiles content magics (little-endian uint32 of the ascii tag).
const MAGIC = {
  b3dm: 0x6d643362,
  i3dm: 0x6d643369,
  pnts: 0x73746e70,
  cmpt: 0x74706d63,
  glb: 0x46546c67,
};

export function detectFormat(bytes) {
  if (bytes.byteLength < 4) return 'gltf';
  const dv = new DataView(bytes.buffer, bytes.byteOffset, 4);
  const m = dv.getUint32(0, true);
  for (const [k, v] of Object.entries(MAGIC)) if (m === v) return k;
  return 'gltf'; // assume JSON glTF
}

function buffersFromGlbBin(bin) {
  return [{ buffer: bin.buffer, byteOffset: bin.byteOffset }];
}

// ---- b3dm -----------------------------------------------------------------
export function b3dmBox(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ftJsonLen = dv.getUint32(12, true);
  const ftBinLen = dv.getUint32(16, true);
  const btJsonLen = dv.getUint32(20, true);
  const btBinLen = dv.getUint32(24, true);
  const glbStart = 28 + ftJsonLen + ftBinLen + btJsonLen + btBinLen;
  const { gltf, bin } = parseGlb(bytes.subarray(glbStart));
  return { box: zup(gltfLocalBox(gltf, buffersFromGlbBin(bin))), vertices: countPositionVertices(gltf), instances: 0 };
}

// ---- glb / gltf -----------------------------------------------------------
export function glbBox(bytes) {
  const { gltf, bin } = parseGlb(bytes);
  return { box: zup(gltfLocalBox(gltf, buffersFromGlbBin(bin))), vertices: countPositionVertices(gltf), instances: 0 };
}

export async function gltfJsonBox(bytes, ctx) {
  const gltf = JSON.parse(new TextDecoder().decode(bytes));
  const buffers = await resolveGltfBuffers(gltf, ctx);
  return { box: zup(gltfLocalBox(gltf, buffers)), vertices: countPositionVertices(gltf), instances: 0 };
}

async function resolveGltfBuffers(gltf, ctx) {
  if (!gltf.buffers) return [];
  const buffers = [];
  for (const b of gltf.buffers) {
    if (b.uri == null) {
      buffers.push({ buffer: new ArrayBuffer(0), byteOffset: 0 });
    } else if (/^data:/i.test(b.uri)) {
      const m = dataUriToBytes(b.uri);
      buffers.push({ buffer: m.buffer, byteOffset: m.byteOffset });
    } else {
      const bytes = await ctx.fetchBytes(ctx.resolveExternal(b.uri));
      buffers.push({ buffer: bytes.buffer, byteOffset: bytes.byteOffset });
    }
  }
  return buffers;
}

function dataUriToBytes(uri) {
  const comma = uri.indexOf(',');
  const meta = uri.slice(5, comma);
  const data = uri.slice(comma + 1);
  if (meta.includes(';base64')) {
    return Buffer.from(data, 'base64');
  }
  return Buffer.from(decodeURIComponent(data), 'latin1');
}

// ---- i3dm -----------------------------------------------------------------
export async function i3dmBox(bytes, ctx) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // i3dm header is 32 bytes: magic, version, byteLength, ftJsonLen, ftBinLen,
  // btJsonLen, btBinLen, gltfFormat. (gltfFormat is at byte 28, NOT 20.)
  const ftJsonLen = dv.getUint32(12, true);
  const ftBinLen = dv.getUint32(16, true);
  const btJsonLen = dv.getUint32(20, true);
  const btBinLen = dv.getUint32(24, true);
  const gltfFormat = dv.getUint32(28, true); // 1 = embedded glb, 0 = external uri
  const headerLen = 32;
  const ftJson = JSON.parse(
    new TextDecoder().decode(bytes.subarray(headerLen, headerLen + ftJsonLen)).replace(/\0+$/, '')
  );
  const ftBinOff = headerLen + ftJsonLen;
  const ftBin = bytes.subarray(ftBinOff, ftBinOff + ftBinLen);
  const glbStart = ftBinOff + ftBinLen + btJsonLen + btBinLen;

  let gltf, buffers;
  if (gltfFormat === 1) {
    const parsed = parseGlb(bytes.subarray(glbStart));
    gltf = parsed.gltf;
    buffers = buffersFromGlbBin(parsed.bin);
  } else {
    const uri = ctx.resolveExternal(ftJson.glTFURL);
    const extBytes = await ctx.fetchBytes(uri);
    if (detectFormat(extBytes) === 'glb') {
      const parsed = parseGlb(extBytes);
      gltf = parsed.gltf;
      buffers = buffersFromGlbBin(parsed.bin);
    } else {
      gltf = JSON.parse(new TextDecoder().decode(extBytes));
      buffers = await resolveGltfBuffers(gltf, { ...ctx, baseUri: uri });
    }
  }
  return i3dmFromTemplate(gltf, buffers, ftJson, ftBin);
}

function readBinProp(ftBin, byteOffset, ct, type, count) {
  const ctor = COMP[ct];
  const nc = NUMC[type];
  return new ctor(ftBin.buffer, ftBin.byteOffset + byteOffset, count * nc);
}

function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function setColumns(R, c0, c1, c2) {
  R[0] = c0[0]; R[1] = c0[1]; R[2] = c0[2]; R[3] = 0;
  R[4] = c1[0]; R[5] = c1[1]; R[6] = c1[2]; R[7] = 0;
  R[8] = c2[0]; R[9] = c2[1]; R[10] = c2[2]; R[11] = 0;
  R[12] = 0; R[13] = 0; R[14] = 0; R[15] = 1;
  return R;
}

function i3dmFromTemplate(gltf, buffers, ftJson, ftBin) {
  const n = ftJson.INSTANCES_LENGTH || 0;
  const templateBox = zup(gltfLocalBox(gltf, buffers));
  const vertices = countPositionVertices(gltf);
  if (!templateBox || n === 0) return { box: null, vertices, instances: n };

  const positions = ftJson.POSITION
    ? readBinProp(ftBin, ftJson.POSITION.byteOffset, 5126, 'VEC3', n)
    : null;
  if (!positions) return { box: null, vertices, instances: n };

  const enu = !!ftJson.EAST_NORTH_UP;
  const scales = ftJson.SCALE ? readBinProp(ftBin, ftJson.SCALE.byteOffset, 5126, 'SCALAR', n) : null;
  const scalesNU = ftJson.SCALE_NON_UNIFORM ? readBinProp(ftBin, ftJson.SCALE_NON_UNIFORM.byteOffset, 5126, 'VEC3', n) : null;
  const upArr = ftJson.NORMAL_UP ? readBinProp(ftBin, ftJson.NORMAL_UP.byteOffset, 5126, 'VEC3', n) : null;
  const rightArr = ftJson.NORMAL_RIGHT ? readBinProp(ftBin, ftJson.NORMAL_RIGHT.byteOffset, 5126, 'VEC3', n) : null;

  const out = emptyBox();
  const S = mat4.create(), R = mat4.create(), T = mat4.create(), tmp = mat4.create();
  for (let i = 0; i < n; i++) {
    const px = positions[i * 3], py = positions[i * 3 + 1], pz = positions[i * 3 + 2];
    let sx = 1, sy = 1, sz = 1;
    if (scales) { sx = sy = sz = scales[i]; }
    if (scalesNU) { sx *= scalesNU[i * 3]; sy *= scalesNU[i * 3 + 1]; sz *= scalesNU[i * 3 + 2]; }
    mat4.fromScaling(S, [sx, sy, sz]);

    if (enu) {
      // eastNorthUpMatrix already = T(position) * R_ENU ; apply scale first.
      mat4.multiply(tmp, eastNorthUpMatrix([px, py, pz]), S);
    } else if (upArr && rightArr) {
      const right = [rightArr[i * 3], rightArr[i * 3 + 1], rightArr[i * 3 + 2]];
      const up = [upArr[i * 3], upArr[i * 3 + 1], upArr[i * 3 + 2]];
      setColumns(R, right, up, cross3(right, up));
      mat4.multiply(tmp, R, S);
      mat4.fromTranslation(T, [px, py, pz]);
      mat4.multiply(tmp, T, tmp);
    } else {
      mat4.fromTranslation(T, [px, py, pz]);
      mat4.multiply(tmp, T, S);
    }
    unionInto(out, transformBox(templateBox, tmp));
  }
  return { box: isEmpty(out) ? null : out, vertices, instances: n };
}

// ---- cmpt (composite) -----------------------------------------------------
export async function cmptBox(bytes, ctx) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tilesLen = dv.getUint32(12, true);
  let off = 16; // cmpt header: magic, version, byteLength, tilesLength
  const out = emptyBox();
  let vertices = 0, instances = 0;
  for (let i = 0; i < tilesLen; i++) {
    const innerLen = dv.getUint32(off + 8, true);
    const inner = bytes.subarray(off, off + innerLen);
    const fmt = detectFormat(inner);
    let r = null;
    if (fmt === 'b3dm') r = b3dmBox(inner);
    else if (fmt === 'glb') r = glbBox(inner);
    else if (fmt === 'i3dm') r = await i3dmBox(inner, ctx);
    else if (fmt === 'cmpt') r = await cmptBox(inner, ctx);
    if (r && r.box) unionInto(out, r.box);
    vertices += (r && r.vertices) || 0;
    instances += (r && r.instances) || 0;
    off += innerLen;
  }
  return { box: isEmpty(out) ? null : out, vertices, instances };
}
