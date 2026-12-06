import Phaser from 'phaser';
import {
  BARRICADE_COST,
  BUILD_TIME,
  BuildKind,
  Cell,
  COLS,
  GAME_W,
  HUD_H,
  MAP_H,
  ROWS,
  SELL_REFUND,
  START_MONEY,
  START_SURVIVORS,
  TILE,
  TOTAL_WAVES,
  TOWERS,
  TowerSpec,
  ZOMBIES,
  ZombieSpec,
  buildMap,
  wavePlan,
} from './config';
import { Point, computeDistances, nextStep } from './pathfinding';
import { LIFT, RUNNER_LOOKS, WALKER_LOOKS, makeBuildingRows, makeGround, makeProps, makeZombies } from './art';

type Tool = BuildKind | 'sell';

interface Zombie {
  spec: ZombieSpec;
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  tile: Point;
  target: Point;
  body: Phaser.GameObjects.Image;
  texBase: string;
  anim: number;
  frame: number;
}

interface Tower {
  kind: 'shooter' | 'mg';
  spec: TowerSpec;
  tile: Point;
  cooldown: number;
  base: Phaser.GameObjects.Image;
  gun: Phaser.GameObjects.Image;
  flash: Phaser.GameObjects.Image;
  flashT: number;
  cost: number;
}

interface Button {
  bg: Phaser.GameObjects.Rectangle;
  label: Phaser.GameObjects.Text;
  tool?: Tool;
}

const center = (t: Point) => ({ x: t.x * TILE + TILE / 2, y: t.y * TILE + TILE / 2 });
/** Центр крыши: из-за наклона камеры крыша нарисована выше своей клетки. */
const roofCenter = (t: Point) => ({ x: t.x * TILE + TILE / 2, y: t.y * TILE + TILE / 2 - LIFT });
/** Порядок отрисовки: чем ниже на экране, тем ближе к камере. */
const DEPTH_ROW = (rowBottom: number) => rowBottom;

export class GameScene extends Phaser.Scene {
  private map!: Cell[][];
  private spawns: Point[] = [];
  private shelter!: Point;
  private barricades = new Map<string, Phaser.GameObjects.Image>();
  private towers: Tower[] = [];
  private zombies: Zombie[] = [];
  private decals: Phaser.GameObjects.Image[] = [];
  private dist!: number[][];

  private money = START_MONEY;
  private survivors = START_SURVIVORS;
  private wave = 0;
  private waveActive = false;
  private spawnQueue: ZombieSpec[] = [];
  private spawnTimer = 0;
  private spawnInterval = 1;
  private hpScale = 1;
  private buildTimer = BUILD_TIME;
  private speed = 1;
  private gameOver = false;

  private tool: Tool = 'barricade';
  private hover: Point | null = null;

  private pathGfx!: Phaser.GameObjects.Graphics;
  private hoverGfx!: Phaser.GameObjects.Graphics;
  private fxGfx!: Phaser.GameObjects.Graphics;
  private hpGfx!: Phaser.GameObjects.Graphics;
  private tracers: { x1: number; y1: number; x2: number; y2: number; t: number; color: number }[] = [];

  private statusText!: Phaser.GameObjects.Text;
  private hintText!: Phaser.GameObjects.Text;
  private buttons: Button[] = [];
  private waveButton!: Button;
  private speedButton!: Button;

  constructor() {
    super('game');
  }

