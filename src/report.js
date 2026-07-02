// Build the Markdown report (the program's only output, per the confirmed plan).

function fmt(n) {
  if (!Number.isFinite(n)) return 'NaN';
  // drop trailing zeros for readability, keep 3 decimals
  return Number(n.toFixed(3)).toString();
}

function boxRow(name, b) {
  const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  const s = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
  return [
    `| 项 | x | y | z |`,
    `|---|---:|---:|---:|`,
    `| min | ${fmt(b.min[0])} | ${fmt(b.min[1])} | ${fmt(b.min[2])} |`,
    `| max | ${fmt(b.max[0])} | ${fmt(b.max[1])} | ${fmt(b.max[2])} |`,
    `| center | ${fmt(c[0])} | ${fmt(c[1])} | ${fmt(c[2])} |`,
    `| size | ${fmt(s[0])} | ${fmt(s[1])} | ${fmt(s[2])} |`,
  ];
}

export function buildReport(data) {
  const { source, coordSystem, georefNote, tiles, overall, overallLLA, cornerLLA, processed, skipped, total } = data;
  const L = [];

  L.push('# 3D Tiles 模型包围盒报告', '');
  L.push(`- 数据源：${source}`);
  L.push(`- 坐标系：${coordSystem}`);
  L.push(`- 地理配准检测：${georefNote}`);
  L.push(`- 瓦片总数：${total}（成功 ${processed}，跳过 ${skipped}）`);
  L.push('');

  if (overall) {
    L.push('## 总包围盒', '');
    L.push(...boxRow('overall', overall));
    if (georefNote.startsWith('已配准') && overallLLA) {
      L.push('');
      L.push(`- 中心点 LLA：lon=${overallLLA.lon.toFixed(6)}°  lat=${overallLLA.lat.toFixed(6)}°  height=${overallLLA.height.toFixed(2)} m`);
      if (cornerLLA) {
        L.push(`- 8 角点经纬度包络：lon[${cornerLLA.lonMin.toFixed(6)}°, ${cornerLLA.lonMax.toFixed(6)}°]  lat[${cornerLLA.latMin.toFixed(6)}°, ${cornerLLA.latMax.toFixed(6)}°]  height[${cornerLLA.hMin.toFixed(2)} m, ${cornerLLA.hMax.toFixed(2)} m]`);
      }
    }
    L.push('');
  }

  L.push('## 各瓦片实际包围盒', '');
  L.push('| uri | 格式 | min(x,y,z) | max(x,y,z) | size(dx,dy,dz) | 顶点/实例数 |');
  L.push('|---|---|---|---|---|---:|');
  for (const t of tiles) {
    if (!t.box) continue;
    const b = t.box;
    const s = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
    const cnt = t.instances ? `${t.instances} 实例` : (t.vertices || 0);
    L.push(`| ${t.uri} | ${t.fmt} | (${fmt(b.min[0])},${fmt(b.min[1])},${fmt(b.min[2])}) | (${fmt(b.max[0])},${fmt(b.max[1])},${fmt(b.max[2])}) | (${fmt(s[0])},${fmt(s[1])},${fmt(s[2])}) | ${cnt} |`);
  }

  const errs = tiles.filter((t) => t.skipped);
  if (errs.length) {
    L.push('', '## 警告 / 跳过', '');
    for (const t of errs) L.push(`- ${t.uri}：${t.error || t.reason || '跳过'}`);
  }

  L.push('');
  return L.join('\n');
}
