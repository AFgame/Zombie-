// Phaser загружается отдельным скриптом с CDN (см. index.html),
// а здесь мы просто отдаём глобальный объект под привычным импортом.
const PhaserGlobal = (window as unknown as { Phaser: typeof import('phaser') }).Phaser;
export default PhaserGlobal;
