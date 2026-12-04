import * as THREE from 'three';
import { Sim, RAPIER, GROUP_PLAYER, GROUP_PROJ, GRAVITY } from './sim.ts';
import type { Piece, SimHooks } from './sim.ts';
import { STAGES } from './stages.ts';
import type { StageDef } from './stages.ts';
import { TOOLS, UPGRADES, upgradeCost, powerMul, incomeMul, speedMul } from './data.ts';
import { loadSave, saveSoon, resetSave, defaultSave } from './save.ts';
import type { SaveData } from './save.ts';
import { FX } from './fx.ts';
import { Audio } from './audio.ts';
import { Input } from './input.ts';
import { UI } from './ui.ts';
import type { GameApi } from './ui.ts';
import { PlayerModel } from './player.ts';

interface Projectile {
  kind: 'ball' | 'dynamite' | 'rocket';
  body: RAPIER.RigidBody;
  col: RAPIER.Collider;
  mesh: THREE.Object3D;
  ttl: number;
  mul: number;
}
interface Meteor { t: number; dur: number; from: THREE.Vector3; to: THREE.Vector3; mesh: THREE.Mesh; mul: number }

const PLAYER_H = 0.5; // カプセルの円柱部の半分
const PLAYER_R = 0.3;
const PLAYER_CENTER = PLAYER_H + PLAYER_R; // 足元から体の中心まで

export class Game implements GameApi {
  save: SaveData = loadSave();
  stageId = 'desk';
  stage: StageDef = STAGES[0];

