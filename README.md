# ToGetPosition — 3D Tiles 实际模型包围盒计算器

输入一个 3D Tiles 数据集（`tileset.json` 的路径或 URL），输出**每个瓦片实际几何的紧致包围盒**和**总包围盒**。

不使用 `tileset.json` 里的保守 `boundingVolume`（它通常偏大），而是逐瓦片解析实际顶点几何、累乘节点/瓦片 transform，计算紧致 AABB。

设计详见 [`方案.md`](./方案.md)。

## 安装

```bash
npm install
```

## 使用

```bash
# 本地路径
node src/index.js path/to/tileset.json -o report.md

# HTTP/HTTPS URL
node src/index.js https://example.com/tileset/tileset.json -o report.md

# 选项
#   -o, --out <file>        输出 Markdown 报告（默认 report.md）
#   -c, --concurrency <n>   抓取并发数（默认 12）
```

进度与摘要打印到 stderr，结果只输出一份 Markdown 报告（按方案确认：仅 Markdown）。

## 输出

- **坐标系**：WGS84 ECEF（地心 x/y/z，米）。自动检测地理配准——配准则输出 ECEF；未配准则退回 tileset 本地坐标系并警告。
- 报告含：总包围盒（min/max/center/size + 中心点 LLA + 8 角点经纬度包络）、各瓦片实际包围盒表、警告/跳过列表。
- 支持：**b3dm、i3dm、glb/gltf**（不含 pnts 点云；cmpt 复合体会自动展开内部瓦片）。

## 示例数据

```bash
node scripts/make-sample.mjs          # 生成 sample-data/（北京附近的 1 个 b3dm）
node src/index.js sample-data/tileset.json -o sample-data/report.md
```

## 测试

```bash
npm test        # 等价于 node --test test/smoke.test.js
```

## 已知限制

- glTF 蒙皮/变形目标只算 rest pose 包围盒。
- i3dm 用「模板框逐实例变换并集」近似（树木/灯柱等足够紧致）。
- ECEF 依赖地理配准；未配准数据退回本地系（见 `方案.md` 第 6 节）。
