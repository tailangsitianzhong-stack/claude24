// ステージ(壊す対象)の定義。ブロックを並べて作ります。
// ここに関数を足して STAGES に登録すれば、新しいステージが増やせます。
import type { PieceSpec } from './sim.ts';
import { MATS } from './sim.ts';

type Cell = number | [number, number, number];

interface FillOpts {
  color?: number;
  skip?: (cx: number, cy: number, cz: number) => boolean;
  pick?: (i: number, j: number, k: number) => string | undefined; // 位置ごとに素材を変える
}

class Builder {
  out: PieceSpec[] = [];

  /** 直方体の範囲を、だいたい cell の大きさのブロックで敷き詰める */
  fill(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string, cell: Cell, o: FillOpts = {}) {
    const [cx, cy, cz] = typeof cell === 'number' ? [cell, cell, cell] : cell;
    const nx = Math.max(1, Math.round((x1 - x0) / cx));
    const ny = Math.max(1, Math.round((y1 - y0) / cy));
    const nz = Math.max(1, Math.round((z1 - z0) / cz));
    const sx = (x1 - x0) / nx, sy = (y1 - y0) / ny, sz = (z1 - z0) / nz;
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++)
        for (let k = 0; k < nz; k++) {
          const x = x0 + sx * (i + 0.5), y = y0 + sy * (j + 0.5), z = z0 + sz * (k + 0.5);
          if (o.skip && o.skip(x, y, z)) continue;
          const m = o.pick?.(i, j, k) ?? mat;
          const colors = MATS[m].colors;
          this.out.push({ x, y, z, w: sx, h: sy, d: sz, mat: m, color: o.color ?? colors[(i + j * 2 + k * 3) % colors.length] });
        }
  }
}

export interface StageDef {
  id: string;
  name: string;
  icon: string;
  desc: string;
  target: number; // 全部壊したときの合計金額の目安(価値)
  spawn: [number, number];
  camDist: number;
  camPitch: number;
  sky: number;
  fog: number;
  groundA: number;
  groundB: number;
  build: () => PieceSpec[];
}

// ---------------------------------------------------------------- 机
function buildDesk(): PieceSpec[] {
  const b = new Builder();
  // 天板
  b.fill(-0.8, 0.7, -0.4, 0.8, 0.8, 0.4, 'wood', [0.4, 0.1, 0.4]);
  // 脚
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) b.fill(sx * 0.7 - 0.05, 0, sz * 0.32 - 0.05, sx * 0.7 + 0.05, 0.7, sz * 0.32 + 0.05, 'darkwood', [0.1, 0.35, 0.1]);
  // 引き出しユニット
  b.fill(0.2, 0.1, -0.34, 0.64, 0.7, 0.34, 'wood', [0.22, 0.2, 0.17], { pick: (i, j) => (j % 2 === 1 && i === 0 ? 'darkwood' : undefined) });
  // モニター
  b.fill(-0.08, 0.8, -0.05, 0.08, 0.95, 0.05, 'metal', [0.16, 0.15, 0.1]);
  b.fill(-0.35, 0.95, -0.06, 0.35, 1.32, 0.0, 'screen', [0.175, 0.185, 0.06]);
  // 本の山
  b.fill(-0.7, 0.8, -0.3, -0.45, 0.95, -0.05, 'fabric2', [0.25, 0.05, 0.25]);
  b.fill(-0.68, 0.95, -0.28, -0.47, 1.05, -0.07, 'fabric', [0.21, 0.05, 0.21]);
  // 椅子
  b.fill(-0.25, 0.4, 0.55, 0.25, 0.48, 1.05, 'darkwood', [0.25, 0.08, 0.25]);
  b.fill(-0.25, 0.48, 1.0, 0.25, 1.0, 1.08, 'darkwood', [0.25, 0.26, 0.08]);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const cx = sx * 0.2, cz = 0.8 + sz * 0.22;
      b.fill(cx - 0.03, 0, cz - 0.03, cx + 0.03, 0.4, cz + 0.03, 'wood', [0.06, 0.4, 0.06]);
    }
  return b.out;
}

