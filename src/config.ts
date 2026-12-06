// Все числа баланса собраны здесь, чтобы их было легко подкручивать.

export const TILE = 48;
export const COLS = 20;
export const ROWS = 12;
export const MAP_W = COLS * TILE; // 960
export const MAP_H = ROWS * TILE; // 576
export const HUD_H = 96;
export const GAME_W = MAP_W;
export const GAME_H = MAP_H + HUD_H;

export const START_MONEY = 120;
export const START_SURVIVORS = 20;
export const TOTAL_WAVES = 10;
export const BUILD_TIME = 30; // секунд до автоматического старта волны

export type BuildKind = 'barricade' | 'shooter' | 'mg';

export interface TowerSpec {
  name: string;
  cost: number;
  range: number; // в клетках
  damage: number;
  cooldown: number; // секунды между выстрелами
  color: number;
}

export const TOWERS: Record<'shooter' | 'mg', TowerSpec> = {
  shooter: { name: 'Стрелок', cost: 40, range: 3.2, damage: 12, cooldown: 0.7, color: 0x4fa3e0 },
  mg: { name: 'Пулемёт', cost: 70, range: 2.2, damage: 4, cooldown: 0.12, color: 0xe0a84f },
};

export const BARRICADE_COST = 15;
export const SELL_REFUND = 0.5;

export interface ZombieSpec {
  name: string;
  hp: number;
  speed: number; // пикселей в секунду
  reward: number;
  radius: number;
  color: number;
}

export const ZOMBIES: Record<'walker' | 'runner', ZombieSpec> = {
  walker: { name: 'Обычный', hp: 34, speed: 38, reward: 5, radius: 13, color: 0x6b8f4e },
  runner: { name: 'Бегун', hp: 16, speed: 82, reward: 6, radius: 10, color: 0xb5c24a },
};

export interface WavePlan {
  walkers: number;
  runners: number;
  hpScale: number;
  interval: number;
}

export function wavePlan(n: number): WavePlan {
  const total = 6 + n * 2;
  const runners = Math.floor(total * Math.min(0.5, 0.06 * (n - 1)));
  return {
    walkers: total - runners,
    runners,
    hpScale: 1 + 0.2 * (n - 1),
    interval: Math.max(0.35, 0.85 - n * 0.04),
  };
}

// Карта квартала. # здание, . улица, S точка появления зомби, H убежище.
// Строим сетку улиц программно, затем добавляем переулки.
export type Cell = '#' | '.' | 'S' | 'H';

export function buildMap(): Cell[][] {
  const roadRows = [1, 5, 10];
  const roadCols = [2, 7, 12, 17];
  const grid: Cell[][] = [];
  for (let y = 0; y < ROWS; y++) {
    const row: Cell[] = [];
    for (let x = 0; x < COLS; x++) {
      const isRoad = roadRows.includes(y) || (roadCols.includes(x) && y >= 1 && y <= 10);
      row.push(isRoad ? '.' : '#');
    }
    grid.push(row);
  }
  // Переулки
  for (let y = 1; y <= 5; y++) grid[y][4] = '.';
  for (let y = 5; y <= 10; y++) grid[y][15] = '.';
  for (let x = 7; x <= 12; x++) grid[8][x] = '.';
  for (let x = 12; x <= 17; x++) grid[3][x] = '.';

  // Точки появления на краях и убежище
  grid[1][0] = 'S';
  grid[1][19] = 'S';
  grid[5][0] = 'S';
  grid[5][19] = 'S';
  grid[10][9] = 'H';
  return grid;
}