  private canvas = document.getElementById('c') as HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.1, 400);
  private sun: THREE.DirectionalLight;
  private groundMat: THREE.MeshLambertMaterial;
  private skyline: THREE.InstancedMesh;
  private pieceMesh: THREE.InstancedMesh | null = null;
  private pieceMat: THREE.MeshLambertMaterial;
  private boxGeo = new THREE.BoxGeometry(1, 1, 1);
  private sphereGeo = new THREE.SphereGeometry(1, 16, 12);

  sim!: Sim;
  fx = new FX();
  audio = new Audio();
  input: Input;
  ui: UI;
  model = new PlayerModel();

  private pBody!: RAPIER.RigidBody;
  private pCol!: RAPIER.Collider;
  private grounded = false;
  private facing = 0;
  private yaw = 0;
  private pitch = 0.32;
  private zoom = 1;
  private camDist = 5;

  private projectiles: Projectile[] = [];
  private meteors: Meteor[] = [];
  private timers: { t: number; fn: () => void }[] = [];
  private cooldown = 0;
  private cooldownMax = 1;

  private payBuf = { sum: 0, x: 0, y: 0, z: 0, t: 0 };
  private dustBudget = 0;
  private paused = true;
  private clearTimer = 0;
  private lastTime = 0;
  private tmpV = new THREE.Vector3();
  private dummy = new THREE.Object3D();
  private col = new THREE.Color();
  private isTouch: boolean;
  private time = 0;

  constructor() {
    this.input = new Input(this.canvas);
    this.isTouch = this.input.isTouch;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: !this.isTouch, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.isTouch ? 1.75 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    // ライト
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa98a, 1.5));
    this.sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
    this.sun.castShadow = true;
    const ss = this.isTouch ? 1024 : 2048;
    this.sun.shadow.mapSize.set(ss, ss);
    const sc = this.sun.shadow.camera;
    sc.left = -22; sc.right = 22; sc.top = 22; sc.bottom = -22; sc.near = 1; sc.far = 120;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);

    // 地面
    this.groundMat = new THREE.MeshLambertMaterial({ map: this.makeGroundTex(0xc9b79a, 0xbfac8e) });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), this.groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // 遠景のビル(見た目だけ)
    this.skyline = this.makeSkyline();
    this.scene.add(this.skyline);

    // ブロック用マテリアル(ふち取りテクスチャ)
    this.pieceMat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: this.makeBlockTex() });

    this.scene.add(this.fx.group);
    this.scene.add(this.model.root);
    this.model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });

    this.ui = new UI(this);
    this.setupUI();
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  async init() {
    const hooks: SimHooks = {
      pay: (a, x, y, z) => this.onPay(a, x, y, z),
      loose: (p) => this.onLoose(p),
      destroy: (p) => this.onDestroy(p),
      impact: (p, a) => this.onImpact(p, a),
      cleared: () => this.onCleared(),
    };
    this.sim = new Sim(hooks);
    this.sim.onStarted = (h1, h2) => this.onCollisionStart(h1, h2);
    this.createPlayer();

    // 保存データの整合性
    if (!STAGES.some((s) => s.id === this.save.stage) || !this.isStageUnlocked(this.save.stage)) this.save.stage = 'desk';
    if (!this.save.owned.includes(this.save.equipped)) this.save.equipped = 'hammer';
    this.applyUpgrades();
    this.audio.setMuted(this.save.muted);
    this.ui.setMuted(this.save.muted);
    this.ui.snapMoney(this.save.money);
    this.ui.renderToolbar();
    this.model.equip(this.save.equipped);
    this.startStage(this.save.stage);
    if (this.save.seenHelp) { this.paused = false; } else { this.ui.showHelp(); }
    this.ui.hideLoading();
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  // ------------------------------------------------------------------ UI接続
  private setupUI() {
    const ui = this.ui, input = this.input;
    ui.onModalChange = (open) => {
      this.paused = open;
      input.enabled = !open;
      if (open) { input.releaseLock(); input.attackHeld = false; input.moveX = input.moveY = 0; }
    };
    ui.onShopToggle = () => { if (ui.shopOpen) ui.closeShop(); else if (!ui.anyModal()) { this.audio.click(); ui.openShop(); } };
    ui.onReset = () => { if (!ui.anyModal()) this.startStage(this.stageId); };
    ui.onMute = () => this.toggleMute();
    ui.onToolClick = (id) => this.equip(id);
    ui.onHelpStart = () => { this.save.seenHelp = true; this.audio.unlock(); this.persist(); };
    ui.onResetSave = () => {
      if (confirmReset()) { resetSave(); this.save = defaultSave(); location.reload(); }
    };
    ui.onClearChoice = (c) => {
      if (c === 'again') this.startStage(this.stageId);
      else if (c === 'next') {
        const i = STAGES.findIndex((s) => s.id === this.stageId);
        if (STAGES[i + 1]) this.startStage(STAGES[i + 1].id);
      }
    };
    input.onFirstGesture = () => this.audio.unlock();
    input.onTool = (n) => {
      const owned = TOOLS.filter((t) => this.save.owned.includes(t.id));
      if (owned[n]) this.equip(owned[n].id);
    };
    input.onToolStep = (d) => {
      const owned = TOOLS.filter((t) => this.save.owned.includes(t.id));
      const i = owned.findIndex((t) => t.id === this.save.equipped);
      this.equip(owned[(i + d + owned.length) % owned.length].id);
    };
    input.onShop = () => ui.onShopToggle();
    input.onReset = () => ui.onReset();
    input.onMute = () => this.toggleMute();
    input.onEscape = () => { if (ui.shopOpen) ui.closeShop(); };

    function confirmReset() {
      try { return window.confirm('セーブデータを全部消してやり直しますか?'); } catch { return true; }
    }
  }

  private toggleMute() {
    this.save.muted = !this.save.muted;
    this.audio.setMuted(this.save.muted);
    this.ui.setMuted(this.save.muted);
    this.persist();
  }

  private persist() { saveSoon(this.save); }

  // ------------------------------------------------------------------ GameApi
  isStageUnlocked(id: string) {
    const i = STAGES.findIndex((s) => s.id === id);
    return i <= 0 || this.save.cleared.includes(STAGES[i - 1].id);
  }

  buyTool(id: string) {
    const t = TOOLS.find((x) => x.id === id);
    if (!t || this.save.owned.includes(id)) return false;
    if (this.save.money < t.price) { this.audio.deny(); return false; }
    this.save.money -= t.price;
    this.save.owned.push(id);
    this.save.equipped = id;
    this.audio.buy();
    this.afterPurchase();
    return true;
  }

  equip(id: string) {
    if (!this.save.owned.includes(id)) return;
    this.save.equipped = id;
    this.model.equip(id);
    this.ui.renderToolbar();
    this.cooldown = Math.min(this.cooldown, 0.15);
    this.audio.click();
    this.persist();
  }

  buyUpgrade(id: 'power' | 'income' | 'speed') {
    const u = UPGRADES.find((x) => x.id === id)!;
    const lv = this.save.up[id];
    if (lv >= u.max) return false;
    const cost = upgradeCost(u, lv);
    if (this.save.money < cost) { this.audio.deny(); return false; }
    this.save.money -= cost;
    this.save.up[id]++;
    this.audio.buy();
    this.applyUpgrades();
    this.afterPurchase();
    return true;
  }

  private afterPurchase() {
    this.ui.setMoney(this.save.money);
    this.ui.renderToolbar();
    this.model.equip(this.save.equipped);
    this.persist();
  }

  private applyUpgrades() {
    this.sim.dmgMul = powerMul(this.save.up.power);
    this.sim.incomeMul = incomeMul(this.save.up.income);
  }

  startStage(id: string) {
    const st = STAGES.find((s) => s.id === id) ?? STAGES[0];
    this.stage = st;
    this.stageId = st.id;
    this.save.stage = st.id;
    for (const p of this.projectiles) this.removeProjectile(p, false);
    this.projectiles = [];
    for (const m of this.meteors) this.scene.remove(m.mesh);
    this.meteors = [];
    this.timers = [];
    this.fx.clear();
    this.sim.loadStage(st.build(), st.target);
    this.buildPieceMesh();

    // 見た目
    this.scene.background = new THREE.Color(st.sky);
    this.scene.fog = new THREE.Fog(st.fog, 40, 150);
    this.groundMat.map?.dispose();
    this.groundMat.map = this.makeGroundTex(st.groundA, st.groundB);
    this.groundMat.needsUpdate = true;
    this.colorSkyline(st.fog);

    // プレイヤー配置
    this.pBody.setTranslation({ x: st.spawn[0], y: PLAYER_CENTER + 0.05, z: st.spawn[1] }, true);
    this.pBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.yaw = 0;
    this.pitch = st.camPitch;
    this.zoom = 1;
    this.facing = Math.PI; // -z 方向(奥)を向く
    this.cooldown = 0.3;
    this.payBuf.sum = 0;
    this.clearTimer = 0;

    this.ui.setStage(st.name, st.icon);
    this.ui.setProgress(0);
    this.ui.hint(st.desc, 4);
    this.persist();
  }

  // ------------------------------------------------------------------ 地面・テクスチャ
  private makeGroundTex(a: number, b: number) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = '#' + a.toString(16).padStart(6, '0');
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#' + b.toString(16).padStart(6, '0');
    g.fillRect(0, 0, 32, 32);
    g.fillRect(32, 32, 32, 32);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(150, 150); // 600m / 4m
    t.magFilter = THREE.NearestFilter;
    t.anisotropy = 4;
    return t;
  }

  private makeBlockTex() {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d8d8d8';
    g.fillRect(0, 0, 32, 32);
    g.fillStyle = '#ffffff';
    g.fillRect(2, 2, 28, 28);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter;
    return t;
  }

  private makeSkyline() {
    const n = 70;
    const m = new THREE.InstancedMesh(this.boxGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.05;
      const r = 90 + rnd() * 40;
      const w = 6 + rnd() * 12, h = 8 + rnd() * rnd() * 60, d = 6 + rnd() * 12;
      this.dummy.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      this.dummy.scale.set(w, h, d);
      this.dummy.rotation.set(0, rnd() * 3, 0);
      this.dummy.updateMatrix();
      m.setMatrixAt(i, this.dummy.matrix);
    }
    m.frustumCulled = false;
    return m;
  }

  private colorSkyline(fog: number) {
    const base = new THREE.Color(fog).multiplyScalar(0.78);
    for (let i = 0; i < this.skyline.count; i++) {
      this.skyline.setColorAt(i, this.col.copy(base).offsetHSL(0, 0, (Math.sin(i * 12.9898) * 0.5) * 0.08 - 0.02));
    }
    if (this.skyline.instanceColor) this.skyline.instanceColor.needsUpdate = true;
  }

  private buildPieceMesh() {
    if (this.pieceMesh) {
      this.scene.remove(this.pieceMesh);
      this.pieceMesh.dispose();
    }
    const ps = this.sim.pieces;
    const m = new THREE.InstancedMesh(this.boxGeo, this.pieceMat, ps.length);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const q = new THREE.Quaternion();
    for (const p of ps) {
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.quaternion.copy(q);
      this.dummy.scale.set(p.w, p.h, p.d);
      this.dummy.updateMatrix();
      m.setMatrixAt(p.id, this.dummy.matrix);
      const jitter = ((p.id * 2654435761) % 1000) / 1000;
      this.col.set(p.color).offsetHSL(0, 0, (jitter - 0.5) * 0.07);
      m.setColorAt(p.id, this.col);
    }
    this.pieceMesh = m;
    this.scene.add(m);
  }

  private updatePieceMesh() {
    const m = this.pieceMesh;
    if (!m) return;
    let dirty = false;
    const d = this.dummy;
    for (const p of this.sim.pieces) {
      if (!p.moved) continue;
      p.moved = false;
      dirty = true;
      if (p.state === 2) {
        d.position.set(0, -100, 0);
        d.scale.setScalar(0);
        d.quaternion.identity();
      } else {
        d.position.set(p.x, p.y, p.z);
        d.quaternion.set(p.qx, p.qy, p.qz, p.qw);
        d.scale.set(p.w, p.h, p.d);
      }
      d.updateMatrix();
      m.setMatrixAt(p.id, d.matrix);
    }
    if (dirty) m.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------------ プレイヤー
  private createPlayer() {
    const st = STAGES[0];
    this.pBody = this.sim.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(st.spawn[0], 2, st.spawn[1]).lockRotations().setCcdEnabled(true).setCanSleep(false),
    );
    this.pCol = this.sim.world.createCollider(
      RAPIER.ColliderDesc.capsule(PLAYER_H, PLAYER_R).setDensity(60).setFriction(0).setRestitution(0).setCollisionGroups(GROUP_PLAYER),
      this.pBody,
    );
    this.sim.playerHandle = this.pCol.handle;
  }

  private updatePlayer(dt: number) {
    const b = this.pBody;
    const t = b.translation();
    const v = b.linvel();
    const mv = this.input.getMove();
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const dx = fx * mv.y + rx * mv.x, dz = fz * mv.y + rz * mv.x;
    const speed = 7.2;
    const k = Math.min(1, dt * (this.grounded ? 16 : 5));
    let vx = v.x + (dx * speed - v.x) * k;
    let vz = v.z + (dz * speed - v.z) * k;
    let vy = v.y;

    // 接地判定
    const ray = new RAPIER.Ray({ x: t.x, y: t.y, z: t.z }, { x: 0, y: -1, z: 0 });
    const hit = this.sim.world.castRay(ray, PLAYER_CENTER - 0.05 + 0.18, true, undefined, GROUP_PLAYER, this.pCol);
    const was = this.grounded;
    this.grounded = !!hit && vy < 1.5;
    if (!was && this.grounded) { this.model.land(); }
    if (this.input.consumeJump() && this.grounded) { vy = 6.8; this.grounded = false; }
    b.setLinvel({ x: vx, y: vy, z: vz }, true);

    // 範囲外に出ない
    const L = 70;
    if (Math.abs(t.x) > L || Math.abs(t.z) > L) {
      b.setTranslation({ x: Math.max(-L, Math.min(L, t.x)), y: t.y, z: Math.max(-L, Math.min(L, t.z)) }, true);
    }
    if (t.y < -5) b.setTranslation({ x: this.stage.spawn[0], y: 2, z: this.stage.spawn[1] }, true);

    // 向き
    const moving = Math.hypot(dx, dz) > 0.1;
    if (moving) this.faceTo(Math.atan2(dx, dz), dt * 14);
    const sp = Math.hypot(v.x, v.z);
    this.model.root.position.set(t.x, t.y - PLAYER_CENTER, t.z);
    this.model.root.rotation.y = this.facing;
    this.model.update(dt, sp, !this.grounded, this.save.equipped);
  }

  private faceTo(target: number, rate: number) {
    let d = target - this.facing;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.facing += d * Math.min(1, rate);
  }

  // ------------------------------------------------------------------ カメラ
  private updateCamera(dt: number) {
    const look = this.input.consumeLook();
    const sens = this.isTouch ? 0.0042 : 0.0026;
    this.yaw -= look.x * sens + this.input.getKeyLook(dt);
    this.pitch = Math.max(-0.2, Math.min(1.35, this.pitch + look.y * sens));
    this.zoom = Math.max(0.55, Math.min(2.2, this.zoom + this.input.zoomDelta * 0.08));
    this.input.zoomDelta = 0;

    const t = this.pBody.translation();
    const portrait = this.camera.aspect < 1;
    const target = this.tmpV.set(t.x, t.y + 0.55, t.z);
    // 右肩越し気味に
    const rightX = Math.cos(this.yaw), rightZ = -Math.sin(this.yaw);
    const sh0 = 0.9 * Math.min(1.5, this.zoom * (this.stage.camDist / 5));
    target.x += rightX * sh0;
    target.z += rightZ * sh0;

    let dist = this.stage.camDist * this.zoom * (portrait ? 1.15 : 1);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const dir = new THREE.Vector3(Math.sin(this.yaw) * cp, sp, Math.cos(this.yaw) * cp);
    // 壁にめり込まない(固定された物だけ判定)
    const ray = new RAPIER.Ray({ x: target.x, y: target.y, z: target.z }, { x: dir.x, y: dir.y, z: dir.z });
    const h = this.sim.world.castRay(ray, dist + 0.3, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, GROUP_PLAYER, this.pCol);
    if (h) dist = Math.max(0.9, h.timeOfImpact - 0.3);
    this.camDist += (dist - this.camDist) * Math.min(1, dt * (dist < this.camDist ? 30 : 6));
    const pos = target.clone().addScaledVector(dir, this.camDist);
    pos.y = Math.max(0.35, pos.y);
    const sh = this.fx.shake;
    if (sh > 0) pos.add(new THREE.Vector3((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh));
    this.camera.position.copy(pos);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();

    // 影の範囲をプレイヤーに追従(ちらつき防止でスナップ)
    const sx = Math.round(t.x / 2) * 2, sz = Math.round(t.z / 2) * 2;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx - 14, 30, sz + 10);
    this.sun.target.updateMatrixWorld();
  }

  private resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 縦画面でも横の視野が狭くなり過ぎないように
    this.camera.fov = this.camera.aspect < 1 ? Math.min(88, 60 + (1 - this.camera.aspect) * 48) : 60;
    this.camera.updateProjectionMatrix();
  }

  /** 画面中央(＋)が指している点 */
  private aimPoint(): THREE.Vector3 {
    const o = this.camera.position;
    const d = this.camera.getWorldDirection(new THREE.Vector3());
    const ray = new RAPIER.Ray({ x: o.x, y: o.y, z: o.z }, { x: d.x, y: d.y, z: d.z });
    const hit = this.sim.world.castRay(ray, 120, true, undefined, GROUP_PLAYER, this.pCol);
    const toi = hit ? hit.timeOfImpact : 60;
    return o.clone().addScaledVector(d, toi);
  }

  // ------------------------------------------------------------------ 攻撃
  private tool() { return TOOLS.find((t) => t.id === this.save.equipped)!; }

  private chest() {
    const t = this.pBody.translation();
    return new THREE.Vector3(t.x, t.y + 0.25, t.z);
  }

  private attack() {
    const tool = this.tool();
    const aim = this.aimPoint();
    const chest = this.chest();
    const dir = aim.clone().sub(chest);
    if (dir.lengthSq() < 0.01) dir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    dir.normalize();
    this.facing = Math.atan2(dir.x, dir.z);
    const pm = powerMul(this.save.up.power);
    this.cooldownMax = tool.cooldown * speedMul(this.save.up.speed);
    this.cooldown = this.cooldownMax;
    this.model.attack(Math.min(0.35, this.cooldownMax));

    switch (tool.id) {
      case 'hammer': {
        this.audio.swing();
        this.timers.push({ t: 0.12, fn: () => this.hammerHit(dir, pm) });
        break;
      }
      case 'ball': this.throwBall(chest, dir, pm); break;
      case 'dynamite': this.throwDynamite(chest, dir, pm); break;
      case 'rocket': this.fireRocket(chest, dir, pm); break;
      case 'meteor': this.callMeteor(aim, pm); break;
    }
  }

  private hammerHit(dir: THREE.Vector3, pm: number) {
    const c = this.chest().addScaledVector(dir, 1.45);
    const r = 1.05 * Math.sqrt(pm);
    const n = this.sim.melee(c.x, c.y, c.z, r, 34 * pm, dir.x, dir.y, dir.z, 6);
    if (n > 0) {
      this.fx.sparks(c.x, c.y, c.z, 6, 5, 0xffe6a0);
      this.fx.shake = Math.max(this.fx.shake, 0.12);
      this.vibrate(15);
    }
  }

  private spawnBody(pos: THREE.Vector3, vel: THREE.Vector3, shape: RAPIER.ColliderDesc, gravityScale: number, ccd: boolean) {
    const body = this.sim.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setLinvel(vel.x, vel.y, vel.z).setGravityScale(gravityScale).setCcdEnabled(ccd).setLinearDamping(0.02),
    );
    const col = this.sim.world.createCollider(shape.setCollisionGroups(GROUP_PROJ), body);
    return { body, col };
  }

  private throwBall(chest: THREE.Vector3, dir: THREE.Vector3, pm: number) {
    this.audio.throw_();
    const pos = chest.clone().addScaledVector(dir, 0.8);
    const vel = dir.clone().multiplyScalar(27);
    vel.y += 1.2;
    const { body, col } = this.spawnBody(pos, vel, RAPIER.ColliderDesc.ball(0.32).setDensity(100).setFriction(0.6).setRestitution(0.2), 0.6, true);
    const mesh = new THREE.Mesh(this.sphereGeo, new THREE.MeshLambertMaterial({ color: 0x2a2f36 }));
    mesh.scale.setScalar(0.32);
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.sim.projs.set(col.handle, { body, mul: pm, vx: vel.x, vy: vel.y, vz: vel.z, cool: 0 });
    this.projectiles.push({ kind: 'ball', body, col, mesh, ttl: 9, mul: pm });
  }

  private throwDynamite(chest: THREE.Vector3, dir: THREE.Vector3, pm: number) {
    this.audio.throw_();
    this.audio.fuse();
    const pos = chest.clone().addScaledVector(dir, 0.8);
    const vel = dir.clone().multiplyScalar(15);
    vel.y += 3.5;
    const { body, col } = this.spawnBody(pos, vel, RAPIER.ColliderDesc.cuboid(0.14, 0.14, 0.14).setDensity(40).setFriction(0.8).setRestitution(0.3), 1, false);
    const g = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color: 0xd33a2c });
    const bundle = new THREE.Mesh(this.boxGeo, mat);
    bundle.scale.set(0.28, 0.28, 0.28);
    const band = new THREE.Mesh(this.boxGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }));
    band.scale.set(0.3, 0.08, 0.3);
    g.add(bundle, band);
    g.traverse((o) => { o.castShadow = true; });
    this.scene.add(g);
    this.projectiles.push({ kind: 'dynamite', body, col, mesh: g, ttl: 2.0, mul: pm });
  }

  private fireRocket(chest: THREE.Vector3, dir: THREE.Vector3, pm: number) {
    this.audio.rocket();
    const pos = chest.clone().addScaledVector(dir, 1.0);
    const vel = dir.clone().multiplyScalar(36);
    const { body, col } = this.spawnBody(pos, vel, RAPIER.ColliderDesc.ball(0.16).setDensity(20).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), 0, true);
    const g = new THREE.Group();
    const b = new THREE.Mesh(this.boxGeo, new THREE.MeshLambertMaterial({ color: 0xdadada }));
    b.scale.set(0.22, 0.22, 0.8);
    const tip = new THREE.Mesh(this.boxGeo, new THREE.MeshLambertMaterial({ color: 0xd33a2c }));
    tip.scale.set(0.16, 0.16, 0.22);
    tip.position.z = 0.5;
    g.add(b, tip);
    this.scene.add(g);
    this.projectiles.push({ kind: 'rocket', body, col, mesh: g, ttl: 4, mul: pm });
  }

  private callMeteor(aim: THREE.Vector3, pm: number) {
    this.audio.rocket();
    const from = aim.clone().add(new THREE.Vector3(14, 70, -10));
    const mesh = new THREE.Mesh(this.sphereGeo, new THREE.MeshBasicMaterial({ color: 0xff7a2a }));
    mesh.scale.setScalar(1.7);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.meteors.push({ t: 0, dur: 1.1, from, to: aim.clone(), mesh, mul: pm });
    this.ui.hint('☄️ 隕石、落下まで…', 1.2);
  }

  private removeProjectile(p: Projectile, explode: boolean) {
    this.sim.projs.delete(p.col.handle);
    this.scene.remove(p.mesh);
    p.mesh.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.material && m.geometry !== this.boxGeo && m.geometry !== this.sphereGeo) m.geometry.dispose(); });
    if (explode) {
      const t = p.body.translation();
      if (p.kind === 'dynamite') this.explode(t.x, t.y, t.z, 5.2 * Math.sqrt(p.mul), 200 * p.mul, 11);
      else if (p.kind === 'rocket') this.explode(t.x, t.y, t.z, 3.8 * Math.sqrt(p.mul), 320 * p.mul, 12);
    }
    try { this.sim.world.removeRigidBody(p.body); } catch { /* 既に消えている */ }
  }

  private onCollisionStart(h1: number, h2: number) {
    for (const p of this.projectiles) {
      if (p.kind === 'rocket' && (p.col.handle === h1 || p.col.handle === h2) && p.ttl > 0) {
        p.ttl = 0; // 次のフレームで爆発
      }
    }
  }

  explode(x: number, y: number, z: number, radius: number, power: number, kick: number) {
    this.sim.explode(x, y, z, radius, power, kick);
    this.fx.explosion(x, y, z, radius);
    this.audio.boom(radius);
    this.vibrate(Math.min(200, 40 + radius * 12));
    // プレイヤーも少し吹き飛ぶ
    const t = this.pBody.translation();
    const dx = t.x - x, dy = t.y - y, dz = t.z - z;
    const d = Math.hypot(dx, dy, dz) || 0.01;
    const R = radius * 1.1;
    if (d < R) {
      const f = (1 - d / R) * kick * 0.7;
      const m = this.pBody.mass();
      this.pBody.applyImpulse({ x: (dx / d) * f * m, y: ((dy / d) * 0.6 + 0.5) * f * m, z: (dz / d) * f * m }, true);
    }
  }

  private vibrate(ms: number) {
    try { if (this.isTouch && navigator.vibrate) navigator.vibrate(ms); } catch { /* 未対応 */ }
  }

  // ------------------------------------------------------------------ 物理フック
  private onPay(a: number, x: number, y: number, z: number) {
    this.save.money += a;
    this.ui.setMoney(this.save.money);
    const b = this.payBuf;
    b.sum += a;
    b.x += x * a; b.y += y * a; b.z += z * a;
    this.persist();
  }

  private onLoose(p: Piece) {
    if (this.dustBudget > 0) {
      this.dustBudget--;
      this.fx.dust(p.x, p.y, p.z, Math.max(p.w, p.h, p.d) * 0.8, 1, 0xd8d2c6);
    }
  }

  private onDestroy(p: Piece) {
    const size = Math.cbrt(p.w * p.h * p.d);
    const n = Math.min(8, 3 + Math.round(size * 5));
    this.fx.shatter(p.x, p.y, p.z, Math.max(size, 0.25), p.color, n);
    if (this.dustBudget > 0) { this.dustBudget--; this.fx.dust(p.x, p.y, p.z, size, 2); }
  }

  private onImpact(p: Piece, amount: number) {
    if (amount > 2) this.audio.hit(p.mat.sound, amount);
  }

  private onCleared() {
    const bonus = this.stage.target * 0.25 * this.sim.incomeMul;
    const first = !this.save.cleared.includes(this.stageId);
    this.save.money += bonus;
    if (first) this.save.cleared.push(this.stageId);
    this.ui.setMoney(this.save.money);
    this.persist();
    const i = STAGES.findIndex((s) => s.id === this.stageId);
    const next = STAGES[i + 1];
    let html = `クリアボーナス <b><i class="coin"></i>+${Math.floor(bonus).toLocaleString('ja-JP')}</b>`;
    if (first && next) html += `<br>🔓 新ステージ「${next.icon} ${next.name}」が解放されました!`;
    else if (first) html += '<br>🏆 いまのところ最後のステージです。';
    this.clearTimer = 1.6;
    this.pendingClear = { html, hasNext: !!next };
  }
  private pendingClear: { html: string; hasNext: boolean } | null = null;

  // ------------------------------------------------------------------ メインループ
  private loop(now: number) {
    requestAnimationFrame((t) => this.loop(t));
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.time += dt;
    this.audio.tick(now / 1000);

    if (!this.paused) this.update(dt);
    else this.updateCamera(0);
    this.ui.tickMoney(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private update(dt: number) {
    this.dustBudget = 14;

    // 入力 → 攻撃
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.input.attackHeld && this.cooldown <= 0) this.attack();
    this.ui.setCooldown(this.save.equipped, this.cooldownMax > 0 ? this.cooldown / this.cooldownMax : 0);

    // 遅延処理
    for (let i = this.timers.length - 1; i >= 0; i--) {
      this.timers[i].t -= dt;
      if (this.timers[i].t <= 0) { const f = this.timers[i].fn; this.timers.splice(i, 1); f(); }
    }

    this.updatePlayer(dt);
    this.sim.update(dt);
    this.updateProjectiles(dt);
    this.updateMeteors(dt);
    this.updatePieceMesh();
    this.fx.update(dt);
    this.updateCamera(dt);

    // 進捗・収入の表示
    this.ui.setProgress(this.sim.progress);
    this.payBuf.t += dt;
    if (this.payBuf.t > 0.35) {
      this.payBuf.t = 0;
      const b = this.payBuf;
      if (b.sum >= 1) {
        const v = new THREE.Vector3(b.x / b.sum, b.y / b.sum, b.z / b.sum).project(this.camera);
        if (v.z < 1) {
          const sx = (v.x * 0.5 + 0.5) * innerWidth, sy = (-v.y * 0.5 + 0.5) * innerHeight;
          this.ui.pop(Math.max(50, Math.min(innerWidth - 50, sx)), Math.max(110, Math.min(innerHeight - 160, sy)), b.sum, b.sum > 1000);
          this.audio.coin(Math.ceil(Math.log10(b.sum + 1)));
        }
      }
      b.sum = b.x = b.y = b.z = 0;
    }
    if (this.clearTimer > 0) {
      this.clearTimer -= dt;
      if (this.clearTimer <= 0 && this.pendingClear) {
        this.audio.clear();
        this.ui.showClear(this.pendingClear.html, this.pendingClear.hasNext);
        this.pendingClear = null;
      }
    }
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const t = p.body.translation();
      p.mesh.position.set(t.x, t.y, t.z);
      const r = p.body.rotation();
      if (p.kind === 'rocket') {
        const v = p.body.linvel();
        if (Math.hypot(v.x, v.y, v.z) > 1) p.mesh.lookAt(t.x + v.x, t.y + v.y, t.z + v.z);
        this.fx.sparks(t.x, t.y, t.z, 1, 1.5, 0xffa040);
        this.fx.dust(t.x, t.y, t.z, 0.25, 1, 0x9a9a9a);
      } else {
        p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
      }
      p.ttl -= dt;
      if (p.kind === 'dynamite') {
        const flick = Math.sin(this.time * (14 + (2 - p.ttl) * 10)) > 0;
        ((p.mesh.children[0] as THREE.Mesh).material as THREE.MeshLambertMaterial).color.set(flick ? 0xffffff : 0xd33a2c);
        if (Math.random() < 0.5) this.fx.sparks(t.x, t.y + 0.2, t.z, 1, 2.5, 0xffdd66);
      }
      if (p.ttl <= 0) {
        const boom = p.kind !== 'ball';
        this.projectiles.splice(i, 1);
        this.removeProjectile(p, boom);
      } else if (p.kind === 'ball' && t.y < -10) {
        this.projectiles.splice(i, 1);
        this.removeProjectile(p, false);
      }
    }
  }

  private updateMeteors(dt: number) {
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.t += dt;
      const k = Math.min(1, m.t / m.dur);
      m.mesh.position.lerpVectors(m.from, m.to, k * k);
      this.fx.sparks(m.mesh.position.x, m.mesh.position.y, m.mesh.position.z, 3, 4, 0xff8a30);
      this.fx.dust(m.mesh.position.x, m.mesh.position.y, m.mesh.position.z, 1.2, 1, 0x555555);
      if (k >= 1) {
        this.scene.remove(m.mesh);
        this.meteors.splice(i, 1);
        this.explode(m.to.x, m.to.y, m.to.z, 11 * Math.sqrt(m.mul), 900 * m.mul, 15);
        this.fx.shake = 1.4;
      }
    }
  }
}
