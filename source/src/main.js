import './style.css';
import { Game } from './core/game.js';

const game = new Game(document.getElementById('view'));
if (import.meta.env.DEV) globalThis.game = game;
game.load().catch((e) => {
  console.error(e);
  const gl = document.createElement('canvas').getContext('webgl2');
  game.ui.fail(gl ? 'The city could not be loaded. Check your connection and reload the page.' : 'This game needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload.');
});
