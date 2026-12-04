// 入力: キーボード + マウス(PC) / 仮想スティック + ボタン(スマホ縦画面)
const cap = (el: Element, id: number) => { try { el.setPointerCapture(id); } catch { /* 無視 */ } };

export class Input {
  moveX = 0; // 右が+
  moveY = 0; // 前が+
  lookDX = 0;
  lookDY = 0;
  attackHeld = false;
  jumpQueued = false;
  zoomDelta = 0;
  isTouch = false;

  onTool: (n: number) => void = () => {};
  onToolStep: (d: number) => void = () => {};
  onShop: () => void = () => {};
  onReset: () => void = () => {};
  onFirstGesture: () => void = () => {};
  onEscape: () => void = () => {};
  onMute: () => void = () => {};

  private keys = new Set<string>();
  private canvas: HTMLElement;
  private locked = false;
  private gestured = false;
  enabled = true;

  private stickId = -1;
  private stickOrigin = { x: 0, y: 0 };
  private lookId = -1;
  private lookLast = { x: 0, y: 0 };

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
    this.isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    document.body.classList.toggle('touch', this.isTouch);

    addEventListener('keydown', (e) => {
      if (!this.gestured) this.gesture();
      if (!this.enabled && e.code !== 'Escape' && e.code !== 'KeyB') return;
      if (e.repeat) return;
      this.keys.add(e.code);
      switch (e.code) {
        case 'Space': this.jumpQueued = true; e.preventDefault(); break;
        case 'KeyB': case 'Tab': this.onShop(); e.preventDefault(); break;
        case 'KeyR': this.onReset(); break;
        case 'KeyM': this.onMute(); break;
        case 'Escape': this.onEscape(); break;
        case 'KeyF': this.onToolStep(1); break;
        default:
          if (e.code.startsWith('Digit')) this.onTool(parseInt(e.code.slice(5), 10) - 1);
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.attackHeld = false; });

    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === canvas; });
    addEventListener('mousemove', (e) => {
      if (this.locked || (e.buttons & 2)) {
        this.lookDX += e.movementX;
        this.lookDY += e.movementY;
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => { this.zoomDelta += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });

    canvas.addEventListener('pointerdown', (e) => {
      this.gesture();
      if (e.pointerType === 'mouse') {
        if (!this.enabled) return;
        if (e.button === 0) {
          this.attackHeld = true;
          if (!this.locked && canvas.requestPointerLock) {
            try { const r = canvas.requestPointerLock() as unknown; if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {}); } catch { /* iframe等で不可 */ }
          }
        }
      } else if (this.enabled) {
        // 画面の右側ドラッグ = カメラ回転
        if (this.lookId < 0) {
          this.lookId = e.pointerId;
          this.lookLast = { x: e.clientX, y: e.clientY };
          cap(canvas, e.pointerId);
        }
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' && e.pointerId === this.lookId) {
        this.lookDX += (e.clientX - this.lookLast.x) * 1.4;
        this.lookDY += (e.clientY - this.lookLast.y) * 1.4;
        this.lookLast = { x: e.clientX, y: e.clientY };
      }
    });
    const up = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') { if (e.button === 0) this.attackHeld = false; }
      else if (e.pointerId === this.lookId) this.lookId = -1;
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse' && e.button === 0) this.attackHeld = false; });

    this.setupTouchUI();
  }

  private gesture() {
    if (this.gestured) return;
    this.gestured = true;
    this.onFirstGesture();
  }

  private setupTouchUI() {
    const zone = document.getElementById('stickZone')!;
    const base = document.getElementById('stickBase')!;
    const knob = document.getElementById('stickKnob')!;
    const R = 56;
    zone.addEventListener('pointerdown', (e) => {
      this.gesture();
      if (this.stickId >= 0 || !this.enabled) return;
      this.stickId = e.pointerId;
      cap(zone, e.pointerId);
      const r = zone.getBoundingClientRect();
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      base.style.left = e.clientX - r.left + 'px';
      base.style.top = e.clientY - r.top + 'px';
      base.classList.add('on');
      knob.style.transform = 'translate(-50%,-50%)';
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickId) return;
      let dx = e.clientX - this.stickOrigin.x, dy = e.clientY - this.stickOrigin.y;
      const l = Math.hypot(dx, dy);
      if (l > R) { dx = (dx / l) * R; dy = (dy / l) * R; }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      this.moveX = dx / R;
      this.moveY = -dy / R;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = -1;
      this.moveX = this.moveY = 0;
      base.classList.remove('on');
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);

    const hold = (id: string, down: () => void, upFn?: () => void) => {
      const el = document.getElementById(id)!;
      el.addEventListener('pointerdown', (e) => { this.gesture(); e.stopPropagation(); e.preventDefault(); cap(el, e.pointerId); el.classList.add('down'); down(); });
      const release = () => { el.classList.remove('down'); upFn?.(); };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
    };
    hold('btnAttack', () => { this.attackHeld = true; }, () => { this.attackHeld = false; });
    hold('btnJump', () => { this.jumpQueued = true; });
  }

  /** キーボード分を合成した移動ベクトルを返す(スティックと併用可) */
  getMove(): { x: number; y: number } {
    let x = this.moveX, y = this.moveY;
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return { x, y };
  }

  /** Q/E でカメラ回転(キーボードのみの環境向け) */
  getKeyLook(dt: number): number {
    let v = 0;
    if (this.keys.has('KeyQ')) v -= 1;
    if (this.keys.has('KeyE')) v += 1;
    return v * dt * 1.8;
  }

  consumeLook() {
    const r = { x: this.lookDX, y: this.lookDY };
    this.lookDX = this.lookDY = 0;
    return r;
  }

  consumeJump() {
    const j = this.jumpQueued;
    this.jumpQueued = false;
    return j;
  }

  releaseLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }
}
