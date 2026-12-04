// ゲームバランスに関わるデータ(道具・強化)をここにまとめています。

export interface ToolDef {
  id: string;
  name: string;
  icon: string;
  price: number;
  cooldown: number; // 秒
  desc: string;
}

export const TOOLS: ToolDef[] = [
  { id: 'hammer', name: 'ハンマー', icon: '🔨', price: 0, cooldown: 0.42, desc: '目の前の物を叩き壊す。基本の道具。' },
  { id: 'ball', name: '鉄球', icon: '⚫', price: 350, cooldown: 0.8, desc: '重い鉄球を投げつける。壁をぶち抜く。' },
  { id: 'dynamite', name: 'ダイナマイト', icon: '🧨', price: 1800, cooldown: 1.3, desc: '投げると2秒後に爆発。範囲まとめて破壊。' },
  { id: 'rocket', name: 'ロケット', icon: '🚀', price: 7500, cooldown: 1.0, desc: '当たった所で爆発。遠くの物も壊せる。' },
  { id: 'meteor', name: '隕石', icon: '☄️', price: 30000, cooldown: 3.5, desc: '空から巨大な隕石を落とす。一帯が更地に。' },
];

export interface UpgradeDef {
  id: 'power' | 'income' | 'speed';
  name: string;
  icon: string;
  desc: string;
  base: number;
  growth: number;
  max: number;
  effect: (lv: number) => string;
}

export const UPGRADES: UpgradeDef[] = [
  { id: 'power', name: '破壊力', icon: '💪', desc: 'すべての道具のダメージと爆発範囲が上がる。', base: 250, growth: 1.6, max: 15, effect: (lv) => `×${(1 + lv * 0.25).toFixed(2)}` },
  { id: 'income', name: '報酬アップ', icon: '💰', desc: '壊して得られるお金が増える。', base: 300, growth: 1.7, max: 15, effect: (lv) => `×${(1 + lv * 0.2).toFixed(1)}` },
  { id: 'speed', name: '連射', icon: '⚡', desc: '道具のクールダウンが短くなる。', base: 300, growth: 1.6, max: 10, effect: (lv) => `${Math.round(Math.pow(0.93, lv) * 100)}%` },
];

export const upgradeCost = (u: UpgradeDef, lv: number) => Math.round(u.base * Math.pow(u.growth, lv));
export const powerMul = (lv: number) => 1 + lv * 0.25;
export const incomeMul = (lv: number) => 1 + lv * 0.2;
export const speedMul = (lv: number) => Math.pow(0.93, lv);

export const yen = (n: number) => '¥' + Math.floor(n).toLocaleString('ja-JP');
