// Talking with the hands, for calibration tests: curved and back-and-forth movements.
import type { TraceBuilder } from "./traces.ts";

/**
 * Half an ellipse from the current point to `dx` further, bulging `height` px upwards, one frame per
 * step (at the builder's frame rate). `height = |dx| / 2` is a half circle.
 */
export function arc(b: TraceBuilder, dx: number, height: number, seconds: number, fps = 30): TraceBuilder {
  const n = Math.max(2, Math.round(seconds * fps));
  let x = 0;
  let y = 0;
  for (let i = 1; i <= n; i++) {
    const th = (Math.PI * i) / n;
    const nx = (dx * (1 - Math.cos(th))) / 2;
    const ny = -height * Math.sin(th);
    b.move(nx - x, ny - y, 1 / fps);
    x = nx;
    y = ny;
  }
  return b;
}
