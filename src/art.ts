// Вся графика рисуется кодом (Canvas 2D), без сторонних картинок.
// Плюс: никаких лицензий на ассеты, всё принадлежит проекту.

import Phaser from 'phaser';
import { COLS, Cell, MAP_H, MAP_W, ROWS, TILE } from './config';

/** Высота «стены» дома: насколько крыша приподнята над землёй (эффект наклона камеры). */
export const LIFT = 16;

type Ctx = CanvasRenderingContext2D;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

const isB = (m: Cell[][], x: number, y: number) => x >= 0 && y >= 0 && x < COLS && y < ROWS && m[y][x] === '#';

// ---------- Кварталы: группы соседних клеток-зданий ----------

interface BlockStyle {
  roof: string;
  wall: string;
  kind: number;
}

const STYLES: BlockStyle[] = [
  { roof: '#5c5e63', wall: '#b9b3a6', kind: 0 }, // панелька
  { roof: '#6e4f43', wall: '#8e4c37', kind: 1 }, // кирпич
  { roof: '#7f7b72', wall: '#c4a56c', kind: 2 }, // штукатурка
  { roof: '#4d5f52', wall: '#8f9499', kind: 3 }, // серый дом с зелёной кровлей
];

function blocks(m: Cell[][]) {
  const id: number[][] = Array.from({ length: ROWS }, () => new Array(COLS).fill(-1));
  let n = 0;
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      if (!isB(m, x, y) || id[y][x] >= 0) continue;
      const st = [[x, y]];
      id[y][x] = n;
      while (st.length) {
        const [cx, cy] = st.pop()!;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (isB(m, nx, ny) && id[ny][nx] < 0) {
            id[ny][nx] = n;
            st.push([nx, ny]);
          }
        }
      }
      n++;
    }
  return id;
}

// ---------- Земля: асфальт, тротуары, разметка, тени ----------

export function makeGround(scene: Phaser.Scene, m: Cell[][]) {
  const [c, g] = canvas(MAP_W, MAP_H);
  const r = rng(7);
  g.fillStyle = '#3f4043';
  g.fillRect(0, 0, MAP_W, MAP_H);
  // зернистость асфальта
  for (let i = 0; i < 9000; i++) {
    const v = 50 + Math.floor(r() * 40);
    g.fillStyle = `rgba(${v},${v},${v + 3},${0.25 + r() * 0.3})`;
    g.fillRect(r() * MAP_W, r() * MAP_H, 1 + r() * 2, 1 + r() * 2);
  }
  // пятна и трещины
  for (let i = 0; i < 40; i++) {
    const x = r() * MAP_W, y = r() * MAP_H, rad = 10 + r() * 30;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(20,20,22,0.35)');
    gr.addColorStop(1, 'rgba(20,20,22,0)');
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  g.strokeStyle = 'rgba(25,25,27,0.7)';
  g.lineWidth = 1;
  for (let i = 0; i < 30; i++) {
    let x = r() * MAP_W, y = r() * MAP_H;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 5; k++) {
      x += (r() - 0.5) * 22;
      y += (r() - 0.5) * 22;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // разметка по центру улиц
  g.strokeStyle = 'rgba(210,200,150,0.45)';
  g.lineWidth = 2;
  g.setLineDash([10, 10]);
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      if (isB(m, x, y)) continue;
      const cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2;
      const h = !isB(m, x - 1, y) && !isB(m, x + 1, y) && isB(m, x, y - 1) && isB(m, x, y + 1);
      const v = !isB(m, x, y - 1) && !isB(m, x, y + 1) && isB(m, x - 1, y) && isB(m, x + 1, y);
      g.beginPath();
      if (h) {
        g.moveTo(x * TILE, cy);
        g.lineTo(x * TILE + TILE, cy);
      } else if (v) {
        g.moveTo(cx, y * TILE);
        g.lineTo(cx, y * TILE + TILE);
      }
      g.stroke();
    }
  g.setLineDash([]);
  // тротуары вокруг кварталов
  const SW = 7;
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      if (!isB(m, x, y)) continue;
      const px = x * TILE, py = y * TILE;
      g.fillStyle = '#77756f';
      if (!isB(m, x, y - 1)) g.fillRect(px - 1, py - SW, TILE + 2, SW);
      if (!isB(m, x, y + 1)) g.fillRect(px - 1, py + TILE, TILE + 2, SW);
      if (!isB(m, x - 1, y)) g.fillRect(px - SW, py - 1, SW, TILE + 2);
      if (!isB(m, x + 1, y)) g.fillRect(px + TILE, py - 1, SW, TILE + 2);
    }
  g.strokeStyle = 'rgba(40,40,40,0.5)';
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      if (!isB(m, x, y)) continue;
      const px = x * TILE, py = y * TILE;
      if (!isB(m, x, y + 1)) g.strokeRect(px - 1, py + TILE + SW, TILE + 2, 0.5);
      if (!isB(m, x + 1, y)) g.strokeRect(px + TILE + SW, py - 1, 0.5, TILE + 2);
    }
  // тени от домов: свет сверху-слева, тень вправо-вниз
  const [sc, sg] = canvas(MAP_W, MAP_H);
  sg.fillStyle = '#000';
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      if (!isB(m, x, y)) continue;
      const px = x * TILE, py = y * TILE;
      sg.beginPath();
      sg.moveTo(px, py);
      sg.lineTo(px + TILE, py);
      sg.lineTo(px + TILE + 18, py + 12);
      sg.lineTo(px + TILE + 18, py + TILE + 12);
      sg.lineTo(px + 18, py + TILE + 12);
      sg.lineTo(px, py + TILE);
      sg.closePath();
      sg.fill();
    }
  g.globalAlpha = 0.42;
  g.drawImage(sc, 0, 0);
  g.globalAlpha = 1;
  // точки появления зомби: красноватое свечение
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      if (m[y][x] !== 'S') continue;
      const cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2;
      const gr = g.createRadialGradient(cx, cy, 2, cx, cy, TILE);
      gr.addColorStop(0, 'rgba(170,30,30,0.6)');
      gr.addColorStop(1, 'rgba(170,30,30,0)');
      g.fillStyle = gr;
      g.fillRect(cx - TILE, cy - TILE, TILE * 2, TILE * 2);
    }
  scene.textures.addCanvas('ground', c);
}

