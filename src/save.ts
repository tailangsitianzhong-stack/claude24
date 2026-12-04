// セーブデータ(この端末のブラウザ内 localStorage に保存。サーバー通信なし)
export interface SaveData {
  money: number;
  owned: string[];
  equipped: string;
  up: { power: number; income: number; speed: number };
  cleared: string[];
  stage: string;
  muted: boolean;
  seenHelp: boolean;
}

const KEY = 'destruct3d_save_v1';

export const defaultSave = (): SaveData => ({
  money: 0,
  owned: ['hammer'],
  equipped: 'hammer',
  up: { power: 0, income: 0, speed: 0 },
  cleared: [],
  stage: 'desk',
  muted: false,
  seenHelp: false,
});

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultSave();
    const d = JSON.parse(raw);
    return { ...defaultSave(), ...d, up: { ...defaultSave().up, ...(d.up ?? {}) } };
  } catch {
    return defaultSave();
  }
}

let timer: number | undefined;
export function saveSoon(data: SaveData) {
  if (timer !== undefined) return;
  timer = window.setTimeout(() => {
    timer = undefined;
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      /* 保存できない環境でもゲームは続行 */
    }
  }, 400);
}

export function resetSave() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* noop */
  }
}
