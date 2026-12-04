import { TOOLS, UPGRADES, upgradeCost } from './data.ts';
import { STAGES } from './stages.ts';
import type { SaveData } from './save.ts';

export interface GameApi {
  save: SaveData;
  buyTool(id: string): boolean;
  equip(id: string): void;
  buyUpgrade(id: 'power' | 'income' | 'speed'): boolean;
  startStage(id: string): void;
  isStageUnlocked(id: string): boolean;
  stageId: string;
}

const num = (n: number) => Math.floor(n).toLocaleString('ja-JP');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class UI {
  private api: GameApi;
  private tab: 'tools' | 'ups' | 'stages' = 'tools';
  private shownMoney = 0;
  private targetMoney = 0;
  private hintTimer = 0;
  onModalChange: (open: boolean) => void = () => {};
  onClearChoice: (c: 'next' | 'again' | 'keep') => void = () => {};
  onToolClick: (id: string) => void = () => {};
  onShopToggle: () => void = () => {};
  onReset: () => void = () => {};
  onMute: () => void = () => {};
  onHelpStart: () => void = () => {};
  onResetSave: () => void = () => {};

  constructor(api: GameApi) {
    this.api = api;
    $('btnShop').onclick = () => this.onShopToggle();
    $('btnReset').onclick = () => this.onReset();
    $('btnMute').onclick = () => this.onMute();
    $('shopClose').onclick = () => this.closeShop();
    $('shop').addEventListener('pointerdown', (e) => { if (e.target === $('shop')) this.closeShop(); });
    document.querySelectorAll<HTMLButtonElement>('.tab').forEach((b) => {
      b.onclick = () => { this.tab = b.dataset.tab as typeof this.tab; this.renderShop(); };
    });
    $('clearNext').onclick = () => { this.hide('clear'); this.onClearChoice('next'); };
    $('clearAgain').onclick = () => { this.hide('clear'); this.onClearChoice('again'); };
    $('clearKeep').onclick = () => { this.hide('clear'); this.onClearChoice('keep'); };
    $('helpStart').onclick = () => { this.hide('help'); this.onHelpStart(); };
    $('resetSave').onclick = (e) => { e.preventDefault(); this.onResetSave(); };
    // ボタン操作がゲーム側へ伝わらないように
    for (const id of ['top', 'toolbar']) {
      $(id).addEventListener('pointerdown', (e) => e.stopPropagation());
    }
  }

  private hide(id: string) { $(id).classList.add('hidden'); this.onModalChange(this.anyModal()); }
  private show(id: string) { $(id).classList.remove('hidden'); this.onModalChange(true); }
  anyModal() { return ['shop', 'clear', 'help'].some((id) => !$(id).classList.contains('hidden')); }
  get shopOpen() { return !$('shop').classList.contains('hidden'); }

  setMoney(n: number) {
    if (n !== this.targetMoney) $('money').classList.remove('bump'), void $('money').offsetWidth, $('money').classList.add('bump');
    this.targetMoney = n;
  }
  tickMoney(dt: number) {
    if (this.shownMoney !== this.targetMoney) {
      const diff = this.targetMoney - this.shownMoney;
      this.shownMoney += Math.abs(diff) < 1 ? diff : diff * Math.min(1, dt * 10);
      $('money').textContent = num(this.shownMoney);
      if (this.shopOpen) $('shopMoneyNum').textContent = num(this.targetMoney);
    }
  }
  snapMoney(n: number) { this.shownMoney = this.targetMoney = n; $('money').textContent = num(n); }

  private lastProg = -1;
  setProgress(p: number) {
    const key = Math.floor(p * 100);
    if (key === this.lastProg) return;
    this.lastProg = key;
    $('barFill').style.width = Math.min(100, p * 100 / 0.8) + '%'; // 80%でゲージ満タン = クリア
    $('barText').textContent = p >= 0.8 ? 'クリア済み!' : `${Math.floor(p * 100)}%  (80%でクリア)`;
  }
  setStage(name: string, icon: string) { $('stageName').textContent = `${icon} ${name}`; }

  setMuted(m: boolean) { $('btnMute').textContent = m ? '🔇' : '🔊'; }

  hint(text: string, sec = 3.5) {
    const h = $('hint');
    h.textContent = text;
    h.classList.add('show');
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => h.classList.remove('show'), sec * 1000);
  }

  pop(x: number, y: number, amount: number, big = false) {
    const el = document.createElement('div');
    el.className = 'pop';
    el.innerHTML = `<i class="coin"></i>+${num(amount)}`;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    if (big) el.style.fontSize = '30px';
    $('pops').appendChild(el);
    setTimeout(() => el.remove(), 1000);
  }

  // ---- ツールバー ----
  private toolEls = new Map<string, HTMLElement>();
  renderToolbar() {
    const tb = $('toolbar');
    tb.innerHTML = '';
    this.toolEls.clear();
    this.lastCd = -1;
    const owned = TOOLS.filter((t) => this.api.save.owned.includes(t.id));
    owned.forEach((t, i) => {
      const b = document.createElement('button');
      b.className = 'tool' + (this.api.save.equipped === t.id ? ' on' : '');
      b.innerHTML = `<span class="key">${i + 1}</span>${t.icon}<div class="cd"></div>`;
      b.title = t.name;
      b.onclick = () => this.onToolClick(t.id);
      tb.appendChild(b);
      this.toolEls.set(t.id, b);
    });
  }
  private lastCd = -1;
  setCooldown(id: string, frac: number) {
    const v = Math.round(Math.max(0, Math.min(1, frac)) * 50);
    if (v === this.lastCd) return;
    this.lastCd = v;
    const el = this.toolEls.get(id);
    if (el) (el.querySelector('.cd') as HTMLElement).style.height = v * 2 + '%';
  }

  // ---- ショップ ----
  openShop(tab?: 'tools' | 'ups' | 'stages') {
    if (tab) this.tab = tab;
    this.renderShop();
    this.show('shop');
  }
  closeShop() { this.hide('shop'); }

  renderShop() {
    const s = this.api.save;
    $('shopMoneyNum').textContent = num(s.money);
    document.querySelectorAll<HTMLButtonElement>('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === this.tab));
    const body = $('shopBody');
    body.innerHTML = '';
    const card = (icon: string, name: string, desc: string, extra: string, btn: HTMLButtonElement, locked = false) => {
      const c = document.createElement('div');
      c.className = 'card' + (locked ? ' locked' : '');
      c.innerHTML = `<div class="ico">${icon}</div><div><div class="nm">${name} ${extra ? `<span class="lv">${extra}</span>` : ''}</div><div class="ds">${desc}</div></div>`;
      c.appendChild(btn);
      body.appendChild(c);
    };
    const button = (label: string, cls: string, fn: () => void, price?: number) => {
      const b = document.createElement('button');
      b.className = 'btn ' + cls;
      if (price !== undefined) b.innerHTML = `<i class="coin"></i>${num(price)}`;
      else b.textContent = label;
      b.onclick = fn;
      return b;
    };

    if (this.tab === 'tools') {
      for (const t of TOOLS) {
        const owned = s.owned.includes(t.id);
        const eq = s.equipped === t.id;
        let b: HTMLButtonElement;
        if (owned) b = button(eq ? '装備中' : '装備する', eq ? 'have' : '', () => { this.api.equip(t.id); this.renderShop(); });
        else b = button('', 'buy' + (s.money >= t.price ? '' : ' cant'), () => { this.api.buyTool(t.id); this.renderShop(); }, t.price);
        card(t.icon, t.name, t.desc + `(クールダウン ${t.cooldown}秒)`, '', b);
      }
    } else if (this.tab === 'ups') {
      for (const u of UPGRADES) {
        const lv = s.up[u.id];
        const maxed = lv >= u.max;
        const cost = upgradeCost(u, lv);
        const b = maxed ? button('MAX', 'have', () => {}) : button('', 'buy' + (s.money >= cost ? '' : ' cant'), () => { this.api.buyUpgrade(u.id); this.renderShop(); }, cost);
        card(u.icon, u.name, u.desc, `Lv.${lv}  ${u.effect(lv)}${maxed ? '' : ' → ' + u.effect(lv + 1)}`, b);
      }
    } else {
      STAGES.forEach((st, i) => {
        const unlocked = this.api.isStageUnlocked(st.id);
        const cleared = s.cleared.includes(st.id);
        const cur = this.api.stageId === st.id;
        const b = unlocked
          ? button(cur ? 'ここ' : '行く', cur ? 'have' : 'primary', () => { this.api.startStage(st.id); this.closeShop(); })
          : button('🔒', 'buy cant', () => {});
        const prev = i > 0 ? STAGES[i - 1].name : '';
        card(st.icon, st.name, unlocked ? st.desc : `「${prev}」をクリアすると解放`, cleared ? '✔ クリア済み' : '', b, !unlocked);
      });
    }
  }

  showClear(html: string, hasNext: boolean) {
    $('clearInfo').innerHTML = html;
    ($('clearNext') as HTMLElement).style.display = hasNext ? '' : 'none';
    this.show('clear');
  }
  showHelp() { this.show('help'); }
  hideLoading() { $('loading').remove(); }
}
