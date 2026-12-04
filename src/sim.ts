// 物理 + 破壊ロジック(描画に依存しない部分)。
// Node でもテストできるように three には依存させていません。
import RAPIER from '@dimforge/rapier3d-compat';

export type SoundKind = 'wood' | 'hard' | 'glass' | 'metal';

export interface MatDef {
  id: string;
  colors: number[];
  density: number;
  hp: number; // 0.5m立方ブロック1個あたりの耐久
  price: number; // 体積あたりの価値の重み
  span: number; // 支えなしで横に張り出せるブロック数
  sound: SoundKind;
}

export const MATS: Record<string, MatDef> = {
  wood: { id: 'wood', colors: [0xb5834f, 0xa8773f, 0xc08f58], density: 40, hp: 55, price: 1, span: 3, sound: 'wood' },
  darkwood: { id: 'darkwood', colors: [0x7a5230, 0x6e4a2b], density: 45, hp: 65, price: 1.3, span: 3, sound: 'wood' },
  plank: { id: 'plank', colors: [0xcfa56e, 0xc49a62], density: 30, hp: 45, price: 0.8, span: 6, sound: 'wood' },
  brick: { id: 'brick', colors: [0xc4623f, 0xb85a38, 0xcc6c48], density: 55, hp: 110, price: 1.2, span: 3, sound: 'hard' },
  plaster: { id: 'plaster', colors: [0xf1e7d3, 0xe9dec7, 0xf5ecdc], density: 40, hp: 85, price: 1, span: 3, sound: 'hard' },
  concrete: { id: 'concrete', colors: [0xb9b9b9, 0xababab, 0xc2c2c2], density: 70, hp: 190, price: 1.1, span: 10, sound: 'hard' },
  metal: { id: 'metal', colors: [0x5f8fb5, 0x5788ae, 0x6a9bc2], density: 50, hp: 120, price: 1.6, span: 4, sound: 'metal' },
  metalDark: { id: 'metalDark', colors: [0x3f6a8c, 0x3a6384], density: 50, hp: 120, price: 1.6, span: 4, sound: 'metal' },
  glass: { id: 'glass', colors: [0xa9dcf0, 0x9bd3ea], density: 15, hp: 14, price: 3, span: 1.5, sound: 'glass' },
  roof: { id: 'roof', colors: [0x8d3b3b, 0x7f3333, 0x964343], density: 35, hp: 70, price: 1, span: 7, sound: 'hard' },
  screen: { id: 'screen', colors: [0x24313f, 0x2d3c4e], density: 20, hp: 20, price: 3, span: 3, sound: 'glass' },
  fabric: { id: 'fabric', colors: [0x6c8ebf, 0x7a9acb], density: 15, hp: 25, price: 1.2, span: 4, sound: 'wood' },
  fabric2: { id: 'fabric2', colors: [0xd96f6f, 0xe07c7c], density: 15, hp: 25, price: 1.2, span: 4, sound: 'wood' },
  trash: { id: 'trash', colors: [0x6d7a6a, 0x7b8878], density: 20, hp: 30, price: 0.8, span: 3, sound: 'metal' },
};

export interface PieceSpec {
  x: number; y: number; z: number; // 中心
  w: number; h: number; d: number;
  mat: string;
  color?: number;
}

export interface Piece {
  id: number;
  mat: MatDef;
  color: number;
  w: number; h: number; d: number;
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
  state: 0 | 1 | 2; // 0=固定 1=バラバラ 2=粉砕
  hp: number; maxHp: number;
  value: number; paid: number;
  mass: number; thresh: number; radius: number;
  grounded: boolean;
  nb: number[];
  body: RAPIER.RigidBody | null;
  col: RAPIER.Collider | null;
  moved: boolean;
}

export interface SimHooks {
  pay(amount: number, x: number, y: number, z: number): void;
  loose(p: Piece): void;
  destroy(p: Piece): void;
  impact(p: Piece, amount: number): void;
  cleared(): void;
}

export interface Proj {
  body: RAPIER.RigidBody;
  mul: number; // 威力の倍率(強化込み)
  vx: number; vy: number; vz: number; // 直前の速度
  cool: number; // 連続ヒットの抑制(秒)
}

export const GRAVITY = -14;
export const DT = 1 / 60;
export const CLEAR_RATIO = 0.8;
const DMG_K = 0.22; // 接触の衝撃 → ダメージ
const LOOSE_HP_RATIO = 0.55; // 耐久がこれ以下になるとバラバラになる