// ---------- Дома: по одному слою на ряд, чтобы зомби правильно «заходили» за здания ----------

export function makeBuildingRows(scene: Phaser.Scene, m: Cell[][]): string[] {
  const ids = blocks(m);
  const keys: string[] = [];
  for (let row = 0; row < ROWS; row++) {
    const [c, g] = canvas(MAP_W, TILE + LIFT);
    let any = false;
    for (let x = 0; x < COLS; x++) {
      if (!isB(m, x, row)) continue;
      any = true;
      const st = STYLES[ids[row][x] % STYLES.length];
      const r = rng(row * 131 + x * 17 + 3);
      const px = x * TILE;
      // фасад (южная стена) с окнами
      const wg = g.createLinearGradient(0, TILE, 0, TILE + LIFT);
      wg.addColorStop(0, shade(st.wall, 0.95));
      wg.addColorStop(1, shade(st.wall, 0.6));
      g.fillStyle = wg;
      g.fillRect(px, TILE, TILE, LIFT);
      for (let i = 0; i < 3; i++) {
        const wx = px + 5 + i * 15;
        const lit = r() < 0.18;
        g.fillStyle = lit ? '#f2cf78' : r() < 0.3 ? '#1c1e22' : '#3a4048';
        g.fillRect(wx, TILE + 4, 9, 8);
        if (st.kind === 0) {
          g.fillStyle = 'rgba(0,0,0,0.25)';
          g.fillRect(px + i * 16, TILE + 1, 1, LIFT - 2); // швы панелей
        }
      }
      // крыша
      g.fillStyle = shade(st.roof, 1.05);
      g.fillRect(px, 0, TILE, TILE);
      for (let i = 0; i < 60; i++) {
        g.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${0.05 + r() * 0.07})`;
        g.fillRect(px + r() * TILE, r() * TILE, 2, 2);
      }
      if (st.kind === 1) {
        g.strokeStyle = 'rgba(0,0,0,0.18)';
        for (let k = 6; k < TILE; k += 8) {
          g.beginPath();
          g.moveTo(px, k);
          g.lineTo(px + TILE, k);
          g.stroke();
        }
      }
      // парапет по краю квартала
      const edge = 4;
      g.fillStyle = shade(st.roof, 1.45);
      if (!isB(m, x, row - 1)) g.fillRect(px, 0, TILE, edge);
      if (!isB(m, x - 1, row)) g.fillRect(px, 0, edge, TILE);
      g.fillStyle = shade(st.roof, 0.7);
      if (!isB(m, x, row + 1)) g.fillRect(px, TILE - edge, TILE, edge);
      if (!isB(m, x + 1, row)) g.fillRect(px + TILE - edge, 0, edge, TILE);
      // детали на крыше
      const d = r();
      if (d < 0.3) {
        // кондиционер / вентиляция
        const ax = px + 8 + r() * 20, ay = 8 + r() * 20;
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(ax + 3, ay + 3, 14, 10);
        g.fillStyle = '#a9adb1';
        g.fillRect(ax, ay, 14, 10);
        g.strokeStyle = '#6d7175';
        for (let k = 2; k < 14; k += 3) {
          g.beginPath();
          g.moveTo(ax + k, ay + 1);
          g.lineTo(ax + k, ay + 9);
          g.stroke();
        }
      } else if (d < 0.5) {
        // люк выхода на крышу
        const ax = px + 12 + r() * 14, ay = 10 + r() * 14;
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(ax + 4, ay + 4, 12, 12);
        g.fillStyle = shade(st.roof, 0.75);
        g.fillRect(ax, ay, 12, 12);
        g.strokeStyle = shade(st.roof, 1.4);
        g.strokeRect(ax + 0.5, ay + 0.5, 11, 11);
      } else if (d < 0.65) {
        // вентиляционная труба
        const ax = px + 10 + r() * 26, ay = 10 + r() * 26;
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.beginPath();
        g.arc(ax + 3, ay + 3, 5, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#8a8d90';
        g.beginPath();
        g.arc(ax, ay, 5, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#2a2c2e';
        g.beginPath();
        g.arc(ax, ay, 2.5, 0, Math.PI * 2);
        g.fill();
      } else if (d < 0.8) {
        // лужа/пятно
        g.fillStyle = 'rgba(30,40,50,0.25)';
        g.beginPath();
        g.ellipse(px + 14 + r() * 20, 14 + r() * 20, 8 + r() * 6, 4 + r() * 4, r() * 3, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (!any) continue;
    const key = `brow${row}`;
    scene.textures.addCanvas(key, c);
    keys[row] = key;
  }
  return keys;
}

// ---------- Зомби ----------

export interface ZombieLook {
  shirt: string;
  skin: string;
  thin: boolean;
}

export const WALKER_LOOKS: ZombieLook[] = [
  { shirt: '#4b5a6e', skin: '#8fa878', thin: false },
  { shirt: '#6e5a45', skin: '#9aae84', thin: false },
  { shirt: '#5c3f4f', skin: '#87a074', thin: false },
];
export const RUNNER_LOOKS: ZombieLook[] = [
  { shirt: '#8a3b32', skin: '#a3b48c', thin: true },
  { shirt: '#c2b8a0', skin: '#98ab82', thin: true },
];

/** Зомби смотрит вправо (+x); в игре поворачиваем по направлению движения. */
function drawZombie(g: Ctx, look: ZombieLook, frame: number, seed: number) {
  const r = rng(seed);
  const cx = 24, cy = 24;
  const sw = look.thin ? 8 : 10; // полуширина плеч (по оси y)
  const sd = look.thin ? 6 : 7; // полутолщина тела (по оси x)
  const swing = frame === 0 ? 3 : -3;
  // тень
  g.fillStyle = 'rgba(0,0,0,0.38)';
  g.beginPath();
  g.ellipse(cx + 4, cy + 4, sd + 3, sw + 2, 0, 0, Math.PI * 2);
  g.fill();
  // руки, вытянутые вперёд (у бегуна согнуты и машут)
  g.lineCap = 'round';
  g.strokeStyle = shade(look.skin, 0.8);
  g.lineWidth = look.thin ? 3.5 : 4.5;
  const armLen = look.thin ? 9 : 14;
  for (const side of [-1, 1]) {
    const sx = cx + 1, sy = cy + side * (sw - 2);
    const a = side * swing;
    g.beginPath();
    g.moveTo(sx, sy);
    g.lineTo(sx + armLen + a, sy + side * (look.thin ? 3 : -1));
    g.stroke();
    g.fillStyle = shade(look.skin, 0.9);
    g.beginPath();
    g.arc(sx + armLen + a, sy + side * (look.thin ? 3 : -1), look.thin ? 2 : 2.6, 0, Math.PI * 2);
    g.fill();
  }
  // туловище (плечи) с объёмом
  const bg = g.createRadialGradient(cx - 2, cy - 3, 1, cx, cy, sw + 2);
  bg.addColorStop(0, shade(look.shirt, 1.35));
  bg.addColorStop(1, shade(look.shirt, 0.7));
  g.fillStyle = bg;
  g.beginPath();
  g.ellipse(cx, cy, sd, sw, 0, 0, Math.PI * 2);
  g.fill();
  // рваная одежда и кровь
  for (let i = 0; i < 4; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(90,10,10,0.75)' : 'rgba(0,0,0,0.25)';
    g.beginPath();
    g.arc(cx - sd + r() * sd * 2, cy - sw + r() * sw * 2, 1 + r() * 2, 0, Math.PI * 2);
    g.fill();
  }
  // голова
  const hx = cx + 3, hy = cy + (frame === 0 ? 0.6 : -0.6);
  const hg = g.createRadialGradient(hx - 2, hy - 2, 0.5, hx, hy, 7);
  hg.addColorStop(0, shade(look.skin, 1.25));
  hg.addColorStop(1, shade(look.skin, 0.65));
  g.fillStyle = hg;
  g.beginPath();
  g.arc(hx, hy, look.thin ? 5.5 : 6.5, 0, Math.PI * 2);
  g.fill();
  // волосы на затылке
  g.fillStyle = 'rgba(35,28,22,0.85)';
  g.beginPath();
  g.arc(hx - 1.5, hy, look.thin ? 4.5 : 5.5, Math.PI * 0.55, Math.PI * 1.45);
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.lineWidth = 1;
  g.beginPath();
  g.ellipse(cx, cy, sd, sw, 0, 0, Math.PI * 2);
  g.stroke();
}

export function makeZombies(scene: Phaser.Scene) {
  const all = [...WALKER_LOOKS.map((l, i) => ['walker', i, l] as const), ...RUNNER_LOOKS.map((l, i) => ['runner', i, l] as const)];
  for (const [kind, i, look] of all)
    for (let f = 0; f < 2; f++) {
      const [c, g] = canvas(48, 48);
      drawZombie(g, look, f, i * 31 + 5);
      scene.textures.addCanvas(`z_${kind}_${i}_${f}`, c);
    }
}

// ---------- Башни, баррикада, убежище, эффекты ----------

function sandbags(g: Ctx, cx: number, cy: number, rad: number, n: number) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.beginPath();
    g.ellipse(x + 2, y + 2, 6, 4, a + Math.PI / 2, 0, Math.PI * 2);
    g.fill();
    const sg = g.createRadialGradient(x - 1, y - 1, 0.5, x, y, 6);
    sg.addColorStop(0, '#d8c79a');
    sg.addColorStop(1, '#8f7f55');
    g.fillStyle = sg;
    g.beginPath();
    g.ellipse(x, y, 6, 4, a + Math.PI / 2, 0, Math.PI * 2);
    g.fill();
  }
}

export function makeProps(scene: Phaser.Scene) {
  // основание башен: мешки с песком на крыше
  {
    const [c, g] = canvas(48, 48);
    sandbags(g, 24, 24, 15, 11);
    scene.textures.addCanvas('base_shooter', c);
  }
  {
    const [c, g] = canvas(48, 48);
    g.fillStyle = 'rgba(40,40,40,0.5)';
    g.fillRect(8, 8, 32, 32);
    sandbags(g, 24, 24, 17, 13);
    scene.textures.addCanvas('base_mg', c);
  }
  // стрелок: солдат сверху с винтовкой, смотрит вправо
  {
    const [c, g] = canvas(48, 48);
    g.strokeStyle = '#2a2a2a';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(24, 27);
    g.lineTo(44, 27);
    g.stroke();
    g.fillStyle = '#4a5a3a';
    g.beginPath();
    g.ellipse(22, 24, 6, 9, 0, 0, Math.PI * 2);
    g.fill();
    const hg = g.createRadialGradient(22, 22, 1, 23, 24, 6);
    hg.addColorStop(0, '#7d8f5e');
    hg.addColorStop(1, '#3d4a2c');
    g.fillStyle = hg;
    g.beginPath();
    g.arc(23, 24, 5.5, 0, Math.PI * 2);
    g.fill();
    scene.textures.addCanvas('gun_shooter', c);
  }
  // пулемёт: длинный ствол и пулемётчик
  {
    const [c, g] = canvas(48, 48);
    g.strokeStyle = '#1e1e1e';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(22, 24);
    g.lineTo(46, 24);
    g.stroke();
    g.fillStyle = '#333';
    g.fillRect(24, 19, 9, 10);
    g.fillStyle = '#3f4d33';
    g.beginPath();
    g.ellipse(16, 24, 6, 9, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#5b6b45';
    g.beginPath();
    g.arc(17, 24, 5, 0, Math.PI * 2);
    g.fill();
    scene.textures.addCanvas('gun_mg', c);
  }
  // баррикада: доски, ящики и покрышка
  {
    const [c, g] = canvas(48, 48);
    g.fillStyle = 'rgba(0,0,0,0.4)';
    g.fillRect(8, 10, 38, 34);
    const crate = (x: number, y: number, s: number) => {
      const cg = g.createLinearGradient(x, y, x + s, y + s);
      cg.addColorStop(0, '#b08a52');
      cg.addColorStop(1, '#6e5230');
      g.fillStyle = cg;
      g.fillRect(x, y, s, s);
      g.strokeStyle = '#4a3720';
      g.lineWidth = 1.5;
      g.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + s, y + s);
      g.stroke();
    };
    crate(5, 6, 18);
    crate(25, 22, 17);
    g.fillStyle = '#1d1d1d';
    g.beginPath();
    g.arc(33, 13, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#3a3a3a';
    g.beginPath();
    g.arc(33, 13, 3.5, 0, Math.PI * 2);
    g.fill();
    g.save();
    g.translate(24, 26);
    g.rotate(-0.45);
    g.fillStyle = '#8c6a3e';
    g.fillRect(-22, -3, 44, 6);
    g.strokeStyle = '#4a3720';
    g.strokeRect(-22, -3, 44, 6);
    g.restore();
    scene.textures.addCanvas('barricade', c);
  }
  // убежище: палатка за мешками
  {
    const [c, g] = canvas(48, 48);
    sandbags(g, 24, 26, 18, 14);
    const tg = g.createLinearGradient(10, 10, 38, 38);
    tg.addColorStop(0, '#6f8a5a');
    tg.addColorStop(1, '#3c4f30');
    g.fillStyle = tg;
    g.fillRect(12, 13, 24, 24);
    g.strokeStyle = '#2c3a24';
    g.beginPath();
    g.moveTo(24, 13);
    g.lineTo(24, 37);
    g.stroke();
    g.fillStyle = '#f3f3f3';
    g.fillRect(19, 22, 10, 4);
    g.fillRect(22, 19, 4, 10);
    g.fillStyle = '#c0392b';
    g.fillRect(20, 23, 8, 2);
    g.fillRect(23, 20, 2, 8);
    scene.textures.addCanvas('shelter', c);
  }
  // вспышка выстрела
  {
    const [c, g] = canvas(24, 24);
    const fg = g.createRadialGradient(12, 12, 0, 12, 12, 11);
    fg.addColorStop(0, 'rgba(255,255,220,1)');
    fg.addColorStop(0.4, 'rgba(255,200,80,0.9)');
    fg.addColorStop(1, 'rgba(255,120,0,0)');
    g.fillStyle = fg;
    g.fillRect(0, 0, 24, 24);
    scene.textures.addCanvas('flash', c);
  }
  // кровь
  for (let v = 0; v < 3; v++) {
    const [c, g] = canvas(40, 40);
    const r = rng(100 + v);
    for (let i = 0; i < 9; i++) {
      g.fillStyle = `rgba(${90 + r() * 40},${8 + r() * 10},${8 + r() * 10},${0.55 + r() * 0.35})`;
      g.beginPath();
      g.arc(20 + (r() - 0.5) * 18, 20 + (r() - 0.5) * 18, 2 + r() * 6, 0, Math.PI * 2);
      g.fill();
    }
    scene.textures.addCanvas(`blood${v}`, c);
  }
  // виньетка: затемнение по краям карты
  {
    const [c, g] = canvas(MAP_W, MAP_H);
    const vg = g.createRadialGradient(MAP_W / 2, MAP_H / 2, MAP_H * 0.45, MAP_W / 2, MAP_H / 2, MAP_W * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(5,8,12,0.55)');
    g.fillStyle = vg;
    g.fillRect(0, 0, MAP_W, MAP_H);
    scene.textures.addCanvas('vignette', c);
  }
}