// ---------------------------------------------------------------- ロッカー
function buildLockers(): PieceSpec[] {
  const b = new Builder();
  const lockerW = 0.56, lockerH = 1.8, lockerD = 0.5, pitch = 0.62;
  const locker = (cx: number, cz: number, faceSign: number) => {
    const x0 = cx - lockerW / 2, x1 = cx + lockerW / 2;
    const z0 = cz - lockerD / 2, z1 = cz + lockerD / 2;
    const bodyZ0 = faceSign > 0 ? z0 : z0 + 0.1;
    const bodyZ1 = faceSign > 0 ? z1 - 0.1 : z1;
    // 本体
    b.fill(x0, 0, bodyZ0, x1, lockerH, bodyZ1, 'metal', [0.3, 0.3, 0.4]);
    // 扉(手前の薄い層)
    const fz0 = faceSign > 0 ? z1 - 0.1 : z0;
    const fz1 = faceSign > 0 ? z1 : z0 + 0.1;
    b.fill(x0, 0, fz0, x1, lockerH, fz1, 'metalDark', [0.3, 0.3, 0.1], { pick: (i, j) => (j === 4 ? 'metal' : j === 1 && i === 1 ? 'glass' : undefined) });
  };
  const n = 5;
  for (let i = 0; i < n; i++) {
    const cx = (i - (n - 1) / 2) * pitch;
    locker(cx, -1.8, 1); // 奥の列(手前向き)
    locker(cx, 1.8, -1); // 手前の列(奥向き)
  }
  // ベンチ
  for (const bx of [-0.9, 0.9]) {
    b.fill(bx - 0.6, 0.4, -0.2, bx + 0.6, 0.5, 0.2, 'wood', [0.3, 0.1, 0.2]);
    for (const sx of [-1, 1]) b.fill(bx + sx * 0.5 - 0.05, 0, -0.15, bx + sx * 0.5 + 0.05, 0.4, 0.15, 'darkwood', [0.1, 0.4, 0.3]);
  }
  // ゴミ箱
  b.fill(2.2, 0, -0.2, 2.6, 0.7, 0.2, 'trash', [0.2, 0.2, 0.2]);
  b.fill(-2.6, 0, -0.2, -2.2, 0.7, 0.2, 'trash', [0.2, 0.2, 0.2]);
  return b.out;
}

// ---------------------------------------------------------------- 家
interface Rect { u0: number; u1: number; y0: number; y1: number }