export const GROUP_PLAYER = (0x0002 << 16) | 0xfffb; // 飛び道具とは当たらない
export const GROUP_PROJ = (0x0004 << 16) | 0xfffd; // プレイヤーとは当たらない

export class Sim {
  world: RAPIER.World;
  eq: RAPIER.EventQueue;
  hooks: SimHooks;
  pieces: Piece[] = [];
  colMap = new Map<number, Piece>();
  projs = new Map<number, Proj>(); // 鉄球などの飛び道具(コライダーのhandleで引く)
  playerHandle = -1;
  looseCount = 0;
  dmgMul = 1;
  incomeMul = 1;
  clearedFlag = false;
  supportDirty = false;
  onStarted: (h1: number, h2: number) => void = () => {};
  private acc = 0;
  private groundBody: RAPIER.RigidBody;

  constructor(hooks: SimHooks) {
    this.hooks = hooks;
    this.world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    this.world.timestep = DT;
    this.eq = new RAPIER.EventQueue(true);
    this.groundBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1, 0));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(300, 1, 300).setFriction(0.9).setRestitution(0.05), this.groundBody);
  }

  get progress() {
    return this.pieces.length ? this.looseCount / this.pieces.length : 0;
  }

  clearStage() {
    for (const p of this.pieces) {
      if (p.body) {
        this.world.removeRigidBody(p.body);
        p.body = null;
      }
    }
    this.pieces = [];
    this.colMap.clear();
    this.looseCount = 0;
    this.clearedFlag = false;
    this.supportDirty = false;
  }

  /** 構造物を読み込む。target は全パーツの合計価値(これに合わせて正規化する)。 */
  loadStage(specs: PieceSpec[], target: number) {
    this.clearStage();
    let rawTotal = 0;
    for (const s of specs) rawTotal += s.w * s.h * s.d * MATS[s.mat].price;
    const norm = target / rawTotal;

    specs.forEach((s, i) => {
      const mat = MATS[s.mat];
      const vol = s.w * s.h * s.d;
      const mass = vol * mat.density;
      const hpScale = Math.min(2.5, Math.max(0.35, Math.sqrt(vol / 0.125)));
      const maxHp = mat.hp * hpScale;
      const thresh = Math.max(300, 26 * mass * -GRAVITY);
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(s.x, s.y, s.z).setLinearDamping(0.12).setAngularDamping(0.5),
      );
      const col = this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(s.w / 2, s.h / 2, s.d / 2)
          .setDensity(mat.density)
          .setFriction(0.8)
          .setRestitution(0.08)
          .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
          .setContactForceEventThreshold(thresh),
        body,
      );
      const p: Piece = {
        id: i,
        mat,
        color: s.color ?? mat.colors[(i * 7 + Math.floor(s.x * 3) + Math.floor(s.y * 5)) % mat.colors.length],
        w: s.w, h: s.h, d: s.d,
        x: s.x, y: s.y, z: s.z,
        qx: 0, qy: 0, qz: 0, qw: 1,
        state: 0,
        hp: maxHp, maxHp,
        value: vol * mat.price * norm, paid: 0,
        mass, thresh,
        radius: 0.5 * Math.sqrt(s.w * s.w + s.h * s.h + s.d * s.d),
        grounded: s.y - s.h / 2 <= 0.03,
        nb: [],
        body, col,
        moved: false,
      };
      this.pieces.push(p);
      this.colMap.set(col.handle, p);
    });
    this.buildAdjacency();
  }

  private buildAdjacency() {
    const EPS = 0.04;
    const CELL = 1.5;
    const buckets = new Map<string, number[]>();
    const key = (i: number, j: number, k: number) => i + ',' + j + ',' + k;
    for (const p of this.pieces) {
      const i0 = Math.floor((p.x - p.w / 2 - EPS) / CELL), i1 = Math.floor((p.x + p.w / 2 + EPS) / CELL);
      const j0 = Math.floor((p.y - p.h / 2 - EPS) / CELL), j1 = Math.floor((p.y + p.h / 2 + EPS) / CELL);
      const k0 = Math.floor((p.z - p.d / 2 - EPS) / CELL), k1 = Math.floor((p.z + p.d / 2 + EPS) / CELL);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++)
          for (let k = k0; k <= k1; k++) {
            const kk = key(i, j, k);
            let b = buckets.get(kk);
            if (!b) buckets.set(kk, (b = []));
            b.push(p.id);
          }
    }
    const seen = new Set<number>();
    const N = this.pieces.length;
    for (const b of buckets.values()) {
      for (let a = 0; a < b.length; a++) {
        for (let c = a + 1; c < b.length; c++) {
          const A = this.pieces[b[a]], B = this.pieces[b[c]];
          const lo = Math.min(A.id, B.id), hi = Math.max(A.id, B.id);
          const pk = lo * N + hi;
          if (seen.has(pk)) continue;
          seen.add(pk);
          const ox = (A.w + B.w) / 2 - Math.abs(A.x - B.x);
          const oy = (A.h + B.h) / 2 - Math.abs(A.y - B.y);
          const oz = (A.d + B.d) / 2 - Math.abs(A.z - B.z);
          if (ox < -EPS || oy < -EPS || oz < -EPS) continue;
          let big = 0;
          if (ox > 0.02) big++;
          if (oy > 0.02) big++;
          if (oz > 0.02) big++;
          if (big < 2) continue;
          A.nb.push(B.id);
          B.nb.push(A.id);
        }
      }
    }
  }

  // ---------- ステップ ----------

  /** 経過時間 dt だけ進める(固定刻み)。戻り値: 実行したステップ数 */
  update(dt: number): number {
    this.acc = Math.min(this.acc + dt, DT * 3);
    let n = 0;
    while (this.acc >= DT) {
      this.acc -= DT;
      this.step();
      n++;
    }
    if (this.supportDirty) {
      this.supportDirty = false;
      this.recomputeSupport();
    }
    this.syncBodies();
    return n;
  }

  private forceEvents: Array<[number, number, number]> = [];
  private startEvents: Array<[number, number]> = [];

  step() {
    for (const pr of this.projs.values()) {
      const v = pr.body.linvel();
      pr.vx = v.x; pr.vy = v.y; pr.vz = v.z;
      if (pr.cool > 0) pr.cool -= DT;
    }
    this.world.step(this.eq);
    this.forceEvents.length = 0;
    this.startEvents.length = 0;
    this.eq.drainContactForceEvents((e) => {
      this.forceEvents.push([e.collider1(), e.collider2(), e.totalForceMagnitude()]);
    });
    this.eq.drainCollisionEvents((h1, h2, started) => {
      if (started) this.startEvents.push([h1, h2]);
    });
    for (const [h1, h2, F] of this.forceEvents) {
      if (h1 === this.playerHandle || h2 === this.playerHandle) continue;
      const a = this.colMap.get(h1);
      const b = this.colMap.get(h2);
      if (a && b) {
        if (a.state !== 2) this.contactDamage(a, F);
        if (b.state !== 2) this.contactDamage(b, F);
      } else if (a && a.state !== 2) {
        const pr = this.projs.get(h2);
        if (pr) this.projHit(pr, a, F);
      } else if (b && b.state !== 2) {
        const pr = this.projs.get(h1);
        if (pr) this.projHit(pr, b, F);
      }
    }
    for (const [h1, h2] of this.startEvents) this.onStarted(h1, h2);
  }

  private contactDamage(p: Piece, F: number) {
    const ex = F - p.thresh;
    if (ex <= 0) return;
    this.damage(p, ex * DT * DMG_K);
  }

  /** 鉄球などが当たった: 衝撃力に応じた小さな爆発 + 進行方向へ吹き飛ばす */
  private projHit(pr: Proj, p: Piece, F: number) {
    if (pr.cool > 0 || F <= p.thresh) return;
    const speed = Math.hypot(pr.vx, pr.vy, pr.vz);
    if (speed < 3) return;
    pr.cool = 0.1;
    const m = pr.body.mass();
    const power = m * speed * 0.65 * pr.mul * this.dmgMul;
    const t = pr.body.translation();
    const r = 1.1 * Math.sqrt(pr.mul * this.dmgMul);
    this.explode(t.x, t.y, t.z, r, power, speed * 0.45, { x: pr.vx / speed, y: pr.vy / speed, z: pr.vz / speed, w: 1.2 });
    if (p.state !== 0) pr.body.setLinvel({ x: pr.vx * 0.75, y: pr.vy * 0.75, z: pr.vz * 0.75 }, true); // 壊れたら勢いを保つ
  }

  /** 動いているパーツの位置を取り込む */
  syncBodies() {
    for (const p of this.pieces) {
      if (p.state !== 1 || !p.body) continue;
      if (p.body.isSleeping()) continue;
      const t = p.body.translation();
      const r = p.body.rotation();
      p.x = t.x; p.y = t.y; p.z = t.z;
      p.qx = r.x; p.qy = r.y; p.qz = r.z; p.qw = r.w;
      p.moved = true;
      if (t.y < -15) this.destroy(p);
    }
  }

  // ---------- 破壊 ----------

  damage(p: Piece, amount: number) {
    if (p.state === 2 || amount <= 0) return;
    p.hp -= amount;
    this.hooks.impact(p, amount);
    if (p.state === 0 && p.hp <= p.maxHp * LOOSE_HP_RATIO) this.loosen(p);
    if (p.hp <= 0) this.destroy(p);
  }

  private payPiece(p: Piece, frac: number) {
    const target = p.value * frac;
    const amt = target - p.paid;
    if (amt <= 0) return;
    p.paid += amt;
    this.hooks.pay(amt * this.incomeMul, p.x, p.y, p.z);
  }

  loosen(p: Piece) {
    if (p.state !== 0 || !p.body) return;
    p.state = 1;
    p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    this.looseCount++;
    this.supportDirty = true;
    this.payPiece(p, 0.5);
    this.hooks.loose(p);
    if (!this.clearedFlag && this.progress >= CLEAR_RATIO) {
      this.clearedFlag = true;
      this.hooks.cleared();
    }
  }

  destroy(p: Piece) {
    if (p.state === 2) return;
    if (p.state === 0) this.loosen(p);
    this.payPiece(p, 1);
    p.state = 2;
    if (p.body) {
      this.colMap.delete(p.col!.handle);
      this.world.removeRigidBody(p.body);
      p.body = null;
      p.col = null;
    }
    p.moved = true;
    this.hooks.destroy(p);
  }

  /** 支えのないパーツをバラバラにする(崩壊) */
  recomputeSupport() {
    const n = this.pieces.length;
    const dist = new Float32Array(n).fill(Infinity);
    let cur: number[] = [];
    for (const p of this.pieces) {
      if (p.state === 0 && p.grounded) {
        dist[p.id] = 0;
        cur.push(p.id);
      }
    }
    const done = new Uint8Array(n);
    let d = 0;
    while (cur.length) {
      const next: number[] = [];
      for (let i = 0; i < cur.length; i++) {
        const a = this.pieces[cur[i]];
        if (done[a.id] || dist[a.id] !== d) continue;
        done[a.id] = 1;
        if (d > a.mat.span) continue; // 不安定なパーツからは支えが伝わらない
        for (const bi of a.nb) {
          const b = this.pieces[bi];
          if (b.state !== 0) continue;
          const up = b.y - a.y > 0.85 * (a.h + b.h) * 0.5;
          const nd = d + (up ? 0 : 1);
          if (nd < dist[bi]) {
            dist[bi] = nd;
            if (up) cur.push(bi);
            else next.push(bi);
          }
        }
      }
      cur = next;
      d++;
    }
    const fall: Piece[] = [];
    for (const p of this.pieces) {
      if (p.state === 0 && dist[p.id] > p.mat.span) fall.push(p);
    }
    for (const p of fall) this.loosen(p);
    return fall.length;
  }

  /** 近接攻撃 */
  melee(cx: number, cy: number, cz: number, r: number, dmg: number, dx: number, dy: number, dz: number, kick: number) {
    let hit = 0;
    for (const p of this.pieces) {
      if (p.state === 2) continue;
      const d = Math.hypot(p.x - cx, p.y - cy, p.z - cz) - p.radius * 0.75;
      if (d > r) continue;
      const f = 1 - 0.55 * Math.max(0, d) / r;
      hit++;
      this.damage(p, dmg * f);
      if (p.state === 1 && p.body) {
        const m = p.body.mass() * kick * f;
        p.body.applyImpulse({ x: dx * m, y: dy * m + m * 0.15, z: dz * m }, true);
      }
    }
    return hit;
  }

  /** 爆発 */
  explode(x: number, y: number, z: number, radius: number, power: number, kick: number, bias?: { x: number; y: number; z: number; w: number }) {
    let hit = 0;
    for (const p of this.pieces) {
      if (p.state === 2) continue;
      const dx = p.x - x, dy = p.y - y, dz = p.z - z;
      const len = Math.hypot(dx, dy, dz) || 0.001;
      const d = len - p.radius * 0.5;
      if (d > radius) continue;
      const f = 1 - Math.max(0, d) / radius;
      hit++;
      this.damage(p, power * Math.pow(f, 1.4));
      if (p.state === 1 && p.body) {
        const m = p.body.mass() * kick * f;
        let ix = dx / len, iy = dy / len + 0.35, iz = dz / len;
        if (bias) { ix += bias.x * bias.w; iy += bias.y * bias.w; iz += bias.z * bias.w; }
        p.body.applyImpulse({ x: ix * m, y: iy * m, z: iz * m }, true);
      }
    }
    return hit;
  }
}

export async function initPhysics() {
  await RAPIER.init();
}
export { RAPIER };
