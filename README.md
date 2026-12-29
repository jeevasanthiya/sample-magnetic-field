# Magnetic Field

A 2D HTML5 Canvas and JavaScript physics puzzle game with zero external dependencies. Launch a charged probe through magnetic fields, flip your polarity mid-flight to harness attraction and repulsion, collect energy cores, and reach the green goal portal.

## Running the Game

Open `index.html` directly in any modern web browser (Chrome, Edge, Firefox, Safari). No build step, server, or package installation is required.

## Controls

- **Drag from the probe**: Aim and launch
- **Space** or **Click / Tap** (while in flight) or **Flip Polarity** button: Toggle between **NORTH (+)** and **SOUTH (−)**
  - Same poles **repel**
  - Opposite poles **attract**
- **R**: Restart current level
- **P**: Pause / Resume
- **M**: Mute / Unmute synthesized Web Audio sound effects

## Architecture

- `index.html` — Game shell, HUD bar, `<canvas>` element, and state overlays.
- `style.css` — Responsive dark-mode styling, HUD pills, and overlay cards.
- `script.js` — Modular game architecture:
  - `GameState` — Enumerated states (`MENU`, `PLAYING`, `PAUSED`, `LEVEL_COMPLETE`, `GAME_OVER`, `VICTORY`).
  - `Vector2` — 2D vector math utility.
  - `SoundFX` — Zero-dependency Web Audio API synthesizer.
  - `ParticleSystem` — Burst and feedback particles.
  - `Player`, `MagneticPole`, `Obstacle`, `Collectible`, `GoalPortal` — Reusable entity classes.
  - `PhysicsEngine` — Inverse-square magnetic force calculation, integration, and collision resolution.
  - `LevelManager` — 5 progressive levels.
  - `Renderer` — Real-time magnetic field vector grid, glowing poles, trails, and entities.
  - `Game` — Main `requestAnimationFrame` loop, input handling, and UI state orchestration.
