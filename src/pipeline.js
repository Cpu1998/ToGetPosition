// Orchestration: load tileset, compute per-tile tight AABB (in the tileset frame,
// which is ECEF for georeferenced data), union into an overall box, detect
// georeferencing.
import { loadTileset } from './tileset.js';
import { fetchBytes, resolveUri, pMap } from './fetch.js';
import { detectFormat, b3dmBox, glbBox, gltfJsonBox, i3dmBox, cmptBox } from './geometry.js';
import { transformBox, unionBoxes, boxCenter, ecefToLla } from './math.js';

const ECEF_MAG = 1e6; // coordinates above this magnitude are treated as ECEF.

export async function runPipeline(source, { concurrency = 12, onProgress } = {}) {
  const { tiles, rootTransform, rootBoundingVolume } = await loadTileset(source);
  const total = tiles.length;
  let processed = 0, skipped = 0, done = 0;

  const results = await pMap(tiles, concurrency, async (t) => {
    const tileUri = resolveUri(source, t.uri);
    const ctx = {
      resolveExternal: (rel) => resolveUri(tileUri, rel),
      fetchBytes,
    };
    try {
      const bytes = await fetchBytes(tileUri);
      const fmt = detectFormat(bytes);
      let r = null;
      if (fmt === 'b3dm') r = b3dmBox(bytes);
      else if (fmt === 'glb') r = glbBox(bytes);
      else if (fmt === 'gltf') r = await gltfJsonBox(bytes, ctx);
      else if (fmt === 'i3dm') r = await i3dmBox(bytes, ctx);
      else if (fmt === 'cmpt') r = await cmptBox(bytes, ctx);
      else if (fmt === 'pnts') {
        skipped++;
        return { uri: t.uri, fmt, skipped: true, reason: 'pnts 点云暂不支持（已按方案排除）' };
      } else {
        skipped++;
        return { uri: t.uri, fmt, skipped: true, reason: '未知格式' };
      }
      if (!r || !r.box) {
        skipped++;
        return { uri: t.uri, fmt, skipped: true, reason: '无法计算几何（无 POSITION）' };
      }
      processed++;
      return {
        uri: t.uri, fmt,
        box: transformBox(r.box, t.transform),
        vertices: r.vertices || 0,
        instances: r.instances || 0,
      };
    } catch (e) {
      skipped++;
      return { uri: t.uri, error: e.message, skipped: true };
    } finally {
      done++;
      if (onProgress) onProgress(done, total);
    }
  });

  const ok = results.filter((r) => r.box);
  const overall = ok.length ? unionBoxes(ok.map((r) => r.box)) : null;

  // Georeference detection.
  const rootMag = rootTransform ? Math.hypot(rootTransform[12], rootTransform[13], rootTransform[14]) : 0;
  const hasRegion = !!(rootBoundingVolume && rootBoundingVolume.region);
  const center = overall ? boxCenter(overall) : [0, 0, 0];
  const centerMag = Math.hypot(center[0], center[1], center[2]);
  const georef = hasRegion || rootMag > ECEF_MAG || centerMag > ECEF_MAG;
  const coordSystem = georef ? 'WGS84-ECEF' : 'tileset-local';

  let overallLLA = null, cornerLLA = null;
  if (georef && overall) {
    overallLLA = ecefToLla(center[0], center[1], center[2]);
    let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity, hMin = Infinity, hMax = -Infinity;
    for (let i = 0; i < 8; i++) {
      const x = (i & 1) ? overall.max[0] : overall.min[0];
      const y = (i & 2) ? overall.max[1] : overall.min[1];
      const z = (i & 4) ? overall.max[2] : overall.min[2];
      const l = ecefToLla(x, y, z);
      lonMin = Math.min(lonMin, l.lon); lonMax = Math.max(lonMax, l.lon);
      latMin = Math.min(latMin, l.lat); latMax = Math.max(latMax, l.lat);
      hMin = Math.min(hMin, l.height); hMax = Math.max(hMax, l.height);
    }
    cornerLLA = { lonMin, lonMax, latMin, latMax, hMin, hMax };
  }

  const georefNote = georef
    ? (hasRegion
        ? '已配准（root 含 boundingVolume.region）'
        : rootMag > ECEF_MAG
          ? '已配准（root transform 平移量级 ≈ ECEF）'
          : '已配准（结果中心点量级 ≈ ECEF）')
    : '未检测到配准，已退回 tileset 本地坐标系（ECEF 在此无意义）';

  return {
    source, tiles: results, overall,
    coordSystem, georef, georefNote, overallLLA, cornerLLA,
    processed, skipped, total,
  };
}
