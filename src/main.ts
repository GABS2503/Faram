import { GameEngine } from './core/GameEngine';
import './style.css';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

if (canvas && uiRoot) {
  const engine = new GameEngine(canvas, uiRoot);
  engine.init().catch((err) => {
    console.error('Failed to initialize GameEngine:', err);
  });
}
