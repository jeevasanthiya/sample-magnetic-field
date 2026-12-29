/**
 * Magnetic Field — 2D HTML5 Canvas Physics Puzzle
 * Architecture:
 *  - GameState: Enumerated states (MENU, PLAYING, PAUSED, LEVEL_COMPLETE, GAME_OVER, VICTORY)
 *  - Vector2: 2D vector math utility
 *  - SoundFX: Zero-dependency Web Audio synthesizer
 *  - ParticleSystem: Visual feedback particles
 *  - Entities: Player, MagneticPole, Obstacle, Collectible, GoalPortal
 *  - PhysicsEngine: Magnetic force calculation, integration, and collision resolution
 *  - LevelManager: Progressive level definitions
 *  - Renderer: Field visualization, entities, aim guide, and effects
 *  - Game: Main loop, input handling, and state orchestration
 */

(() => {
  "use strict";

  // ============================================================================
  // 1. CONSTANTS & GAME STATES
  // ============================================================================
  const CANVAS_WIDTH = 960;
  const CANVAS_HEIGHT = 580;

  const GameState = Object.freeze({
    MENU: "MENU",
    PLAYING: "PLAYING",
    PAUSED: "PAUSED",
    LEVEL_COMPLETE: "LEVEL_COMPLETE",
    GAME_OVER: "GAME_OVER",
    VICTORY: "VICTORY"
  });

  const Polarity = Object.freeze({
    NORTH: 1,  // Red (+)
    SOUTH: -1  // Blue (-)
  });

  const COLORS = {
    north: "#ff3b6b",
    south: "#22d3ee",
    violet: "#a855f7",
    gold: "#fbbf24",
    portal: "#34d399",
    obstacle: "#0f172a",
    obstacleBorder: "#38bdf8",
    hazard: "#f97316",
    gridLine: "rgba(56, 189, 248, 0.06)"
  };

  // ============================================================================
  // 2. VECTOR2 UTILITY
  // ============================================================================
  class Vector2 {
    constructor(x = 0, y = 0) {
      this.x = x;
      this.y = y;
    }

    clone() {
      return new Vector2(this.x, this.y);
    }

    add(v) {
      return new Vector2(this.x + v.x, this.y + v.y);
    }

    sub(v) {
      return new Vector2(this.x - v.x, this.y - v.y);
    }

    scale(s) {
      return new Vector2(this.x * s, this.y * s);
    }

    magSq() {
      return this.x * this.x + this.y * this.y;
    }

    mag() {
      return Math.sqrt(this.magSq());
    }

    norm() {
      const m = this.mag();
      return m > 1e-6 ? new Vector2(this.x / m, this.y / m) : new Vector2(0, 0);
    }

    dist(v) {
      return this.sub(v).mag();
    }
  }

  // ============================================================================
  // 3. ZERO-DEPENDENCY WEB AUDIO SYNTHESIZER
  // ============================================================================
  class SoundFX {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }

    _ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume();
      }
    }

    playTone(freq, duration = 0.12, type = "sine", volume = 0.12) {
      if (!this.enabled) return;
      this._ensureContext();
      if (!this.ctx) return;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      gain.gain.setValueAtTime(volume, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + duration);
    }

    flip(polarity) {
      this.playTone(polarity === Polarity.NORTH ? 520 : 390, 0.1, "triangle", 0.1);
    }

    launch() {
      this.playTone(260, 0.15, "sawtooth", 0.08);
    }

    collect() {
      this.playTone(740, 0.12, "sine", 0.12);
      setTimeout(() => this.playTone(980, 0.14, "sine", 0.1), 60);
    }

    win() {
      [523, 659, 784, 1046].forEach((f, i) => {
        setTimeout(() => this.playTone(f, 0.18, "sine", 0.12), i * 80);
      });
    }

    fail() {
      this.playTone(180, 0.25, "sawtooth", 0.12);
    }

    bounce() {
      this.playTone(210, 0.06, "triangle", 0.06);
    }

    activate(on = true) {
      this.playTone(on ? 440 : 280, 0.1, "sine", 0.09);
    }

    switchOn() {
      this.playTone(587, 0.1, "triangle", 0.11);
      setTimeout(() => this.playTone(880, 0.14, "sine", 0.1), 55);
    }

    portal() {
      this.playTone(660, 0.15, "sine", 0.12);
      setTimeout(() => this.playTone(990, 0.2, "triangle", 0.1), 70);
    }
  }

  // ============================================================================
  // 4. PARTICLE SYSTEM
  // ============================================================================
  class ParticleSystem {
    constructor() {
      this.particles = [];
    }

    emit(pos, color, count = 12, speed = 120) {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const mag = (0.3 + Math.random() * 0.7) * speed;
        this.particles.push({
          pos: pos.clone(),
          vel: new Vector2(Math.cos(angle) * mag, Math.sin(angle) * mag),
          life: 0.4 + Math.random() * 0.35,
          maxLife: 0.75,
          size: 2 + Math.random() * 3,
          color
        });
      }
    }

    update(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.pos = p.pos.add(p.vel.scale(dt));
        p.vel = p.vel.scale(0.95);
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
        }
      }
    }

    clear() {
      this.particles = [];
    }
  }

  // ============================================================================
  // 5. REUSABLE GAME ENTITIES
  // ============================================================================
  class Player {
    constructor(x, y) {
      this.spawn = new Vector2(x, y);
      this.pos = new Vector2(x, y);
      this.vel = new Vector2(0, 0);
      this.radius = 12;
      this.polarity = Polarity.NORTH;
      this.launched = false;
      this.trail = [];
    }

    reset() {
      this.pos = this.spawn.clone();
      this.vel = new Vector2(0, 0);
      this.polarity = Polarity.NORTH;
      this.launched = false;
      this.trail = [];
    }

    flipPolarity() {
      this.polarity = this.polarity === Polarity.NORTH ? Polarity.SOUTH : Polarity.NORTH;
    }

    recordTrail() {
      this.trail.push({ pos: this.pos.clone(), polarity: this.polarity });
      if (this.trail.length > 32) {
        this.trail.shift();
      }
    }
  }

  class MagneticPole {
    constructor(x, y, polarity, strength = 1800000) {
      this.pos = new Vector2(x, y);
      this.polarity = polarity;
      this.strength = strength;
      this.radius = 20;
      this.active = true;
    }
  }

  class Obstacle {
    constructor(x, y, w, h, isHazard = false, isElectric = false) {
      this.x = x;
      this.y = y;
      this.w = w;
      this.h = h;
      this.isHazard = isHazard;
      this.isElectric = isElectric;
      this.open = false;
    }
  }

  class Collectible {
    constructor(x, y) {
      this.pos = new Vector2(x, y);
      this.radius = 10;
      this.collected = false;
    }
  }

  class GoalPortal {
    constructor(x, y) {
      this.pos = new Vector2(x, y);
      this.radius = 24;
    }
  }

  class MagneticZone {
    constructor(x, y, w, h, forceX, forceY, polarity = Polarity.SOUTH) {
      this.x = x;
      this.y = y;
      this.w = w;
      this.h = h;
      this.force = new Vector2(forceX, forceY);
      this.polarity = polarity;
    }
  }

  class MetalObject {
    constructor(x, y, radius = 16) {
      this.pos = new Vector2(x, y);
      this.vel = new Vector2(0, 0);
      this.radius = radius;
    }
  }

  class ReactorCore {
    constructor(x, y, label = "CORE") {
      this.pos = new Vector2(x, y);
      this.radius = 22;
      this.activated = false;
      this.label = label;
    }
  }

  class FieldSwitch {
    constructor(x, y, targetObstacleIndex, duration = 0) {
      this.pos = new Vector2(x, y);
      this.radius = 20;
      this.activated = false;
      this.targetObstacleIndex = targetObstacleIndex;
      this.duration = duration; // 0 = permanent, >0 = timed (seconds)
      this.timer = 0;
    }
  }

  class MovingPlatform {
    constructor(x, y, w, h, dx, dy, speed = 1.4) {
      this.baseX = x;
      this.baseY = y;
      this.x = x;
      this.y = y;
      this.w = w;
      this.h = h;
      this.dx = dx;
      this.dy = dy;
      this.speed = speed;
    }

    update(time) {
      const t = (Math.sin(time * this.speed) + 1) * 0.5;
      this.x = this.baseX + this.dx * t;
      this.y = this.baseY + this.dy * t;
    }
  }

  // ============================================================================
  // 6. PHYSICS ENGINE
  // ============================================================================
  class PhysicsEngine {
    constructor() {
      this.damping = 0.996;
      this.maxSpeed = 620;
      this.softening = 900; // Prevents infinite force at r -> 0
    }

    computeMagneticForce(pos, polarity, poles) {
      let netForce = new Vector2(0, 0);
      for (const pole of poles) {
        if (!pole.active) continue;
        const diff = pos.sub(pole.pos);
        const distSq = diff.magSq() + this.softening;
        // Same polarity => repel (+1), Opposite polarity => attract (-1)
        const sign = polarity * pole.polarity;
        const mag = (pole.strength * sign) / distSq;
        netForce = netForce.add(diff.norm().scale(mag));
      }
      return netForce;
    }

    step(player, poles, obstacles, collectibles, portal, zones, metals, switches, movingPlatforms, reactorCores, time, dt, callbacks) {
      // Update moving platforms even before launch
      for (const mp of movingPlatforms) {
        mp.update(time);
      }

      // Metal objects are attracted by active magnetic poles and can trigger switches
      for (const m of metals) {
        let mForce = new Vector2(0, 0);
        for (const pole of poles) {
          if (!pole.active) continue;
          const diff = pole.pos.sub(m.pos);
          const distSq = diff.magSq() + 1200;
          mForce = mForce.add(diff.norm().scale((pole.strength * 0.45) / distSq));
        }
        m.vel = m.vel.add(mForce.scale(dt)).scale(0.94);
        m.pos = m.pos.add(m.vel.scale(dt));
        m.pos.x = Math.max(m.radius, Math.min(CANVAS_WIDTH - m.radius, m.pos.x));
        m.pos.y = Math.max(m.radius, Math.min(CANVAS_HEIGHT - m.radius, m.pos.y));
      }

      // Check environmental switches (including timed switches)
      for (const sw of switches) {
        if (sw.activated && sw.duration > 0) {
          sw.timer -= dt;
          if (sw.timer <= 0) {
            sw.activated = false;
            if (obstacles[sw.targetObstacleIndex]) {
              obstacles[sw.targetObstacleIndex].open = false;
            }
          }
        }
        if (sw.activated) continue;
        const triggeredByMetal = metals.some((m) => m.pos.dist(sw.pos) < m.radius + sw.radius);
        const triggeredByPlayer = player.launched && player.pos.dist(sw.pos) < player.radius + sw.radius;
        if (triggeredByMetal || triggeredByPlayer) {
          sw.activated = true;
          sw.timer = sw.duration;
          if (obstacles[sw.targetObstacleIndex]) {
            obstacles[sw.targetObstacleIndex].open = true;
          }
          callbacks.onSwitchActivated(sw);
        }
      }

      // Check interconnected reactor cores
      if (reactorCores && reactorCores.length > 0) {
        for (const core of reactorCores) {
          if (core.activated) continue;
          const byMetal = metals.some((m) => m.pos.dist(core.pos) < m.radius + core.radius);
          const byPlayer = player.launched && player.pos.dist(core.pos) < player.radius + core.radius;
          if (byMetal || byPlayer) {
            core.activated = true;
            const allActive = reactorCores.every((c) => c.activated);
            callbacks.onCoreActivated(core, allActive);
            if (allActive) {
              obstacles.forEach((o) => { if (o.isElectric) o.open = true; });
            }
          }
        }
      }

      if (!player.launched) return;

      const subSteps = 2;
      const subDt = dt / subSteps;

      for (let s = 0; s < subSteps; s++) {
        // Apply magnetic forces
        let force = this.computeMagneticForce(player.pos, player.polarity, poles);

        // Apply magnetic zones
        for (const z of zones) {
          if (player.pos.x >= z.x && player.pos.x <= z.x + z.w && player.pos.y >= z.y && player.pos.y <= z.y + z.h) {
            force = force.add(z.force);
          }
        }

        player.vel = player.vel.add(force.scale(subDt));
        player.vel = player.vel.scale(Math.pow(this.damping, subDt * 60));

        // Clamp max speed
        if (player.vel.mag() > this.maxSpeed) {
          player.vel = player.vel.norm().scale(this.maxSpeed);
        }

        player.pos = player.pos.add(player.vel.scale(subDt));

        // Emit subtle magnetic interaction feedback when net force is strong
        if (s === 0 && force.mag() > 260 && Math.random() < 0.35) {
          callbacks.onMagneticPulse(player.pos, player.polarity);
        }

        // Arena boundary collisions (bounce with sparks)
        if (player.pos.x - player.radius < 0) {
          player.pos.x = player.radius;
          player.vel.x = Math.abs(player.vel.x) * 0.78;
          callbacks.onBounce(player.pos);
        } else if (player.pos.x + player.radius > CANVAS_WIDTH) {
          player.pos.x = CANVAS_WIDTH - player.radius;
          player.vel.x = -Math.abs(player.vel.x) * 0.78;
          callbacks.onBounce(player.pos);
        }

        if (player.pos.y - player.radius < 0) {
          player.pos.y = player.radius;
          player.vel.y = Math.abs(player.vel.y) * 0.78;
          callbacks.onBounce(player.pos);
        } else if (player.pos.y + player.radius > CANVAS_HEIGHT) {
          player.pos.y = CANVAS_HEIGHT - player.radius;
          player.vel.y = -Math.abs(player.vel.y) * 0.78;
          callbacks.onBounce(player.pos);
        }

        // Pole core collision (touching a magnet pole resets/fails)
        for (const pole of poles) {
          if (player.pos.dist(pole.pos) < player.radius + pole.radius - 2) {
            callbacks.onHazardHit();
            return;
          }
        }

        // Exact Circle-vs-AABB Obstacle & Hazard collisions (prevents trapping/tunneling)
        const allSolids = [...obstacles.filter((o) => !o.open), ...movingPlatforms];
        for (const obs of allSolids) {
          const closestX = Math.max(obs.x, Math.min(player.pos.x, obs.x + obs.w));
          const closestY = Math.max(obs.y, Math.min(player.pos.y, obs.y + obs.h));
          const dx = player.pos.x - closestX;
          const dy = player.pos.y - closestY;
          const distSq = dx * dx + dy * dy;

          if (distSq < player.radius * player.radius) {
            if (obs.isHazard) {
              callbacks.onHazardHit();
              return;
            }
            const dist = Math.sqrt(distSq);
            let nx = 0;
            let ny = 0;
            let overlap = 0;

            if (dist > 1e-5) {
              nx = dx / dist;
              ny = dy / dist;
              overlap = player.radius - dist;
            } else {
              // Center is inside AABB: push out along minimum penetration axis
              const left = player.pos.x - obs.x;
              const right = obs.x + obs.w - player.pos.x;
              const top = player.pos.y - obs.y;
              const bottom = obs.y + obs.h - player.pos.y;
              const minPen = Math.min(left, right, top, bottom);
              if (minPen === left) { nx = -1; overlap = left + player.radius; }
              else if (minPen === right) { nx = 1; overlap = right + player.radius; }
              else if (minPen === top) { ny = -1; overlap = top + player.radius; }
              else { ny = 1; overlap = bottom + player.radius; }
            }

            player.pos.x += nx * overlap;
            player.pos.y += ny * overlap;

            const vn = player.vel.x * nx + player.vel.y * ny;
            if (vn < 0) {
              const restitution = 0.78;
              player.vel.x -= (1 + restitution) * vn * nx;
              player.vel.y -= (1 + restitution) * vn * ny;
              callbacks.onBounce(player.pos);
            }
          }
        }
      }

      player.recordTrail();

      // Collectibles
      for (const item of collectibles) {
        if (!item.collected && player.pos.dist(item.pos) < player.radius + item.radius) {
          item.collected = true;
          callbacks.onCollect(item);
        }
      }

      // Metal object collisions (elastic metallic bounce)
      for (const m of metals) {
        const diff = player.pos.sub(m.pos);
        const minDist = player.radius + m.radius;
        const dist = diff.mag();
        if (dist < minDist && dist > 0.001) {
          const n = diff.norm();
          player.pos = m.pos.add(n.scale(minDist));
          const dot = player.vel.x * n.x + player.vel.y * n.y;
          player.vel = player.vel.sub(n.scale(1.8 * dot));
          m.vel = n.scale(-120);
        }
        m.pos = m.pos.add(m.vel.scale(dt));
        m.vel = m.vel.scale(0.92);
      }

      // Goal portal
      if (player.pos.dist(portal.pos) < player.radius + portal.radius - 4) {
        callbacks.onGoalReached();
      }
    }
  }

  // ============================================================================
  // 7. LEVEL MANAGER
  // ============================================================================
  class LevelManager {
    constructor() {
      this.levels = [
        // Level 1: MAGNETIC BASICS
        {
          name: "MAGNETIC BASICS",
          spawn: [110, 290],
          portal: [850, 290],
          poles: [
            new MagneticPole(480, 170, Polarity.NORTH, 1900000),
            new MagneticPole(480, 410, Polarity.SOUTH, 1900000)
          ],
          obstacles: [
            new Obstacle(360, 420, 240, 20, false) // Laboratory platform
          ],
          zones: [
            new MagneticZone(260, 200, 140, 180, 0, -140, Polarity.SOUTH)
          ],
          metals: [
            new MetalObject(620, 200, 16)
          ],
          collectibles: [
            new Collectible(320, 290),
            new Collectible(480, 290),
            new Collectible(640, 290)
          ]
        },
        // Level 2: SWITCH CONTROL (Strict Magnetic Energy Limit)
        {
          name: "SWITCH CONTROL",
          energyLimit: 100,
          spawn: [110, 460],
          portal: [840, 120],
          poles: [
            new MagneticPole(480, 290, Polarity.SOUTH, 2300000)
          ],
          obstacles: [
            new Obstacle(310, 250, 30, 220, false),
            new Obstacle(620, 0, 30, 580, false) // Blocked pathway unlocked by switch
          ],
          switches: [
            new FieldSwitch(420, 460, 1)
          ],
          movingPlatforms: [
            new MovingPlatform(460, 120, 90, 18, 0, 130, 1.5)
          ],
          zones: [
            new MagneticZone(410, 70, 140, 120, 160, 0, Polarity.NORTH)
          ],
          metals: [
            new MetalObject(360, 150, 16),
            new MetalObject(590, 410, 16)
          ],
          collectibles: [
            new Collectible(250, 200),
            new Collectible(480, 160),
            new Collectible(710, 340)
          ]
        },
        // Level 3: FINAL REACTOR (All Mechanics + Limited Energy + Dramatic Reactor Lighting)
        {
          name: "FINAL REACTOR",
          energyLimit: 120,
          spawn: [90, 290],
          portal: [880, 290],
          poles: [
            new MagneticPole(330, 140, Polarity.NORTH, 2300000),
            new MagneticPole(330, 440, Polarity.SOUTH, 2300000),
            new MagneticPole(610, 290, Polarity.NORTH, 2500000)
          ],
          obstacles: [
            new Obstacle(470, 165, 26, 250, false),
            new Obstacle(740, 0, 24, 170, true),
            new Obstacle(740, 410, 24, 170, true),
            new Obstacle(740, 170, 24, 240, false, true) // Electric gate unlocked by timed switch
          ],
          switches: [
            new FieldSwitch(560, 290, 3, 7.0) // 7-second timed switch
          ],
          reactorCores: [
            new ReactorCore(540, 130, "C1"),
            new ReactorCore(540, 450, "C2"),
            new ReactorCore(320, 290, "C3")
          ],
          movingPlatforms: [
            new MovingPlatform(230, 110, 18, 110, 0, 240, 1.9),
            new MovingPlatform(390, 275, 70, 14, 0, -100, 2.3),
            new MovingPlatform(650, 90, 18, 90, 0, 300, 2.1)
          ],
          zones: [
            new MagneticZone(150, 180, 100, 220, 190, 0, Polarity.SOUTH),
            new MagneticZone(520, 60, 160, 90, 0, 160, Polarity.NORTH)
          ],
          metals: [
            new MetalObject(540, 130, 17),
            new MetalObject(540, 450, 17),
            new MetalObject(290, 290, 15)
          ],
          collectibles: [
            new Collectible(250, 170),
            new Collectible(483, 110),
            new Collectible(752, 290)
          ]
        }
      ];
    }

    getLevel(index) {
      const def = this.levels[index];
      return {
        name: def.name,
        energyLimit: def.energyLimit || null,
        energy: def.energyLimit || null,
        player: new Player(def.spawn[0], def.spawn[1]),
        portal: new GoalPortal(def.portal[0], def.portal[1]),
        poles: def.poles.map((p) => new MagneticPole(p.pos.x, p.pos.y, p.polarity, p.strength)),
        obstacles: def.obstacles.map((o) => new Obstacle(o.x, o.y, o.w, o.h, o.isHazard, o.isElectric)),
        zones: (def.zones || []).map((z) => new MagneticZone(z.x, z.y, z.w, z.h, z.force.x, z.force.y, z.polarity)),
        metals: (def.metals || []).map((m) => new MetalObject(m.pos.x, m.pos.y, m.radius)),
        switches: (def.switches || []).map((sw) => new FieldSwitch(sw.pos.x, sw.pos.y, sw.targetObstacleIndex, sw.duration)),
        reactorCores: (def.reactorCores || []).map((rc) => new ReactorCore(rc.pos.x, rc.pos.y, rc.label)),
        movingPlatforms: (def.movingPlatforms || []).map((mp) => new MovingPlatform(mp.baseX, mp.baseY, mp.w, mp.h, mp.dx, mp.dy, mp.speed)),
        collectibles: def.collectibles.map((c) => new Collectible(c.pos.x, c.pos.y))
      };
    }

    get count() {
      return this.levels.length;
    }
  }

  // ============================================================================
  // 8. RENDERER
  // ============================================================================
  class Renderer {
    constructor(ctx, physics) {
      this.ctx = ctx;
      this.physics = physics;
      this.showVectors = true;
      this.ambientMotes = Array.from({ length: 36 }, () => ({
        x: Math.random() * CANVAS_WIDTH,
        y: Math.random() * CANVAS_HEIGHT,
        r: 0.8 + Math.random() * 1.8,
        speed: 8 + Math.random() * 16,
        phase: Math.random() * Math.PI * 2,
        color: Math.random() > 0.5 ? "34, 211, 238" : "168, 85, 247"
      }));
    }

    draw(state, level, aimState, particles, time, levelIndex = 0) {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      this._drawAmbientMotes(ctx, time);
      if (levelIndex === 2) {
        this._drawReactorAtmosphere(ctx, time);
      }
      this._drawBackgroundGrid(ctx);
      this._drawLabFrame(ctx);
      if (this.showVectors) {
        this._drawFieldVectors(ctx, level.poles, level.player.polarity);
      }
      this._drawMagneticFieldLines(ctx, level.poles, time);
      this._drawMagneticWaves(ctx, level.poles, time);
      this._drawMagneticZones(ctx, level.zones, time);
      this._drawSwitches(ctx, level.switches, time);
      this._drawReactorCores(ctx, level.reactorCores, level.portal, time);
      this._drawObstacles(ctx, level.obstacles);
      this._drawMovingPlatforms(ctx, level.movingPlatforms);
      this._drawMetalObjects(ctx, level.metals);
      this._drawPortal(ctx, level.portal, time);
      this._drawCollectibles(ctx, level.collectibles, time);
      this._drawPoles(ctx, level.poles, time);
      this._drawTrail(ctx, level.player.trail);
      this._drawPlayer(ctx, level.player, time);

      if (levelIndex === 0 && state === GameState.PLAYING) {
        this._drawTutorialHints(ctx, level, time);
      }

      if (aimState.active && !level.player.launched && state === GameState.PLAYING) {
        this._drawAimGuide(ctx, level.player.pos, aimState.current);
      }

      this._drawParticles(ctx, particles.particles);
    }

    _drawTutorialHints(ctx, level, time) {
      ctx.save();
      ctx.textAlign = "center";
      ctx.font = "600 12px sans-serif";

      // Top contextual instruction banner
      const bannerText = !level.player.launched
        ? "TUTORIAL: Drag back from the metallic sphere to launch toward the portal"
        : "PRESS [SPACE] to flip polarity • Drag poles to move • Double-click to place a new pole";

      ctx.fillStyle = "rgba(7, 13, 31, 0.78)";
      ctx.strokeStyle = "rgba(34, 211, 238, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(CANVAS_WIDTH / 2 - 270, 16, 540, 28, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#22d3ee";
      ctx.fillText(bannerText, CANVAS_WIDTH / 2, 34);

      // Pulsing launch ring before launch
      if (!level.player.launched) {
        const pulse = 1 + Math.sin(time * 4) * 0.15;
        ctx.strokeStyle = "rgba(34, 211, 238, 0.55)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(level.player.pos.x, level.player.pos.y, 26 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(241, 245, 249, 0.85)";
        ctx.fillText("DRAG TO LAUNCH", level.player.pos.x, level.player.pos.y + 44);
      }

      // Portal label
      ctx.fillStyle = "rgba(52, 211, 153, 0.85)";
      ctx.fillText("PORTAL", level.portal.pos.x, level.portal.pos.y + 40);
      ctx.restore();
    }

    _drawReactorAtmosphere(ctx, time) {
      ctx.save();
      // Dramatic red, blue, and violet reactor lighting
      const gLeft = ctx.createRadialGradient(220, CANVAS_HEIGHT / 2, 20, 220, CANVAS_HEIGHT / 2, 320);
      gLeft.addColorStop(0, "rgba(255, 59, 107, 0.16)");
      gLeft.addColorStop(1, "rgba(255, 59, 107, 0)");
      ctx.fillStyle = gLeft;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      const gCenter = ctx.createRadialGradient(CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2, 30, CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2, 340);
      gCenter.addColorStop(0, "rgba(168, 85, 247, 0.18)");
      gCenter.addColorStop(1, "rgba(168, 85, 247, 0)");
      ctx.fillStyle = gCenter;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      const gRight = ctx.createRadialGradient(780, CANVAS_HEIGHT / 2, 20, 780, CANVAS_HEIGHT / 2, 280);
      gRight.addColorStop(0, "rgba(59, 130, 246, 0.18)");
      gRight.addColorStop(1, "rgba(59, 130, 246, 0)");
      ctx.fillStyle = gRight;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      // Rotating reactor containment ring
      ctx.translate(CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2);
      ctx.rotate(time * 0.25);
      ctx.strokeStyle = "rgba(168, 85, 247, 0.2)";
      ctx.lineWidth = 2;
      ctx.setLineDash([18, 14]);
      ctx.beginPath();
      ctx.arc(0, 0, 210, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    _drawAmbientMotes(ctx, time) {
      for (const m of this.ambientMotes) {
        const y = (m.y - time * m.speed) % CANVAS_HEIGHT;
        const wrappedY = y < 0 ? y + CANVAS_HEIGHT : y;
        const x = m.x + Math.sin(time * 0.8 + m.phase) * 10;
        const alpha = 0.2 + 0.25 * Math.sin(time * 2 + m.phase);
        ctx.fillStyle = `rgba(${m.color}, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(x, wrappedY, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawLabFrame(ctx) {
      const pad = 14;
      const len = 22;
      ctx.save();
      ctx.strokeStyle = "rgba(34, 211, 238, 0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      // Top-left
      ctx.moveTo(pad, pad + len); ctx.lineTo(pad, pad); ctx.lineTo(pad + len, pad);
      // Top-right
      ctx.moveTo(CANVAS_WIDTH - pad - len, pad); ctx.lineTo(CANVAS_WIDTH - pad, pad); ctx.lineTo(CANVAS_WIDTH - pad, pad + len);
      // Bottom-left
      ctx.moveTo(pad, CANVAS_HEIGHT - pad - len); ctx.lineTo(pad, CANVAS_HEIGHT - pad); ctx.lineTo(pad + len, CANVAS_HEIGHT - pad);
      // Bottom-right
      ctx.moveTo(CANVAS_WIDTH - pad - len, CANVAS_HEIGHT - pad); ctx.lineTo(CANVAS_WIDTH - pad, CANVAS_HEIGHT - pad); ctx.lineTo(CANVAS_WIDTH - pad, CANVAS_HEIGHT - pad - len);
      ctx.stroke();
      ctx.restore();
    }

    _drawMagneticFieldLines(ctx, poles, time) {
      for (const pole of poles) {
        if (!pole.active) continue;
        const isNorth = pole.polarity === Polarity.NORTH;
        const color = isNorth ? "255, 59, 107" : "34, 211, 238";
        const strengthRatio = Math.min(1.6, Math.max(0.4, pole.strength / 2000000));
        const lineCount = 8;
        const maxLen = 58 * strengthRatio;

        ctx.save();
        ctx.translate(pole.pos.x, pole.pos.y);
        for (let i = 0; i < lineCount; i++) {
          const angle = (i / lineCount) * Math.PI * 2 + time * 0.15 * pole.polarity;
          ctx.save();
          ctx.rotate(angle);
          ctx.strokeStyle = `rgba(${color}, 0.32)`;
          ctx.lineWidth = 1.3;
          ctx.setLineDash([6, 6]);
          // Flow outward for North (+), inward for South (-)
          ctx.lineDashOffset = isNorth ? -time * 28 : time * 28;
          ctx.beginPath();
          ctx.moveTo(pole.radius + 4, 0);
          ctx.quadraticCurveTo(pole.radius + maxLen * 0.5, 10 * pole.polarity, pole.radius + maxLen, 0);
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }
    }

    _drawMagneticWaves(ctx, poles, time) {
      for (const pole of poles) {
        if (!pole.active) continue;
        const color = pole.polarity === Polarity.NORTH ? "255, 59, 107" : "34, 211, 238";
        for (let i = 0; i < 3; i++) {
          const progress = ((time * 0.45 + i / 3) % 1);
          const radius = pole.radius + progress * 85;
          const alpha = (1 - progress) * 0.28;
          ctx.strokeStyle = `rgba(${color}, ${alpha.toFixed(2)})`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(pole.pos.x, pole.pos.y, radius, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    _drawBackgroundGrid(ctx) {
      ctx.strokeStyle = COLORS.gridLine;
      ctx.lineWidth = 1;
      const step = 40;
      ctx.beginPath();
      for (let x = step; x < CANVAS_WIDTH; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, CANVAS_HEIGHT);
      }
      for (let y = step; y < CANVAS_HEIGHT; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(CANVAS_WIDTH, y);
      }
      ctx.stroke();
    }

    _drawFieldVectors(ctx, poles, playerPolarity) {
      const spacing = 48;
      ctx.lineWidth = 1.2;

      for (let x = spacing / 2; x < CANVAS_WIDTH; x += spacing) {
        for (let y = spacing / 2; y < CANVAS_HEIGHT; y += spacing) {
          const force = this.physics.computeMagneticForce(new Vector2(x, y), playerPolarity, poles);
          const mag = force.mag();
          if (mag < 5) continue;

          const dir = force.norm();
          const len = Math.min(14, 4 + Math.log10(mag) * 2.5);
          const alpha = Math.min(0.45, 0.08 + mag / 1200);

          ctx.strokeStyle = `rgba(148, 163, 184, ${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + dir.x * len, y + dir.y * len);
          ctx.stroke();
        }
      }
    }

    _drawMagneticZones(ctx, zones, time) {
      for (const z of zones) {
        const pulse = 0.08 + Math.sin(time * 2.5) * 0.03;
        ctx.save();
        ctx.fillStyle = `rgba(34, 211, 238, ${pulse.toFixed(2)})`;
        ctx.strokeStyle = "rgba(34, 211, 238, 0.35)";
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(z.x, z.y, z.w, z.h, 10);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    _drawMetalObjects(ctx, metals) {
      for (const m of metals) {
        ctx.save();
        ctx.translate(m.pos.x, m.pos.y);
        const grad = ctx.createRadialGradient(-4, -4, 2, 0, 0, m.radius);
        grad.addColorStop(0, "#e2e8f0");
        grad.addColorStop(0.6, "#64748b");
        grad.addColorStop(1, "#1e293b");
        ctx.fillStyle = grad;
        ctx.strokeStyle = "rgba(148, 163, 184, 0.6)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, m.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    _drawSwitches(ctx, switches, time) {
      for (const sw of switches) {
        const color = sw.activated ? COLORS.portal : COLORS.violet;
        ctx.save();
        ctx.translate(sw.pos.x, sw.pos.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, sw.radius + Math.sin(time * 3) * 2, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = sw.activated ? "rgba(52, 211, 153, 0.25)" : "rgba(168, 85, 247, 0.22)";
        ctx.beginPath();
        ctx.arc(0, 0, sw.radius - 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#f1f5f9";
        ctx.font = "bold 9px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const label = sw.activated ? (sw.duration > 0 ? `${Math.ceil(sw.timer)}s` : "OPEN") : "SWITCH";
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }
    }

    _drawReactorCores(ctx, cores, portal, time) {
      if (!cores || cores.length === 0) return;
      const allActive = cores.every((c) => c.activated);

      // Draw energy conduits linking cores to portal
      ctx.save();
      for (const core of cores) {
        ctx.strokeStyle = core.activated
          ? "rgba(52, 211, 153, 0.55)"
          : "rgba(168, 85, 247, 0.22)";
        ctx.lineWidth = core.activated ? 2.5 : 1.2;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -time * 24;
        ctx.beginPath();
        ctx.moveTo(core.pos.x, core.pos.y);
        ctx.lineTo(portal.pos.x, portal.pos.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      for (const core of cores) {
        const color = core.activated ? COLORS.portal : COLORS.violet;
        const pulse = 1 + Math.sin(time * 4) * 0.08;
        ctx.save();
        ctx.translate(core.pos.x, core.pos.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(0, 0, core.radius * pulse, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = core.activated ? "rgba(52, 211, 153, 0.28)" : "rgba(168, 85, 247, 0.18)";
        ctx.beginPath();
        ctx.arc(0, 0, core.radius - 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#f8fafc";
        ctx.font = "bold 10px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(core.activated ? "ON" : core.label, 0, 0);
        ctx.restore();
      }

      if (allActive) {
        ctx.fillStyle = COLORS.portal;
        ctx.font = "bold 13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("REACTOR SHUTDOWN COMPLETE — PORTAL ACTIVE", CANVAS_WIDTH / 2, 34);
      }
      ctx.restore();
    }

    _drawMovingPlatforms(ctx, platforms) {
      for (const mp of platforms) {
        ctx.save();
        ctx.fillStyle = "rgba(168, 85, 247, 0.25)";
        ctx.strokeStyle = COLORS.violet;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(mp.x, mp.y, mp.w, mp.h, 6);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    _drawObstacles(ctx, obstacles) {
      for (const obs of obstacles) {
        if (obs.open) continue;
        if (obs.isElectric) {
          ctx.fillStyle = "rgba(34, 211, 238, 0.22)";
          ctx.strokeStyle = COLORS.south;
        } else {
          ctx.fillStyle = obs.isHazard ? "rgba(249, 115, 22, 0.25)" : COLORS.obstacle;
          ctx.strokeStyle = obs.isHazard ? COLORS.hazard : COLORS.obstacleBorder;
        }
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(obs.x, obs.y, obs.w, obs.h, 6);
        ctx.fill();
        ctx.stroke();
      }
    }

    _drawPortal(ctx, portal, time) {
      const pulse = 1 + Math.sin(time * 4) * 0.08;
      ctx.save();
      ctx.translate(portal.pos.x, portal.pos.y);

      const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, portal.radius * 1.4 * pulse);
      grad.addColorStop(0, "rgba(52, 211, 153, 0.9)");
      grad.addColorStop(1, "rgba(52, 211, 153, 0)");

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, portal.radius * 1.4 * pulse, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = COLORS.portal;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, portal.radius * pulse, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    _drawCollectibles(ctx, collectibles, time) {
      for (const item of collectibles) {
        if (item.collected) continue;
        const bob = Math.sin(time * 5 + item.pos.x) * 3;
        ctx.save();
        ctx.translate(item.pos.x, item.pos.y + bob);
        ctx.fillStyle = COLORS.gold;
        ctx.shadowColor = COLORS.gold;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(0, 0, item.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    _drawPoles(ctx, poles, time) {
      for (const pole of poles) {
        const color = pole.polarity === Polarity.NORTH ? COLORS.north : COLORS.south;
        const label = pole.polarity === Polarity.NORTH ? "N" : "S";
        const ringRadius = pole.radius + 10 + Math.sin(time * 3) * 3;

        ctx.save();
        ctx.translate(pole.pos.x, pole.pos.y);
        if (!pole.active) ctx.globalAlpha = 0.35;

        // Outer magnetic aura
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        // Core
        ctx.globalAlpha = 1;
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(0, 0, pole.radius, 0, Math.PI * 2);
        ctx.fill();

        // Label
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#04070f";
        ctx.font = "bold 14px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 0, 1);

        // Strength indicator badge
        const powerPct = pole.active ? `${Math.round((pole.strength / 2000000) * 100)}%` : "OFF";
        ctx.fillStyle = "rgba(241, 245, 249, 0.75)";
        ctx.font = "600 10px sans-serif";
        ctx.fillText(powerPct, 0, pole.radius + 14);
        ctx.restore();
      }
    }

    _drawTrail(ctx, trail) {
      for (let i = 0; i < trail.length; i++) {
        const pt = trail[i];
        const alpha = (i / trail.length) * 0.45;
        const color = pt.polarity === Polarity.NORTH ? "255, 77, 109" : "56, 189, 248";
        ctx.fillStyle = `rgba(${color}, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(pt.pos.x, pt.pos.y, 4 + (i / trail.length) * 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawPlayer(ctx, player, time = 0) {
      const color = player.polarity === Polarity.NORTH ? COLORS.north : COLORS.south;
      const speed = player.vel.mag();
      const glow = 14 + Math.min(18, speed * 0.03);

      ctx.save();
      ctx.translate(player.pos.x, player.pos.y);

      // Rotating magnetic aura ring
      ctx.save();
      ctx.rotate(time * 2.5 * player.polarity);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, player.radius + 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Metallic sphere body with specular highlight
      const grad = ctx.createRadialGradient(-4, -4, 2, 0, 0, player.radius);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.35, color);
      grad.addColorStop(1, "#0f172a");

      ctx.fillStyle = grad;
      ctx.shadowColor = color;
      ctx.shadowBlur = glow;
      ctx.beginPath();
      ctx.arc(0, 0, player.radius, 0, Math.PI * 2);
      ctx.fill();

      // Polarity symbol
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 12px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(player.polarity === Polarity.NORTH ? "+" : "−", 0, 1);
      ctx.restore();
    }

    _drawAimGuide(ctx, startPos, currentPos) {
      const pull = startPos.sub(currentPos);
      const maxPull = 160;
      const clamped = pull.mag() > maxPull ? pull.norm().scale(maxPull) : pull;
      const target = startPos.add(clamped);

      ctx.save();
      ctx.strokeStyle = "rgba(241, 245, 249, 0.7)";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(startPos.x, startPos.y);
      ctx.lineTo(target.x, target.y);
      ctx.stroke();

      ctx.fillStyle = "#f1f5f9";
      ctx.beginPath();
      ctx.arc(target.x, target.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _drawParticles(ctx, list) {
      for (const p of list) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.pos.x, p.pos.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ============================================================================
  // 9. MAIN GAME CONTROLLER
  // ============================================================================
  class Game {
    constructor() {
      this.canvas = document.getElementById("gameCanvas");
      this.ctx = this.canvas.getContext("2d");

      this.physics = new PhysicsEngine();
      this.levels = new LevelManager();
      this.particles = new ParticleSystem();
      this.sound = new SoundFX();
      this.renderer = new Renderer(this.ctx, this.physics);

      this.state = GameState.MENU;
      this.currentLevelIndex = 0;
      this.attempts = 0;
      this.score = 0;
      this.levelTime = 0;
      this.lastStars = 0;
      this.levelData = this.levels.getLevel(0);

      this.aimState = { active: false, current: new Vector2(0, 0) };
      this.dragPole = null;
      this.dragMoved = false;
      this.lastTime = 0;
      this.elapsed = 0;

      this._bindUI();
      this._bindInput();
      this._updateHUD();
      this._showOverlay(GameState.MENU);

      requestAnimationFrame((t) => this._loop(t));
    }

    _bindUI() {
      this.ui = {
        level: document.getElementById("hud-level"),
        score: document.getElementById("hud-score"),
        timer: document.getElementById("hud-timer"),
        cores: document.getElementById("hud-cores"),
        polarity: document.getElementById("hud-polarity"),
        attempts: document.getElementById("hud-attempts"),
        energyWrap: document.getElementById("hud-energy-wrap"),
        energyBar: document.getElementById("hud-energy-bar"),
        energyText: document.getElementById("hud-energy-text"),
        overlay: document.getElementById("overlay"),
        title: document.getElementById("overlay-title"),
        subtitle: document.getElementById("overlay-subtitle"),
        stats: document.getElementById("overlay-stats"),
        btnPrimary: document.getElementById("btn-primary"),
        btnLevelSelect: document.getElementById("btn-level-select"),
        btnHowToPlay: document.getElementById("btn-how-to-play"),
        btnSettings: document.getElementById("btn-settings"),
        btnSecondary: document.getElementById("btn-secondary"),
        panelLevels: document.getElementById("panel-levels"),
        panelHowto: document.getElementById("panel-howto"),
        panelSettings: document.getElementById("panel-settings"),
        btnSettingSound: document.getElementById("btn-setting-sound"),
        btnSettingVectors: document.getElementById("btn-setting-vectors"),
        menuCoreWrap: document.getElementById("menu-core-wrap"),
        menuCoreCanvas: document.getElementById("menuCoreCanvas"),
        btnPolarity: document.getElementById("btn-polarity"),
        btnRestart: document.getElementById("btn-restart"),
        btnPause: document.getElementById("btn-pause"),
        btnSound: document.getElementById("btn-sound")
      };

      this.menuCoreCtx = this.ui.menuCoreCanvas.getContext("2d");
      this.menuParticles = Array.from({ length: 18 }, (_, i) => ({
        angle: (i / 18) * Math.PI * 2,
        dist: 36 + (i % 3) * 14,
        speed: (0.6 + (i % 4) * 0.25) * (i % 2 === 0 ? 1 : -1),
        size: 1.5 + (i % 3) * 0.8
      }));

      this._buildLevelSelect();

      this.ui.btnPrimary.addEventListener("click", () => this._handlePrimaryAction());
      this.ui.btnLevelSelect.addEventListener("click", () => this._toggleSubPanel(this.ui.panelLevels));
      this.ui.btnHowToPlay.addEventListener("click", () => this._toggleSubPanel(this.ui.panelHowto));
      this.ui.btnSettings.addEventListener("click", () => this._toggleSubPanel(this.ui.panelSettings));
      this.ui.btnSettingSound.addEventListener("click", () => this._toggleSound());
      this.ui.btnSettingVectors.addEventListener("click", () => this._toggleVectors());
      this.ui.btnSecondary.addEventListener("click", () => this._goToMenu());
      this.ui.btnPolarity.addEventListener("click", () => this._flipPolarity());
      this.ui.btnRestart.addEventListener("click", () => this._restartLevel());
      this.ui.btnPause.addEventListener("click", () => this._togglePause());
      this.ui.btnSound.addEventListener("click", () => this._toggleSound());
    }

    _buildLevelSelect() {
      const illustrations = [
        `<svg class="level-illus" viewBox="0 0 64 48"><circle cx="20" cy="24" r="9" fill="#ff3b6b"/><circle cx="44" cy="24" r="9" fill="#22d3ee"/><path d="M29 24h6" stroke="#94a3b8" stroke-width="2" stroke-dasharray="2 2"/></svg>`,
        `<svg class="level-illus" viewBox="0 0 64 48"><rect x="29" y="8" width="6" height="32" rx="3" fill="#38bdf8" opacity="0.5"/><circle cx="18" cy="34" r="7" fill="#22d3ee"/><path d="M18 34 Q32 6 46 16" fill="none" stroke="#a855f7" stroke-width="2.5"/></svg>`,
        `<svg class="level-illus" viewBox="0 0 64 48"><circle cx="32" cy="24" r="14" fill="none" stroke="#a855f7" stroke-width="2"/><circle cx="32" cy="24" r="6" fill="#ff3b6b"/><circle cx="14" cy="14" r="4" fill="#22d3ee"/><circle cx="50" cy="34" r="4" fill="#22d3ee"/></svg>`
      ];

      this.unlockedLevel = Number(localStorage.getItem("mf_unlocked") || 0);
      this.completedLevels = JSON.parse(localStorage.getItem("mf_completed") || "[]");

      this.ui.panelLevels.innerHTML = "";
      const grid = document.createElement("div");
      grid.className = "level-grid";

      this.levels.levels.forEach((lvl, idx) => {
        const isCompleted = this.completedLevels.includes(idx);
        const isUnlocked = idx <= this.unlockedLevel || isCompleted;
        const statusClass = isCompleted ? "completed" : isUnlocked ? "unlocked" : "locked";
        const statusLabel = isCompleted ? "COMPLETED" : isUnlocked ? "UNLOCKED" : "LOCKED";

        const card = document.createElement("button");
        card.className = `level-card ${statusClass}`;
        card.disabled = !isUnlocked;
        card.innerHTML = `
          ${illustrations[idx] || ""}
          <span class="level-tag">LEVEL ${idx + 1}</span>
          <strong class="level-title">${lvl.name}</strong>
          <span class="level-status ${statusClass}">${statusLabel}</span>
          <div class="level-progress-bar"><div class="level-progress-fill"></div></div>
        `;
        if (isUnlocked) {
          card.addEventListener("click", () => {
            this.currentLevelIndex = idx;
            this.attempts = 0;
            this._restartLevel();
          });
        }
        grid.appendChild(card);
      });
      this.ui.panelLevels.appendChild(grid);
    }

    _toggleSubPanel(targetPanel) {
      const panels = [this.ui.panelLevels, this.ui.panelHowto, this.ui.panelSettings];
      const wasHidden = targetPanel.classList.contains("hidden");
      panels.forEach((p) => p.classList.add("hidden"));
      if (wasHidden) {
        targetPanel.classList.remove("hidden");
      }
    }

    _toggleVectors() {
      this.renderer.showVectors = !this.renderer.showVectors;
      this.ui.btnSettingVectors.textContent = this.renderer.showVectors ? "ON" : "OFF";
    }

    _bindInput() {
      const getCanvasPos = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const scaleX = CANVAS_WIDTH / rect.width;
        const scaleY = CANVAS_HEIGHT / rect.height;
        return new Vector2((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
      };

      this.canvas.addEventListener("pointerdown", (e) => {
        if (this.state !== GameState.PLAYING) return;
        const pos = getCanvasPos(e);

        // Check if clicking an existing magnetic pole to move/adjust
        for (const pole of this.levelData.poles) {
          if (pos.dist(pole.pos) <= pole.radius + 8) {
            this.dragPole = pole;
            this.dragMoved = false;
            return;
          }
        }

        if (!this.levelData.player.launched && pos.dist(this.levelData.player.pos) < 55) {
          this.aimState.active = true;
          this.aimState.current = pos;
        } else if (this.levelData.player.launched) {
          this._flipPolarity();
        }
      });

      this.canvas.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        if (this.state !== GameState.PLAYING) return;
        const pos = getCanvasPos(e);
        for (const pole of this.levelData.poles) {
          if (pos.dist(pole.pos) <= pole.radius + 12) {
            if (!pole.active && !this._consumeEnergy(15)) return;
            pole.active = !pole.active;
            this.sound.activate(pole.active);
            return;
          }
        }
      });

      this.canvas.addEventListener("dblclick", (e) => {
        if (this.state !== GameState.PLAYING) return;
        const pos = getCanvasPos(e);
        if (this.levelData.poles.length < 8) {
          if (!this._consumeEnergy(25)) return;
          this.levelData.poles.push(new MagneticPole(pos.x, pos.y, Polarity.NORTH, 1900000));
          this.particles.emit(pos, COLORS.north, 10, 90);
        }
      });

      this.canvas.addEventListener("wheel", (e) => {
        if (this.state !== GameState.PLAYING) return;
        const pos = getCanvasPos(e);
        for (const pole of this.levelData.poles) {
          if (pos.dist(pole.pos) <= pole.radius + 20) {
            e.preventDefault();
            if (!this._consumeEnergy(8)) return;
            const delta = e.deltaY < 0 ? 200000 : -200000;
            pole.strength = Math.max(600000, Math.min(3600000, pole.strength + delta));
            return;
          }
        }
      }, { passive: false });

      window.addEventListener("pointermove", (e) => {
        const pos = getCanvasPos(e);
        if (this.dragPole) {
          this.dragMoved = true;
          this.dragPole.pos.x = Math.max(30, Math.min(CANVAS_WIDTH - 30, pos.x));
          this.dragPole.pos.y = Math.max(30, Math.min(CANVAS_HEIGHT - 30, pos.y));
          return;
        }
        if (!this.aimState.active) return;
        this.aimState.current = pos;
      });

      window.addEventListener("pointerup", () => {
        if (this.dragPole) {
          if (!this.dragMoved) {
            // Click without drag toggles pole polarity
            this.dragPole.polarity = this.dragPole.polarity === Polarity.NORTH ? Polarity.SOUTH : Polarity.NORTH;
            this.sound.flip(this.dragPole.polarity);
          }
          this.dragPole = null;
          return;
        }
        if (!this.aimState.active) return;
        this.aimState.active = false;
        const pull = this.levelData.player.pos.sub(this.aimState.current);
        if (pull.mag() > 12) {
          const clamped = pull.mag() > 160 ? pull.norm().scale(160) : pull;
          this.levelData.player.vel = clamped.scale(3.4);
          this.levelData.player.launched = true;
          this.attempts++;
          this.sound.launch();
          this._updateHUD();
        }
      });

      window.addEventListener("keydown", (e) => {
        if (e.code === "Space") {
          e.preventDefault();
          if (this.state === GameState.PLAYING) this._flipPolarity();
        } else if (e.key.toLowerCase() === "n" && this.state === GameState.PLAYING) {
          this.levelData.player.polarity = Polarity.NORTH;
          this.sound.flip(Polarity.NORTH);
          this._updateHUD();
        } else if (e.key.toLowerCase() === "s" && this.state === GameState.PLAYING) {
          this.levelData.player.polarity = Polarity.SOUTH;
          this.sound.flip(Polarity.SOUTH);
          this._updateHUD();
        } else if (e.key.toLowerCase() === "f" && this.state === GameState.PLAYING) {
          const allActive = this.levelData.poles.every((p) => p.active);
          this.levelData.poles.forEach((p) => { p.active = !allActive; });
        } else if (e.key.toLowerCase() === "r") {
          if (this.state === GameState.PLAYING || this.state === GameState.GAME_OVER) {
            this._restartLevel();
          }
        } else if (e.key.toLowerCase() === "p") {
          if (this.state === GameState.PLAYING || this.state === GameState.PAUSED) {
            this._togglePause();
          }
        } else if (e.key.toLowerCase() === "m") {
          this._toggleSound();
        }
      });
    }

    _consumeEnergy(amount) {
      if (this.levelData.energyLimit === null) return true;
      if (this.levelData.energy < amount) {
        this.sound.fail();
        return false;
      }
      this.levelData.energy -= amount;
      this._updateHUD();
      return true;
    }

    _flipPolarity() {
      if (this.state !== GameState.PLAYING) return;
      this.levelData.player.flipPolarity();
      this.sound.flip(this.levelData.player.polarity);
      const color = this.levelData.player.polarity === Polarity.NORTH ? COLORS.north : COLORS.south;
      this.particles.emit(this.levelData.player.pos, color, 8, 80);
      this._updateHUD();
    }

    _restartLevel() {
      this.levelData = this.levels.getLevel(this.currentLevelIndex);
      this.levelTime = 0;
      this.particles.clear();
      this.state = GameState.PLAYING;
      this._hideOverlay();
      this._updateHUD();
    }

    _togglePause() {
      if (this.state === GameState.PLAYING) {
        this.state = GameState.PAUSED;
        this._showOverlay(GameState.PAUSED);
      } else if (this.state === GameState.PAUSED) {
        this.state = GameState.PLAYING;
        this._hideOverlay();
      }
    }

    _toggleSound() {
      this.sound.enabled = !this.sound.enabled;
      this.ui.btnSound.textContent = `Sound: ${this.sound.enabled ? "ON" : "OFF"}`;
      this.ui.btnSettingSound.textContent = this.sound.enabled ? "ON" : "OFF";
    }

    _goToMenu() {
      this.currentLevelIndex = 0;
      this.attempts = 0;
      this.levelData = this.levels.getLevel(0);
      this.particles.clear();
      this.state = GameState.MENU;
      this._showOverlay(GameState.MENU);
      this._updateHUD();
    }

    _handlePrimaryAction() {
      if (this.state === GameState.MENU || this.state === GameState.VICTORY) {
        this.currentLevelIndex = 0;
        this.attempts = 0;
        this._restartLevel();
      } else if (this.state === GameState.PAUSED) {
        this._togglePause();
      } else if (this.state === GameState.GAME_OVER) {
        this._restartLevel();
      } else if (this.state === GameState.LEVEL_COMPLETE) {
        this.currentLevelIndex++;
        this._restartLevel();
      }
    }

    _showOverlay(state) {
      this.ui.overlay.classList.add("visible");
      this.ui.stats.classList.add("hidden");
      this.ui.btnSecondary.classList.add("hidden");
      this.ui.panelLevels.classList.add("hidden");
      this.ui.panelHowto.classList.add("hidden");
      this.ui.panelSettings.classList.add("hidden");

      const isMenu = state === GameState.MENU;
      this.ui.menuCoreWrap.classList.toggle("hidden", !isMenu);
      this.ui.btnLevelSelect.classList.toggle("hidden", !isMenu);
      this.ui.btnHowToPlay.classList.toggle("hidden", !isMenu);
      this.ui.btnSettings.classList.toggle("hidden", !isMenu);

      if (state === GameState.MENU) {
        this.ui.title.textContent = "MAGNETIC FIELD";
        this.ui.subtitle.innerHTML =
          'Harness attraction and repulsion. Drag from the probe to launch, then press <kbd>Space</kbd> or click <strong>Flip Polarity</strong> mid-flight to steer through magnetic poles!';
        this.ui.btnPrimary.textContent = "START GAME";
      } else if (state === GameState.PAUSED) {
        this.ui.title.textContent = "PAUSED";
        this.ui.subtitle.textContent = `Level ${this.currentLevelIndex + 1}: ${this.levelData.name}`;
        this.ui.btnPrimary.textContent = "Resume";
        this.ui.btnSecondary.classList.remove("hidden");
      } else if (state === GameState.LEVEL_COMPLETE) {
        const collected = this.levelData.collectibles.filter((c) => c.collected).length;
        const stars = "★".repeat(this.lastStars) + "☆".repeat(3 - this.lastStars);
        this.ui.title.textContent = "LEVEL COMPLETE";
        this.ui.subtitle.textContent = `Cleared "${this.levelData.name}"!`;
        this.ui.stats.innerHTML = `<div class="star-rating">${stars}</div>Score: ${this.score} • Time: ${this._formatTime(this.levelTime)} • Cores: ${collected}/${this.levelData.collectibles.length}`;
        this.ui.stats.classList.remove("hidden");
        this.ui.btnPrimary.textContent = "Next Level";
      } else if (state === GameState.GAME_OVER) {
        this.ui.title.textContent = "PROBE DESTROYED";
        this.ui.subtitle.textContent = "You collided with a magnetic core or hazard.";
        this.ui.btnPrimary.textContent = "Retry Level";
        this.ui.btnSecondary.classList.remove("hidden");
      } else if (state === GameState.VICTORY) {
        const stars = "★".repeat(this.lastStars) + "☆".repeat(3 - this.lastStars);
        this.ui.title.textContent = "ALL LEVELS CLEARED!";
        this.ui.subtitle.textContent = "You mastered the Magnetic Field.";
        this.ui.stats.innerHTML = `<div class="star-rating">${stars}</div>Total Score: ${this.score} • Attempts: ${this.attempts}`;
        this.ui.stats.classList.remove("hidden");
        this.ui.btnPrimary.textContent = "Play Again";
      }
    }

    _hideOverlay() {
      this.ui.overlay.classList.remove("visible");
    }

    _formatTime(sec) {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    }

    _updateHUD() {
      const collected = this.levelData.collectibles.filter((c) => c.collected).length;
      this.ui.level.textContent = `${this.currentLevelIndex + 1} / ${this.levels.count}`;
      this.ui.score.textContent = `${this.score}`;
      this.ui.timer.textContent = this._formatTime(this.levelTime);
      this.ui.cores.textContent = `${collected} / ${this.levelData.collectibles.length}`;
      this.ui.attempts.textContent = `${this.attempts}`;

      const isNorth = this.levelData.player.polarity === Polarity.NORTH;
      this.ui.polarity.textContent = isNorth ? "NORTH (+)" : "SOUTH (−)";
      this.ui.polarity.className = `value ${isNorth ? "polarity-north" : "polarity-south"}`;

      if (this.levelData.energyLimit !== null) {
        this.ui.energyWrap.classList.remove("hidden");
        const pct = Math.max(0, (this.levelData.energy / this.levelData.energyLimit) * 100);
        this.ui.energyBar.style.width = `${pct}%`;
        this.ui.energyText.textContent = `${this.levelData.energy}`;
        this.ui.energyWrap.classList.toggle("energy-critical", pct <= 25);
      } else {
        this.ui.energyWrap.classList.add("hidden");
      }
    }

    _loop(timestamp) {
      const dt = Math.min(0.033, (timestamp - this.lastTime) / 1000 || 0.016);
      this.lastTime = timestamp;
      this.elapsed += dt;

      if (this.state === GameState.PLAYING) {
        this.levelTime += dt;
        this.ui.timer.textContent = this._formatTime(this.levelTime);
        this.physics.step(
          this.levelData.player,
          this.levelData.poles,
          this.levelData.obstacles,
          this.levelData.collectibles,
          this.levelData.portal,
          this.levelData.zones,
          this.levelData.metals,
          this.levelData.switches,
          this.levelData.movingPlatforms,
          this.levelData.reactorCores,
          this.elapsed,
          dt,
          {
            onCoreActivated: (core, allActive) => {
              this.sound.collect();
              this.particles.emit(core.pos, COLORS.portal, allActive ? 36 : 18, allActive ? 220 : 150);
              if (allActive) {
                this.sound.win();
                this.particles.emit(this.levelData.portal.pos, COLORS.portal, 32, 200);
              }
            },
            onSwitchActivated: (sw) => {
              this.sound.switchOn();
              this.particles.emit(sw.pos, COLORS.portal, 18, 160);
            },
            onBounce: (pos) => {
              this.sound.bounce();
              this.particles.emit(pos, "#e2e8f0", 6, 90);
            },
            onMagneticPulse: (pos, polarity) => {
              const color = polarity === Polarity.NORTH ? COLORS.north : COLORS.south;
              this.particles.emit(pos, color, 2, 55);
            },
            onCollect: (item) => {
              this.sound.collect();
              this.particles.emit(item.pos, COLORS.gold, 14, 140);
              this._updateHUD();
            },
            onHazardHit: () => {
              this.sound.fail();
              this.particles.emit(this.levelData.player.pos, COLORS.hazard, 24, 180);
              this.state = GameState.GAME_OVER;
              this._showOverlay(GameState.GAME_OVER);
            },
            onGoalReached: () => {
              this.sound.portal();
              this.sound.win();
              this.particles.emit(this.levelData.portal.pos, COLORS.portal, 28, 200);
              const collected = this.levelData.collectibles.filter((c) => c.collected).length;
              const timeBonus = Math.max(0, Math.round(500 - this.levelTime * 10));
              const energyBonus = this.levelData.energy !== null ? this.levelData.energy * 5 : 250;
              this.score += 1000 + collected * 250 + timeBonus + energyBonus;
              this.lastStars = collected >= 3 && this.levelTime < 40 ? 3 : collected >= 2 ? 2 : 1;
              if (!this.completedLevels.includes(this.currentLevelIndex)) {
                this.completedLevels.push(this.currentLevelIndex);
                localStorage.setItem("mf_completed", JSON.stringify(this.completedLevels));
              }
              if (this.currentLevelIndex + 1 > this.unlockedLevel) {
                this.unlockedLevel = this.currentLevelIndex + 1;
                localStorage.setItem("mf_unlocked", String(this.unlockedLevel));
              }
              this._buildLevelSelect();
              if (this.currentLevelIndex + 1 >= this.levels.count) {
                this.state = GameState.VICTORY;
                this._showOverlay(GameState.VICTORY);
              } else {
                this.state = GameState.LEVEL_COMPLETE;
                this._showOverlay(GameState.LEVEL_COMPLETE);
              }
            }
          }
        );
      }

      this.particles.update(dt);
      this.renderer.draw(this.state, this.levelData, this.aimState, this.particles, this.elapsed, this.currentLevelIndex);

      if (this.state === GameState.MENU) {
        this._drawMenuCore(this.elapsed);
      }

      requestAnimationFrame((t) => this._loop(t));
    }

    _drawMenuCore(time) {
      const ctx = this.menuCoreCtx;
      const cx = 80;
      const cy = 80;
      ctx.clearRect(0, 0, 160, 160);

      // Rotating outer rings
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(time * 0.6);
      ctx.strokeStyle = "rgba(34, 211, 238, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, 56, 0, Math.PI * 2);
      ctx.stroke();

      ctx.rotate(-time * 1.1);
      ctx.strokeStyle = "rgba(168, 85, 247, 0.45)";
      ctx.setLineDash([6, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, 42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Floating metallic particles
      for (const p of this.menuParticles) {
        const a = p.angle + time * p.speed;
        const px = cx + Math.cos(a) * p.dist;
        const py = cy + Math.sin(a) * p.dist;
        ctx.fillStyle = "#cbd5e1";
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }

      // Central dipole core
      const pulse = 1 + Math.sin(time * 3) * 0.08;
      const grad = ctx.createLinearGradient(cx - 22, cy - 22, cx + 22, cy + 22);
      grad.addColorStop(0, COLORS.north);
      grad.addColorStop(0.5, COLORS.violet);
      grad.addColorStop(1, COLORS.south);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 22 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    new Game();
  });
})();
