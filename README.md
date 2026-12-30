# Skyline Swing

![The hero in a red hoodie swinging down a wet city street](images/skyline-swing.webp)

A 3D game about swinging between skyscrapers. Run off a roof, catch a building with your web and let go on the way up. I made it with AI.

It needs a computer with a keyboard and mouse. To play, download this repository, run `python3 -m http.server` in its folder and open http://localhost:8000.

## How to play

| Key | What it does |
| --- | --- |
| Mouse | Look around |
| W A S D | Run, and steer while swinging |
| Space | Jump. On the web, leap off |
| Left click | Hold to swing, let go to fly |
| Shift | Sprint. On the web, reel in for speed |
| R | Back to the last checkpoint |
| H | Show or hide the controls |
| Esc | Pause |

- Follow the red marker through 12 checkpoints. The clock starts at the first one.
- Run at a wall to climb it for a moment, then press Space to jump off it.
- Settings has the time of day, picture quality and sound. If the game feels slow, choose a lower quality.

## Made with

JavaScript, [three.js](https://threejs.org) for the 3D and [Rapier](https://rapier.rs) for the physics. Code makes everything: the buildings, the hero, the textures and the sounds.

## The code

The code is in `source/`. Keep the folder name `skyline-swing`, which the build checks for. The page and the `assets` and `models` folders are built from it.

```
cd source
npm install
npm run dev      # play it while editing
npm test         # check the swinging physics
npm run build    # update the page
npm run models   # rebuild the 3D models
```

---

Made by Nasif Ahammed Chy, 2026.