  create() {
    this.resetState();
    this.map = buildMap();
    this.drawMap();
    this.pathGfx = this.add.graphics();
    this.hoverGfx = this.add.graphics();
    this.pathGfx.setDepth(0.2);
    this.hoverGfx.setDepth(50);
    this.hpGfx = this.add.graphics().setDepth(51);
    this.fxGfx = this.add.graphics().setDepth(52);
    this.recomputePaths();
    this.createHud();

    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.onPointerMove(p));
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onPointerDown(p));
    this.input.mouse?.disableContextMenu();
  }

  private resetState() {
    this.spawns = [];
    this.barricades = new Map();
    this.towers = [];
    this.zombies = [];
    this.decals = [];
    this.money = START_MONEY;
    this.survivors = START_SURVIVORS;
    this.wave = 0;
    this.waveActive = false;
    this.spawnQueue = [];
    this.buildTimer = BUILD_TIME;
    this.speed = 1;
    this.gameOver = false;
    this.tool = 'barricade';
    this.hover = null;
    this.tracers = [];
    this.buttons = [];
  }

  // ---------- Карта ----------

  private drawMap() {
    if (!this.textures.exists('ground')) {
      makeGround(this, this.map);
      makeBuildingRows(this, this.map);
      makeZombies(this);
      makeProps(this);
    }
    this.add.image(0, 0, 'ground').setOrigin(0).setDepth(0);
    for (let row = 0; row < ROWS; row++) {
      const key = `brow${row}`;
      if (this.textures.exists(key)) this.add.image(0, row * TILE - LIFT, key).setOrigin(0).setDepth(DEPTH_ROW(row + 1));
    }
    this.add.image(0, 0, 'vignette').setOrigin(0).setDepth(45);
    for (let y = 0; y < ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        const c = this.map[y][x];
        if (c === 'S') this.spawns.push({ x, y });
        if (c === 'H') this.shelter = { x, y };
      }
    const h = center(this.shelter);
    this.add.image(h.x, h.y, 'shelter').setDepth(h.y / TILE);
  }

  private key(p: Point) {
    return `${p.x},${p.y}`;
  }

  private isRoad(p: Point) {
    return this.map[p.y][p.x] !== '#';
  }

  private walkableWith(extraBlock?: Point) {
    return (x: number, y: number) => {
      if (this.map[y][x] === '#') return false;
      if (this.barricades.has(`${x},${y}`)) return false;
      if (extraBlock && extraBlock.x === x && extraBlock.y === y) return false;
      return true;
    };
  }

  private recomputePaths() {
    this.dist = computeDistances(this.walkableWith(), this.shelter);
    this.drawPaths();
  }

  /** Точки маршрута от каждого входа до убежища: игрок видит, куда пойдут зомби. */
  private drawPaths() {
    this.pathGfx.clear();
    this.pathGfx.fillStyle(0xff6b6b, 0.55);
    for (const s of this.spawns) {
      let p: Point | null = s;
      let guard = 0;
      while (p && guard++ < 500) {
        const c = center(p);
        this.pathGfx.fillCircle(c.x, c.y, 3);
        if (p.x === this.shelter.x && p.y === this.shelter.y) break;
        p = nextStep(this.dist, p);
      }
    }
  }

  // ---------- Интерфейс ----------

  private createHud() {
    const top = MAP_H;
    this.add.rectangle(GAME_W / 2, top + HUD_H / 2, GAME_W, HUD_H, 0x22252b);

    const defs: { label: string; tool?: Tool; action?: () => void; w: number }[] = [
      { label: `Баррикада\n${BARRICADE_COST}$`, tool: 'barricade', w: 120 },
      { label: `${TOWERS.shooter.name}\n${TOWERS.shooter.cost}$`, tool: 'shooter', w: 120 },
      { label: `${TOWERS.mg.name}\n${TOWERS.mg.cost}$`, tool: 'mg', w: 120 },
      { label: 'Снести\n+50%', tool: 'sell', w: 100 },
    ];
    let x = 10;
    for (const d of defs) {
      this.buttons.push(this.makeButton(x, top + 10, d.w, 46, d.label, () => this.selectTool(d.tool!), d.tool));
      x += d.w + 8;
    }
    this.waveButton = this.makeButton(GAME_W - 220, top + 10, 140, 46, 'Начать волну', () => this.startWave());
    this.speedButton = this.makeButton(GAME_W - 72, top + 10, 62, 46, 'x1', () => this.toggleSpeed());

    this.statusText = this.add.text(10, top + 64, '', { fontSize: '16px', color: '#e8e8e8' });
    this.hintText = this.add.text(GAME_W - 10, top + 64, '', { fontSize: '14px', color: '#9aa0a6' }).setOrigin(1, 0);
    this.refreshHud();
  }

  private makeButton(x: number, y: number, w: number, h: number, label: string, onClick: () => void, tool?: Tool): Button {
    const bg = this.add.rectangle(x + w / 2, y + h / 2, w, h, 0x3a3f48).setStrokeStyle(2, 0x555b66);
    bg.setInteractive({ useHandCursor: true });
    bg.on('pointerdown', (_p: Phaser.Input.Pointer, _x: number, _y: number, e: Phaser.Types.Input.EventData) => {
      e.stopPropagation();
      onClick();
    });
    const text = this.add
      .text(x + w / 2, y + h / 2, label, { fontSize: '15px', color: '#ffffff', align: 'center' })
      .setOrigin(0.5);
    return { bg, label: text, tool };
  }

  private selectTool(t: Tool) {
    this.tool = t;
    this.refreshHud();
    this.drawHover();
  }

  private toggleSpeed() {
    this.speed = this.speed === 1 ? 2 : 1;
    this.speedButton.label.setText(`x${this.speed}`);
  }

  private refreshHud() {
    for (const b of this.buttons) {
      const active = b.tool === this.tool;
      b.bg.setFillStyle(active ? 0x5a7d9a : 0x3a3f48);
    }
    const waveInfo = this.waveActive
      ? `Волна ${this.wave}/${TOTAL_WAVES}`
      : `Волна ${this.wave + 1}/${TOTAL_WAVES} через ${Math.ceil(this.buildTimer)} c`;
    this.statusText.setText(`Деньги: ${this.money}$    Выжившие: ${this.survivors}    ${waveInfo}`);
    this.waveButton.bg.setAlpha(this.waveActive ? 0.4 : 1);
    this.waveButton.label.setAlpha(this.waveActive ? 0.4 : 1);
    const hints: Record<Tool, string> = {
      barricade: 'Баррикада ставится на улицу и меняет путь зомби',
      shooter: 'Стрелок ставится на крышу здания',
      mg: 'Пулемёт ставится на крышу, бьёт близко и часто',
      sell: 'Нажмите на постройку, чтобы снести её',
    };
    this.hintText.setText(hints[this.tool]);
  }

  // ---------- Ввод и строительство ----------

  private tileAt(p: Phaser.Input.Pointer): Point | null {
    if (p.worldY >= MAP_H) return null;
    const x = Math.floor(p.worldX / TILE);
    const y = Math.floor(p.worldY / TILE);
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return null;
    return { x, y };
  }

  private onPointerMove(p: Phaser.Input.Pointer) {
    this.hover = this.tileAt(p);
    this.drawHover();
  }

  private onPointerDown(p: Phaser.Input.Pointer) {
    if (this.gameOver) return;
    const t = this.tileAt(p);
    if (!t) return;
    this.hover = t;
    if (p.rightButtonDown()) {
      this.sellAt(t);
    } else if (this.tool === 'sell') {
      this.sellAt(t);
    } else {
      this.buildAt(t);
    }
    this.drawHover();
  }

  private towerAt(t: Point) {
    return this.towers.find((tw) => tw.tile.x === t.x && tw.tile.y === t.y);
  }

  /** Почему здесь нельзя строить (или null, если можно). */
  private buildError(t: Point, kind: BuildKind): string | null {
    const cost = kind === 'barricade' ? BARRICADE_COST : TOWERS[kind].cost;
    if (this.money < cost) return 'Не хватает денег';
    if (kind === 'barricade') {
      const c = this.map[t.y][t.x];
      if (c !== '.') return 'Баррикаду можно ставить только на улицу';
      if (this.barricades.has(this.key(t))) return 'Здесь уже баррикада';
      const busy = this.zombies.some(
        (z) => (z.tile.x === t.x && z.tile.y === t.y) || (z.target.x === t.x && z.target.y === t.y),
      );
      if (busy) return 'Здесь зомби';
      const dist = computeDistances(this.walkableWith(t), this.shelter);
      if (this.spawns.some((s) => dist[s.y][s.x] === Infinity)) return 'Нельзя полностью перекрыть путь';
      if (this.zombies.some((z) => dist[z.target.y][z.target.x] === Infinity)) return 'Нельзя запереть зомби';
      return null;
    }
    if (this.isRoad(t)) return 'Башни ставятся на крыши зданий';
    if (this.towerAt(t)) return 'Здесь уже башня';
    return null;
  }

  private buildAt(t: Point) {
    const kind = this.tool as BuildKind;
    const err = this.buildError(t, kind);
    if (err) {
      this.flash(t, err);
      return;
    }
    const c = center(t);
    if (kind === 'barricade') {
      const body = this.add.image(c.x, c.y, 'barricade').setDepth(c.y / TILE).setAngle(Phaser.Math.Between(0, 3) * 90);
      this.barricades.set(this.key(t), body);
      this.money -= BARRICADE_COST;
      this.recomputePaths();
    } else {
      const spec = TOWERS[kind];
      const rc = roofCenter(t);
      const d = DEPTH_ROW(t.y + 1) + 0.1;
      const base = this.add.image(rc.x, rc.y, `base_${kind}`).setDepth(d);
      const gun = this.add.image(rc.x, rc.y, `gun_${kind}`).setDepth(d + 0.01).setRotation(Math.PI / 2);
      const flash = this.add.image(rc.x, rc.y, 'flash').setDepth(d + 0.02).setVisible(false).setBlendMode(Phaser.BlendModes.ADD);
      this.towers.push({ kind, spec, tile: t, cooldown: 0, base, gun, flash, flashT: 0, cost: spec.cost });
      this.money -= spec.cost;
    }
    this.refreshHud();
  }

  private sellAt(t: Point) {
    const k = this.key(t);
    const b = this.barricades.get(k);
    if (b) {
      b.destroy();
      this.barricades.delete(k);
      this.money += Math.floor(BARRICADE_COST * SELL_REFUND);
      this.recomputePaths();
      this.refreshHud();
      return;
    }
    const tw = this.towerAt(t);
    if (tw) {
      tw.base.destroy();
      tw.gun.destroy();
      tw.flash.destroy();
      this.towers = this.towers.filter((x) => x !== tw);
      this.money += Math.floor(tw.cost * SELL_REFUND);
      this.refreshHud();
    }
  }

  private flash(t: Point, msg: string) {
    const c = center(t);
    const txt = this.add
      .text(c.x, c.y - 20, msg, { fontSize: '14px', color: '#ffdddd', backgroundColor: '#000000aa', padding: { x: 4, y: 2 } })
      .setOrigin(0.5)
      .setDepth(55);
    this.tweens.add({ targets: txt, y: c.y - 44, alpha: 0, duration: 1200, onComplete: () => txt.destroy() });
  }

  private drawHover() {
    const g = this.hoverGfx;
    g.clear();
    if (!this.hover || this.gameOver) return;
    const t = this.hover;
    const px = t.x * TILE;
    const py = t.y * TILE - (this.isRoad(t) ? 0 : LIFT);
    if (this.tool === 'sell') {
      g.lineStyle(3, 0xffaa44).strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
      return;
    }
    const ok = this.buildError(t, this.tool) === null;
    g.fillStyle(ok ? 0x44ff88 : 0xff4444, 0.25).fillRect(px, py, TILE, TILE);
    g.lineStyle(2, ok ? 0x44ff88 : 0xff4444).strokeRect(px + 1, py + 1, TILE - 2, TILE - 2);
    if (this.tool !== 'barricade') {
      const c = center(t);
      g.fillStyle(0xffffff, 0.06).fillCircle(c.x, c.y, TOWERS[this.tool].range * TILE);
      g.lineStyle(1, 0xffffff, 0.5).strokeCircle(c.x, c.y, TOWERS[this.tool].range * TILE);
    }
    const tw = this.towerAt(t);
    if (tw) {
      const c = center(t);
      g.lineStyle(1, 0xffffff, 0.5).strokeCircle(c.x, c.y, tw.spec.range * TILE);
    }
  }

  // ---------- Волны ----------

  private startWave() {
    if (this.waveActive || this.gameOver) return;
    this.wave++;
    const plan = wavePlan(this.wave);
    const queue: ZombieSpec[] = [];
    for (let i = 0; i < plan.walkers; i++) queue.push(ZOMBIES.walker);
    for (let i = 0; i < plan.runners; i++) queue.splice(Math.floor(Math.random() * (queue.length + 1)), 0, ZOMBIES.runner);
    this.spawnQueue = queue;
    this.spawnInterval = plan.interval;
    this.hpScale = plan.hpScale;
    this.spawnTimer = 0;
    this.waveActive = true;
    this.refreshHud();
  }

  private spawnZombie(spec: ZombieSpec) {
    const s = this.spawns[Math.floor(Math.random() * this.spawns.length)];
    const c = center(s);
    const isRunner = spec === ZOMBIES.runner;
    const looks = isRunner ? RUNNER_LOOKS : WALKER_LOOKS;
    const texBase = `z_${isRunner ? 'runner' : 'walker'}_${Phaser.Math.Between(0, looks.length - 1)}_`;
    const body = this.add.image(c.x, c.y, texBase + '0').setScale(spec.radius / (isRunner ? 9 : 11));
    const hp = Math.round(spec.hp * this.hpScale);
    const target = nextStep(this.dist, s) ?? s;
    this.zombies.push({ spec, hp, maxHp: hp, x: c.x, y: c.y, tile: { ...s }, target, body, texBase, anim: Math.random(), frame: 0 });
  }

  // ---------- Игровой цикл ----------

  update(_time: number, deltaMs: number) {
    if (this.gameOver) return;
    const dt = Math.min(deltaMs / 1000, 0.05) * this.speed;

    if (!this.waveActive) {
      this.buildTimer -= dt;
      if (this.buildTimer <= 0) this.startWave();
    } else {
      this.spawnTimer -= dt;
      if (this.spawnQueue.length && this.spawnTimer <= 0) {
        this.spawnZombie(this.spawnQueue.shift()!);
        this.spawnTimer = this.spawnInterval;
      }
    }

    this.moveZombies(dt);
    this.fireTowers(dt);
    this.drawEffects(dt);

    if (this.waveActive && this.spawnQueue.length === 0 && this.zombies.length === 0) {
      this.waveActive = false;
      this.buildTimer = BUILD_TIME;
      this.money += 20 + this.wave * 5; // бонус за пережитую волну
      if (this.wave >= TOTAL_WAVES) this.endGame(true);
    }
    this.refreshHud();
  }

  private moveZombies(dt: number) {
    for (const z of [...this.zombies]) {
      let step = z.spec.speed * dt;
      while (step > 0) {
        const c = center(z.target);
        const dx = c.x - z.x;
        const dy = c.y - z.y;
        const d = Math.hypot(dx, dy);
        if (d <= step) {
          z.x = c.x;
          z.y = c.y;
          step -= d;
          z.tile = { ...z.target };
          if (z.tile.x === this.shelter.x && z.tile.y === this.shelter.y) {
            this.reachShelter(z);
            break;
          }
          const n = nextStep(this.dist, z.tile);
          if (!n) break;
          z.target = n;
        } else {
          z.x += (dx / d) * step;
          z.y += (dy / d) * step;
          step = 0;
        }
      }
      // поворот по направлению движения и анимация шага
      const tc = center(z.target);
      const want = Math.atan2(tc.y - z.y, tc.x - z.x);
      if (Math.hypot(tc.x - z.x, tc.y - z.y) > 1) {
        z.body.rotation = Phaser.Math.Angle.RotateTo(z.body.rotation, want, 8 * dt);
      }
      z.anim += dt * (z.spec.speed / 40) * 2.5;
      const f = Math.floor(z.anim) % 2;
      if (f !== z.frame) {
        z.frame = f;
        z.body.setTexture(z.texBase + f);
      }
      z.body.setPosition(z.x, z.y).setDepth(z.y / TILE);
    }
  }

  private reachShelter(z: Zombie) {
    this.removeZombie(z);
    this.survivors -= 1;
    this.cameras.main.shake(120, 0.004);
    if (this.survivors <= 0) this.endGame(false);
  }

  private removeZombie(z: Zombie) {
    z.body.destroy();
    this.zombies = this.zombies.filter((x) => x !== z);
  }

  private bloodAt(x: number, y: number) {
    const b = this.add
      .image(x, y, `blood${Phaser.Math.Between(0, 2)}`)
      .setDepth(0.1)
      .setRotation(Math.random() * Math.PI * 2)
      .setScale(0.8 + Math.random() * 0.5);
    this.decals.push(b);
    if (this.decals.length > 80) this.decals.shift()!.destroy();
  }

  private fireTowers(dt: number) {
    for (const tw of this.towers) {
      if (tw.flashT > 0 && (tw.flashT -= dt) <= 0) tw.flash.setVisible(false);
      tw.cooldown -= dt;
      if (tw.cooldown > 0) continue;
      const c = center(tw.tile);
      const range = tw.spec.range * TILE;
      // Цель: зомби в радиусе, ближе всех к убежищу
      let best: Zombie | null = null;
      let bestD = Infinity;
      for (const z of this.zombies) {
        if (Math.hypot(z.x - c.x, z.y - c.y) > range) continue;
        const d = this.dist[z.target.y][z.target.x];
        if (d < bestD) {
          bestD = d;
          best = z;
        }
      }
      if (!best) continue;
      tw.cooldown = tw.spec.cooldown;
      best.hp -= tw.spec.damage;
      const rc = roofCenter(tw.tile);
      const ang = Math.atan2(best.y - rc.y, best.x - rc.x);
      tw.gun.setRotation(ang);
      const mx = rc.x + Math.cos(ang) * 22, my = rc.y + Math.sin(ang) * 22;
      tw.flash.setPosition(mx, my).setVisible(true).setScale(tw.kind === 'mg' ? 0.8 : 1.1);
      tw.flashT = 0.05;
      this.tracers.push({ x1: mx, y1: my, x2: best.x, y2: best.y, t: 0.06, color: tw.kind === 'mg' ? 0xffe08a : 0xfff2c0 });
      if (best.hp <= 0) {
        this.money += best.spec.reward;
        this.bloodAt(best.x, best.y);
        this.removeZombie(best);
      }
    }
  }

  private drawEffects(dt: number) {
    this.fxGfx.clear();
    this.tracers = this.tracers.filter((tr) => (tr.t -= dt) > 0);
    for (const tr of this.tracers) {
      this.fxGfx.lineStyle(1.5, tr.color, 0.8).lineBetween(tr.x1, tr.y1, tr.x2, tr.y2);
    }
    this.hpGfx.clear();
    for (const z of this.zombies) {
      if (z.hp >= z.maxHp) continue;
      const w = 24;
      this.hpGfx.fillStyle(0x000000, 0.6).fillRect(z.x - w / 2, z.y - z.spec.radius - 8, w, 4);
      this.hpGfx.fillStyle(0xe04848).fillRect(z.x - w / 2, z.y - z.spec.radius - 8, (w * z.hp) / z.maxHp, 4);
    }
  }

  private endGame(win: boolean) {
    this.gameOver = true;
    this.hoverGfx.clear();
    const stars = this.survivors >= START_SURVIVORS ? 3 : this.survivors >= 12 ? 2 : 1;
    const title = win ? `Квартал удержан!  ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}` : 'Убежище пало';
    const sub = win ? `Спасено выживших: ${this.survivors} из ${START_SURVIVORS}` : `Продержались до волны ${this.wave}`;
    this.add.rectangle(GAME_W / 2, MAP_H / 2, GAME_W, MAP_H, 0x000000, 0.65).setDepth(60);
    this.add.text(GAME_W / 2, MAP_H / 2 - 50, title, { fontSize: '36px', color: '#ffffff' }).setOrigin(0.5).setDepth(61);
    this.add.text(GAME_W / 2, MAP_H / 2, sub, { fontSize: '20px', color: '#cccccc' }).setOrigin(0.5).setDepth(61);
    const btn = this.add
      .text(GAME_W / 2, MAP_H / 2 + 60, '  Заново  ', { fontSize: '24px', color: '#ffffff', backgroundColor: '#3a6f4a', padding: { x: 10, y: 6 } })
      .setOrigin(0.5)
      .setDepth(61)
      .setInteractive({ useHandCursor: true });
    btn.on('pointerdown', () => this.scene.restart());
  }
}
