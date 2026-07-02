// Matrix / AABB / geodetic helpers. gl-matrix is column-major.
import { mat4, vec3 } from 'gl-matrix';

export { mat4, vec3 };

// WGS84 ellipsoid
export const WGS84_A = 6378137.0;
export const WGS84_B = 6356752.314245179;

// ---- AABB -----------------------------------------------------------------

export function emptyBox() {
  return { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
}

// glTF is right-handed Y-up; 3D Tiles tile-local frame is Z-up. The tile
// transform maps the Z-up tile-local frame to the parent, so glTF content must
// be rotated +90° about X (maps (x,y,z) -> (x,-z,y)) before the tile transform.
export const YUP_TO_ZUP = [
  1, 0, 0, 0,
  0, 0, 1, 0,
  0, -1, 0, 0,
  0, 0, 0, 1,
];

export function isEmpty(b) {
  return !b || b.min[0] > b.max[0];
}

export function boxCenter(b) {
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
}

export function boxSize(b) {
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

export function extendPoint(box, p) {
  if (p[0] < box.min[0]) box.min[0] = p[0];
  if (p[1] < box.min[1]) box.min[1] = p[1];
  if (p[2] < box.min[2]) box.min[2] = p[2];
  if (p[0] > box.max[0]) box.max[0] = p[0];
  if (p[1] > box.max[1]) box.max[1] = p[1];
  if (p[2] > box.max[2]) box.max[2] = p[2];
  return box;
}

export function unionInto(target, box) {
  if (isEmpty(box)) return target;
  extendPoint(target, box.min);
  extendPoint(target, box.max);
  return target;
}

export function unionBoxes(boxes) {
  const out = emptyBox();
  for (const b of boxes) unionInto(out, b);
  return out;
}

const _c = [0, 0, 0];
// Transform a box by a 4x4 matrix -> tight AABB of the 8 transformed corners.
export function transformBox(box, m) {
  const out = emptyBox();
  if (isEmpty(box)) return out;
  for (let i = 0; i < 8; i++) {
    _c[0] = (i & 1) ? box.max[0] : box.min[0];
    _c[1] = (i & 2) ? box.max[1] : box.min[1];
    _c[2] = (i & 4) ? box.max[2] : box.min[2];
    vec3.transformMat4(_c, _c, m);
    extendPoint(out, _c);
  }
  return out;
}

// ---- Geodesy --------------------------------------------------------------

// ECEF (x,y,z, meters, WGS84) -> {lon,lat} in degrees, height in meters.
export function ecefToLla(x, y, z) {
  const a = WGS84_A, b = WGS84_B;
  const a2 = a * a, b2 = b * b;
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  const e2 = (a2 - b2) / a2;
  let lat = Math.atan2(z, p * (a / b)); // initial estimate
  let height = 0;
  for (let k = 0; k < 6; k++) {
    const s = Math.sin(lat);
    const N = a / Math.sqrt(1 - e2 * s * s);
    height = p / Math.cos(lat) - N;
    lat = Math.atan2(z, p * (1 - e2 * N / (N + height)));
  }
  return { lon: lon * 180 / Math.PI, lat: lat * 180 / Math.PI, height };
}

// Geodetic surface normal at point p (approx, for points near the ellipsoid).
export function geodeticSurfaceNormal(p) {
  const x = p[0] / (WGS84_A * WGS84_A);
  const y = p[1] / (WGS84_A * WGS84_A);
  const z = p[2] / (WGS84_B * WGS84_B);
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm3(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

// Column-major 4x4 mapping local ENU -> ECEF, with translation = origin.
// Used for i3dm EAST_NORTH_UP instance orientation.
export function eastNorthUpMatrix(origin) {
  const up = geodeticSurfaceNormal(origin);
  let east = cross3([0, 0, 1], up);
  if (Math.hypot(east[0], east[1], east[2]) < 1e-9) east = cross3([0, 1, 0], up);
  east = norm3(east);
  const north = norm3(cross3(up, east));
  return [
    east[0], east[1], east[2], 0,
    north[0], north[1], north[2], 0,
    up[0], up[1], up[2], 0,
    origin[0], origin[1], origin[2], 1,
  ];
}
