// ブロック調のキャラクターと、手に持つ道具の見た目。
import * as THREE from 'three';

const box = (w: number, h: number, d: number, color: number, y = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  m.position.y = y;
  m.castShadow = true;
  return m;
};

export class PlayerModel {
  readonly root = new THREE.Group();
  private legL: THREE.Group;
  private legR: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private head: THREE.Mesh;
  private holder = new THREE.Group();
  private tools: Record<string, THREE.Object3D> = {};
  private walk = 0;
  private swing = 0; // 0..1(攻撃アニメ)
  private swingDur = 0.3;
  private squash = 0;

  constructor() {
    const body = box(0.5, 0.62, 0.3, 0xe8553a, 1.05);
    this.root.add(body);
    this.head = box(0.38, 0.38, 0.38, 0xf3c8a0, 1.55);
    const hair = box(0.4, 0.14, 0.4, 0x3b2a20, 1.76);
    // 目
    const eyeL = box(0.05, 0.08, 0.02, 0x222222, 1.58);
    eyeL.position.set(-0.09, 1.58, 0.2);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.09;
    // ヘルメット(ツバ)
    const helmet = box(0.44, 0.1, 0.44, 0xffcc33, 1.78);
    this.root.add(this.head, hair, eyeL, eyeR, helmet);

    const limb = (w: number, h: number, color: number, x: number, y: number, z = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      const m = box(w, h, w, color, -h / 2);
      g.add(m);
      this.root.add(g);
      return g;
    };
    this.legL = limb(0.2, 0.7, 0x2b4a7a, -0.14, 0.72);
    this.legR = limb(0.2, 0.7, 0x2b4a7a, 0.14, 0.72);
    this.armL = limb(0.16, 0.55, 0xe8553a, -0.35, 1.32);
    this.armR = limb(0.16, 0.55, 0xe8553a, 0.35, 1.32);
    this.armR.add(this.holder);
    this.holder.position.set(0, -0.5, 0.12);

    // 道具
    const hammer = new THREE.Group();
    const handle = box(0.06, 0.7, 0.06, 0x8b6038, 0.2);
    const headH = box(0.34, 0.2, 0.2, 0x8f9aa6, 0.58);
    hammer.add(handle, headH);
    hammer.rotation.x = Math.PI / 2;
    this.tools.hammer = hammer;

    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), new THREE.MeshLambertMaterial({ color: 0x2a2f36 }));
    ball.castShadow = true;
    ball.position.set(0, 0, 0.15);
    this.tools.ball = ball;

    const dyn = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const s = box(0.07, 0.34, 0.07, 0xd33a2c, 0);
      s.position.x = (i - 1) * 0.08;
      dyn.add(s);
    }
    const band = box(0.28, 0.06, 0.1, 0xffffff, 0);
    dyn.add(band);
    dyn.position.set(0, 0, 0.12);
    this.tools.dynamite = dyn;

    const rocket = new THREE.Group();
    rocket.add(box(0.16, 0.16, 0.8, 0x56654a, 0));
    const tip = box(0.1, 0.1, 0.18, 0xd33a2c, 0);
    tip.position.z = 0.48;
    rocket.add(tip);
    rocket.position.set(0, 0.05, 0.25);
    this.tools.rocket = rocket;

    const meteor = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), new THREE.MeshBasicMaterial({ color: 0xff7a2a }));
    meteor.position.set(0, 0, 0.15);
    this.tools.meteor = meteor;

    for (const t of Object.values(this.tools)) {
      t.visible = false;
      this.holder.add(t);
    }
    this.equip('hammer');
  }

  equip(id: string) {
    for (const [k, t] of Object.entries(this.tools)) t.visible = k === id;
  }

  /** 攻撃アニメを開始する */
  attack(duration: number) {
    this.swing = 1;
    this.swingDur = Math.max(0.15, duration);
  }

  land() { this.squash = 1; }

  update(dt: number, speed: number, airborne: boolean, tool: string) {
    this.walk += dt * Math.min(speed, 8) * 1.6;
    const amp = airborne ? 0.3 : Math.min(1, speed / 4) * 0.8;
    const s = Math.sin(this.walk * 3);
    this.legL.rotation.x = s * amp;
    this.legR.rotation.x = -s * amp;
    this.armL.rotation.x = -s * amp * 0.7;
    let armR = s * amp * 0.7;
    if (this.swing > 0) {
      this.swing = Math.max(0, this.swing - dt / this.swingDur);
      const t = 1 - this.swing; // 0→1
      if (tool === 'hammer') {
        // 振りかぶって → 叩きつける
        armR = t < 0.35 ? -2.4 * (t / 0.35) : -2.4 + 3.6 * Math.min(1, (t - 0.35) / 0.25);
      } else {
        armR = t < 0.3 ? -1.2 * (t / 0.3) : -1.2 + 1.6 * Math.min(1, (t - 0.3) / 0.3);
      }
    } else if (tool !== 'hammer') {
      armR = -0.5 + armR * 0.3; // 構える
    }
    this.armR.rotation.x = armR;
    this.squash = Math.max(0, this.squash - dt * 6);
    this.root.scale.set(1 + this.squash * 0.12, 1 - this.squash * 0.15, 1 + this.squash * 0.12);
  }

  /** 攻撃の「当たりタイミング」(アニメ中の進行 0..1) */
  get swingProgress() { return this.swing > 0 ? 1 - this.swing : 1; }
}