function buildHouse(): PieceSpec[] {
  const b = new Builder();
  const CW = 0.75; // 壁ブロックの大きさ
  const T = 0.3; // 壁の厚み
  const X = 4, Z = 3;

  // 基礎
  b.fill(-X - 0.2, 0, -Z - 0.2, X + 0.2, 0.2, Z + 0.2, 'concrete', [1.05, 0.2, 0.8]);

  // 壁を作る。axis='x' は x方向に伸びる壁(z固定)、'z' は z方向に伸びる壁
  // glass の窓は、壁ブロックの格子に合わせて切り抜いた範囲いっぱいにガラスを入れる
  const wall = (axis: 'x' | 'z', fixed: number, u0: number, u1: number, y0: number, y1: number, mat: string, holes: Rect[], glass: Rect[]) => {
    const inRect = (u: number, y: number, r: Rect) => u > r.u0 && u < r.u1 && y > r.y0 && y < r.y1;
    const nu = Math.max(1, Math.round((u1 - u0) / CW)), ny = Math.max(1, Math.round((y1 - y0) / CW));
    const su = (u1 - u0) / nu, sy = (y1 - y0) / ny;
    const cut = (u: number, y: number) => holes.some((r) => inRect(u, y, r)) || glass.some((r) => inRect(u, y, r));
    if (axis === 'x') b.fill(u0, y0, fixed - T / 2, u1, y1, fixed + T / 2, mat, [CW, CW, T], { skip: (x, y) => cut(x, y) });
    else b.fill(fixed - T / 2, y0, u0, fixed + T / 2, y1, u1, mat, [T, CW, CW], { skip: (_x, y, z) => cut(z, y) });
    for (const g of glass) {
      let iu0 = Infinity, iu1 = -Infinity, jy0 = Infinity, jy1 = -Infinity;
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < ny; j++) {
          const u = u0 + su * (i + 0.5), y = y0 + sy * (j + 0.5);
          if (!inRect(u, y, g)) continue;
          iu0 = Math.min(iu0, u0 + su * i); iu1 = Math.max(iu1, u0 + su * (i + 1));
          jy0 = Math.min(jy0, y0 + sy * j); jy1 = Math.max(jy1, y0 + sy * (j + 1));
        }
      if (iu0 === Infinity) continue;
      if (axis === 'x') b.fill(iu0, jy0, fixed - 0.06, iu1, jy1, fixed + 0.06, 'glass', [0.4, 0.4, 0.12]);
      else b.fill(fixed - 0.06, jy0, iu0, fixed + 0.06, jy1, iu1, 'glass', [0.12, 0.4, 0.4]);
    }
  };

  const story = (y0: number, mat: string, door: boolean) => {
    const y1 = y0 + 3;
    const win = (u: number): Rect => ({ u0: u - 0.7, u1: u + 0.7, y0: y0 + 1.0, y1: y0 + 2.2 });
    const doorRect: Rect = { u0: -0.55, u1: 0.55, y0: y0 - 0.1, y1: y0 + 2.3 };
    // 正面(z=+Z)
    const frontHoles = door ? [doorRect] : [];
    const frontGlass = [win(-2.5), win(2.5)];
    if (!door) frontGlass.push(win(0));
    wall('x', Z, -X - 0.15, X + 0.15, y0, y1, mat, frontHoles, frontGlass);
    // 背面
    wall('x', -Z, -X - 0.15, X + 0.15, y0, y1, mat, [], [win(-2), win(2)]);
    // 左右
    wall('z', -X, -Z + 0.15, Z - 0.15, y0, y1, mat, [], [win(0)]);
    wall('z', X, -Z + 0.15, Z - 0.15, y0, y1, mat, [], [win(0)]);
  };

  story(0.2, 'brick', true);
  // 2階の床
  b.fill(-X - 0.15, 3.2, -Z - 0.15, X + 0.15, 3.4, Z + 0.15, 'plank', [1.0, 0.2, 0.95]);
  story(3.4, 'plaster', false);

  // 屋根(段々)
  for (let i = 0; i < 4; i++) {
    const hz = 3.55 - 0.85 * i;
    b.fill(-X - 0.5, 6.4 + 0.5 * i, -hz, X + 0.5, 6.9 + 0.5 * i, hz, 'roof', [1.5, 0.5, 1.4]);
  }

  // 1階の家具
  b.fill(-3.4, 0.2, -2.4, -1.2, 0.6, -1.5, 'fabric', [0.55, 0.2, 0.45]); // ソファ座面
  b.fill(-3.4, 0.6, -2.4, -1.2, 1.1, -2.1, 'fabric', [0.55, 0.25, 0.15]); // 背もたれ
  b.fill(0.9, 0.7, -0.5, 2.1, 0.8, 0.5, 'darkwood', [0.4, 0.1, 0.33]); // テーブル天板
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) b.fill(1.5 + sx * 0.5 - 0.05, 0.2, sz * 0.4 - 0.05, 1.5 + sx * 0.5 + 0.05, 0.7, sz * 0.4 + 0.05, 'wood', [0.1, 0.25, 0.1]);
  b.fill(3.1, 0.2, -1.0, 3.7, 0.8, 1.0, 'wood', [0.3, 0.3, 0.33]); // TV台
  b.fill(3.3, 0.8, -0.8, 3.45, 1.5, 0.8, 'screen', [0.15, 0.175, 0.2]); // テレビ
  // 2階の家具
  b.fill(-3.6, 3.4, -2.6, -1.6, 3.8, -0.6, 'wood', [0.5, 0.2, 0.5]); // ベッド枠
  b.fill(-3.5, 3.8, -2.5, -1.7, 4.0, -0.7, 'fabric2', [0.45, 0.2, 0.45]); // マットレス
  b.fill(2.9, 3.4, -2.7, 3.8, 5.4, -1.9, 'darkwood', [0.45, 0.45, 0.4]); // クローゼット

  // 庭の柵(正面)
  for (let i = -7; i <= 7; i++) {
    if (Math.abs(i) < 1.5) continue;
    b.fill(i * 0.95 - 0.12, 0, 5.4, i * 0.95 + 0.12, 0.9, 5.52, 'wood', [0.24, 0.45, 0.12]);
  }
  b.fill(-7, 0.55, 5.35, -1.4, 0.65, 5.45, 'darkwood', [0.6, 0.1, 0.1]);
  b.fill(1.4, 0.55, 5.35, 7, 0.65, 5.45, 'darkwood', [0.6, 0.1, 0.1]);
  return b.out;
}

export const STAGES: StageDef[] = [
  {
    id: 'desk', name: '机', icon: '🪑', desc: 'まずは机と椅子から。ハンマーでコツコツ。', target: 300,
    spawn: [0, 3.0], camDist: 4.4, camPitch: 0.68, sky: 0xcfe8f7, fog: 0xcfe8f7, groundA: 0xc9b79a, groundB: 0xbfac8e, build: buildDesk,
  },
  {
    id: 'locker', name: 'ロッカー室', icon: '🗄️', desc: '頑丈な金属ロッカーが10個。鉄球が欲しくなる。', target: 3000,
    spawn: [0, 5.2], camDist: 4.6, camPitch: 0.38, sky: 0xdfe6ee, fog: 0xdfe6ee, groundA: 0xb9bcc4, groundB: 0xaeb1ba, build: buildLockers,
  },
  {
    id: 'house', name: '一軒家', icon: '🏠', desc: '2階建ての家。柱を崩せば屋根ごと落ちる。', target: 24000,
    spawn: [0, 11], camDist: 10.5, camPitch: 0.3, sky: 0xbfe3f5, fog: 0xbfe3f5, groundA: 0x8cc66b, groundB: 0x82bb62, build: buildHouse,
  },
];
