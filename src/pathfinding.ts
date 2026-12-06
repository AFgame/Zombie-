import { COLS, ROWS } from './config';

export interface Point {
  x: number;
  y: number;
}

const DIRS: Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

/**
 * Поле расстояний до убежища (поиск в ширину).
 * Каждый зомби просто идёт в соседнюю клетку с меньшим расстоянием,
 * поэтому новая баррикада сразу меняет маршрут всех зомби.
 */
export function computeDistances(walkable: (x: number, y: number) => boolean, goal: Point): number[][] {
  const dist: number[][] = Array.from({ length: ROWS }, () => new Array<number>(COLS).fill(Infinity));
  dist[goal.y][goal.x] = 0;
  const queue: Point[] = [goal];
  let head = 0;
  while (head < queue.length) {
    const p = queue[head++];
    for (const d of DIRS) {
      const nx = p.x + d.x;
      const ny = p.y + d.y;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
      if (!walkable(nx, ny) || dist[ny][nx] !== Infinity) continue;
      dist[ny][nx] = dist[p.y][p.x] + 1;
      queue.push({ x: nx, y: ny });
    }
  }
  return dist;
}

export function nextStep(dist: number[][], from: Point): Point | null {
  let best: Point | null = null;
  let bestD = dist[from.y][from.x];
  for (const d of DIRS) {
    const nx = from.x + d.x;
    const ny = from.y + d.y;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
    if (dist[ny][nx] < bestD) {
      bestD = dist[ny][nx];
      best = { x: nx, y: ny };
    }
  }
  return best;
}
