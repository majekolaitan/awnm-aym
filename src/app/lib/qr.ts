import { encode } from 'uqr';

/**
 * Draws a crisp black-on-white QR code with a 4-module quiet zone (Styling Guide §7).
 */
export function drawQrToCanvas(
  canvas: HTMLCanvasElement,
  value: string,
  sizePx = 220,
): void {
  const result = encode(value, { border: 4 });
  const modules = result.size;
  const scale = Math.max(2, Math.floor(sizePx / modules));
  const realSize = modules * scale;

  canvas.width = realSize;
  canvas.height = realSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, realSize, realSize);

  ctx.fillStyle = '#000000';
  for (let y = 0; y < modules; y++) {
    const row = result.data[y];
    if (!row) continue;
    for (let x = 0; x < modules; x++) {
      if (row[x]) {
        ctx.fillRect(x * scale, y * scale, scale, scale);
      }
    }
  }
}

export function getQrMatrix(value: string): { size: number; data: boolean[][] } {
  const result = encode(value, { border: 4 });
  return { size: result.size, data: result.data };
}
