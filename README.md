# ToGetPosition — 3D Tiles 实际模型包围盒计算器

输入一个 3D Tiles 数据集（`tileset.json` 的本地路径或 URL），输出**每个瓦片实际几何的紧致包围盒**与整个模型的**总包围盒**（WGS84 ECEF，地心 x/y/z，米）。

不直接用 `tileset.json` 里的 `boundingVolume`（它是保守盒，通常偏大），而是**逐瓦片解析实际顶点几何**，沿节点层级与瓦片 transform 累乘，计算出紧致的轴对齐包围盒（AABB）。

设计文档：[`方案.md`](./方案.md)。

## 安装

```bash
npm install        # 依赖：gl-matrix、commander；需 Node ≥ 18（v22 已测）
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

进度与摘要打到 stderr，结果只输出**一份 Markdown 报告**。

## 输出（坐标系与报告）

- **坐标系**：WGS84 ECEF（地心 x/y/z，米）。自动检测地理配准——配准则输出 ECEF；未配准则退回 tileset 本地坐标系并在报告中警告。
- 报告含：总包围盒（min/max/center/size）、**中心点 LLA**（经纬度+高程，用于核验落点是否正确）、各瓦片实际包围盒表、警告/跳过列表。
- 支持内容格式：**b3dm、i3dm、glb/gltf**；`cmpt` 复合体会自动展开内部瓦片。（按需求不含 pnts 点云。）

> 关于「高度」：ECEF 包围盒是**地心坐标轴对齐**的，其 z 跨度并不等于模型的真实高度（在纬度较高的宽阔场地上，水平范围会混入地心 z）。报告里的 **中心点 LLA** 才是判断位置是否正确的可靠依据。

### 报告示例

```markdown
## 总包围盒
| 项 | x | y | z |
|---|---:|---:|---:|
| min | -2474746.689 | 4837915.627 | 3327541.961 |
| max | -2473527.302 | 4838771.968 | 3328387.445 |
| size | 1219.387 | 856.342 | 845.484 |

- 中心点 LLA：lon=117.083400°  lat=31.655259°  height=22.30 m（用于核验位置…）

## 各瓦片实际包围盒
| uri | 格式 | min(x,y,z) | max(x,y,z) | size(dx,dy,dz) | 顶点/实例数 |
|---|---|---|---|---|---:|
| NoLod_0.i3dm | i3dm | … | … | (540.961,459.279,430.129) | 79 实例 |
| NoLod_6.b3dm | b3dm | … | … | … | 12345 |
```

## 关键实现细节

- **glTF Y-up → 3D Tiles Z-up**：tile `transform` 映射的是 Z-up 的瓦片本地系（典型为 ENU 朝向），而 glTF 内容是 Y-up。程序会对几何框先做绕 X 轴 +90° 旋转 `(x,y,z)→(x,-z,y)` 再乘 tile transform；不做的话 Y/Z 轴会错位、包围盒偏大约 2 倍。
- **CESIUM_RTC**、glTF 节点 TRS/矩阵层级、i3dm 实例朝向（`EAST_NORTH_UP` / `NORMAL_UP,RIGHT` / `SCALE[_NON_UNIFORM]`）均已处理。
- glTF POSITION 优先用 accessor 的 `min/max`（快路径），缺失时回退到解码 bufferView。

## 正确性验证

以 `tileset.json` 各瓦片的保守 `boundingVolume` 作为基准：对真实数据集（87 瓦片，b3dm+i3dm）逐一核对，**每个计算出的实际框都落在对应保守 boundingVolume 内部（87/87）**，确认几何与坐标变换正确。

## 示例数据

```bash
node scripts/make-sample.mjs          # 生成 sample-data/（北京附近、地理配准的 1 个 b3dm）
node src/index.js sample-data/tileset.json -o sample-data/report.md
# 中心点应落在 lon≈116.40, lat≈39.90
```

## 测试

```bash
npm test        # 等价于 node --test test/smoke.test.js（8 项，含 i3dm batch-table 回归）
```

覆盖：glb 取框、min/max 缺失回退解码、节点 TRS 变换、b3dm 头剥离、i3dm 实例并集/SCALE/batch-table、完整管线（transform + 本地系检测）。

## 工程结构

```
src/
  index.js      CLI 入口（commander），输出仅 Markdown
  pipeline.js   编排：加载 → 逐瓦片算框 → 并集 → 地理配准检测
  tileset.js    解析 tileset.json，递归累乘 transform
  fetch.js      本地/URL 统一抓取 + URI 解析 + 并发池
  geometry.js   分格式：b3dm / i3dm / cmpt / glb / gltf → 瓦片本地紧致 AABB
  gltf.js       手写 glb 解析 + accessor 解码 + 节点 TRS + CESIUM_RTC
  math.js       mat4/box 变换并集、Y-up→Z-up、ECEF↔LLA、i3dm ENU
  report.js     Markdown 报告生成
test/smoke.test.js   端到端测试（自造 glb/b3dm/i3dm + tileset）
scripts/make-sample.mjs   示例数据生成
```

## 已知限制

- glTF 蒙皮/变形目标只算 rest pose 包围盒。
- i3dm 用「模板框逐实例变换并集」近似（树木/灯柱等足够紧致）。
- ECEF 依赖地理配准；未配准数据退回本地系（见 `方案.md` 第 6 节）。
- ECEF 包围盒的 z 跨度不是真实高度（见上文「关于高度」）。
