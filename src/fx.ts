// 破片・土煙・爆発の閃光・画面の揺れ。すべて軽量なインスタンス描画。
import * as THREE from 'three';

const MAX = 900;

export class FX {
  readonly group = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private rot = new Float32Array(MAX * 3);
  private rotV = new Float32Array(MAX * 3);
  private scale = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private maxLife = new Float32Array(MAX);
  private kind = new Uint8Array(MAX); // 0=破片 1=土煙 2=火花
  private head = 0;
  private dummy = new THREE.Object3D();
  private color = new THREE.Color();
  private flashes: { mesh: THREE.Mesh; life: number; max: number; size: number }[] = [];
  shake = 0;

  constructor() {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX; i++) {
      this.mesh.setMatrixAt(i, zero);
      this.mesh.setColorAt(i, this.color.set(0xffffff));
    }
    this.group.add(this.mesh);

    const fg = new THREE.SphereGeometry(1, 12, 10);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: 0xffc65a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.visible = false;
      this.group.add(m);
      this.flashes.push({ mesh: m, life: 0, max: 1, size: 1 });
    }
  }

  private spawn(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, hex: number) {
    const i = this.head;
    this.head = (this.head + 1) % MAX;
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.vel[k] = vx; this.vel[k + 1] = vy; this.vel[k + 2] = vz;
    this.rot[k] = Math.random() * 6; this.rot[k + 1] = Math.random() * 6; this.rot[k + 2] = Math.random() * 6;
    this.rotV[k] = (Math.random() - 0.5) * 14; this.rotV[k + 1] = (Math.random() - 0.5) * 14; this.rotV[k + 2] = (Math.random() - 0.5) * 14;
    this.scale[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.kind[i] = kind;
    this.mesh.setColorAt(i, this.color.set(hex));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** パーツが砕けた */
  shatter(x: number, y: number, z: number, size: number, hex: number, n: number) {
    for (let i = 0; i < n; i++) {
      const s = size * (0.12 + Math.random() * 0.18);
      this.spawn(0, x + (Math.random() - 0.5) * size * 0.5, y + (Math.random() - 0.5) * size * 0.5, z + (Math.random() - 0.5) * size * 0.5,
        (Math.random() - 0.5) * 6, 2 + Math.random() * 5, (Math.random() - 0.5) * 6, s, 1.2 + Math.random() * 1.0, hex);
    }
  }

  dust(x: number, y: number, z: number, size: number, n: number, hex = 0xd8d2c6) {
    for (let i = 0; i < n; i++) {
      this.spawn(1, x + (Math.random() - 0.5) * size, y + (Math.random() - 0.5) * size, z + (Math.random() - 0.5) * size,
        (Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.4, (Math.random() - 0.5) * 1.6, size * (0.5 + Math.random() * 0.6), 0.6 + Math.random() * 0.5, hex);
    }
  }

  sparks(x: number, y: number, z: number, n: number, speed: number, hex = 0xffc65a) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI - Math.PI / 2;
      const s = speed * (0.4 + Math.random() * 0.8);
      this.spawn(2, x, y, z, Math.cos(a) * Math.cos(b) * s, Math.sin(b) * s + 2, Math.sin(a) * Math.cos(b) * s, 0.12 + Math.random() * 0.1, 0.35 + Math.random() * 0.4, hex);
    }
  }

  explosion(x: number, y: number, z: number, radius: number) {
    this.flash(x, y, z, radius * 0.85, 0.45);
    this.sparks(x, y, z, Math.min(60, 20 + radius * 4), 6 + radius * 2);
    this.dust(x, y, z, radius * 0.35, Math.min(40, 10 + radius * 3), 0x7d746a);
    this.shake = Math.max(this.shake, Math.min(1.2, 0.25 + radius * 0.07));
  }

  flash(x: number, y: number, z: number, size: number, life: number, hex = 0xffc65a) {
    const f = this.flashes.find((q) => q.life <= 0) ?? this.flashes[0];
    f.mesh.position.set(x, y, z);
    f.life = f.max = life;
    f.size = size;
    f.mesh.visible = true;
    (f.mesh.material as THREE.MeshBasicMaterial).color.set(hex);
  }

  update(dt: number) {
    const d = this.dummy;
    const g = -14;
    let dirty = false;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      dirty = true;
      this.life[i] -= dt;
      const k = i * 3;
      if (this.life[i] <= 0) {
        d.position.set(0, -100, 0);
        d.scale.setScalar(0);
        d.updateMatrix();
        this.mesh.setMatrixAt(i, d.matrix);
        continue;
      }
      const kind = this.kind[i];
      if (kind !== 1) this.vel[k + 1] += g * dt * (kind === 2 ? 0.5 : 1);
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      if (kind === 0 && this.pos[k + 1] < this.scale[i] * 0.5) {
        this.pos[k + 1] = this.scale[i] * 0.5;
        this.vel[k + 1] *= -0.3;
        this.vel[k] *= 0.6;
        this.vel[k + 2] *= 0.6;
        this.rotV[k] *= 0.5; this.rotV[k + 1] *= 0.5; this.rotV[k + 2] *= 0.5;
      }
      if (kind === 1) {
        this.vel[k] *= 0.97; this.vel[k + 1] *= 0.97; this.vel[k + 2] *= 0.97;
      }
      this.rot[k] += this.rotV[k] * dt; this.rot[k + 1] += this.rotV[k + 1] * dt; this.rot[k + 2] += this.rotV[k + 2] * dt;
      const t = this.life[i] / this.maxLife[i];
      let s = this.scale[i];
      if (kind === 1) s *= Math.sin(Math.min(1, (1 - t) * 3 + 0.2) * Math.PI * 0.5) * t * 1.8 + 0.05; // ふくらんで消える
      else s *= Math.min(1, t * 3);
      d.position.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      d.rotation.set(this.rot[k], this.rot[k + 1], this.rot[k + 2]);
      d.scale.setScalar(s);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;

    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) { f.mesh.visible = false; continue; }
      const t = 1 - f.life / f.max;
      f.mesh.scale.setScalar(f.size * (0.3 + t * 0.9));
      (f.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
    }
    this.shake *= Math.exp(-dt * 6);
    if (this.shake < 0.005) this.shake = 0;
  }

  clear() {
    for (let i = 0; i < MAX; i++) this.life[i] = 0.001;
  }
}
