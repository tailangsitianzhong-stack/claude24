import './style.css';
import { initPhysics } from './sim.ts';
import { Game } from './game.ts';

(async () => {
  try {
    await initPhysics();
    const game = new Game();
    await game.init();
    (window as unknown as { __game: Game }).__game = game; // デバッグ用
  } catch (e) {
    const el = document.getElementById('loading');
    if (el) el.textContent = '読み込みに失敗しました: ' + (e instanceof Error ? e.message : String(e));
    console.error(e);
  }
})();
