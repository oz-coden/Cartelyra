import type { Point2 } from "../types/campus";
import { bounds, pointInPolygon } from "../data/geometry.js";

export type ViewBox = [number, number, number, number];
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));

/** A viewBox remains inside the padded extent of the current drawing, even with SVG letterboxing. */
export class MapViewport {
  readonly fit: ViewBox;
  readonly minWidth: number;

  constructor(private outlines: Point2[][] = [], extra: Point2[] = [], padding = 8) {
    const points = [...outlines.flat(), ...extra];
    const b = points.length ? bounds(points) : null;
    this.fit = b ? [b.x - b.w / 2 - padding, b.z - b.d / 2 - padding, b.w + 2 * padding, b.d + 2 * padding] : [0, 0, 100, 80];
    this.minWidth = b ? 8 : this.fit[2];
  }

  width(value: number) { return clamp(value, this.minWidth, this.fit[2]); }

  constrain([x, y, w, h]: ViewBox): ViewBox {
    const [left, top, width, height] = this.fit;
    if (w >= width || ![x, y, w, h].every(Number.isFinite)) return this.fit;
    const cx = clamp(x + w / 2, left + w / 2, left + width - w / 2);
    const cy = clamp(y + h / 2, top + h / 2, top + height - h / 2);
    const box: ViewBox = [cx - w / 2, cy - h / 2, w, h];
    // The corners of the bounding rectangle may be empty, especially in a group of wings.
    // Keep a visible part of at least one footprint when dragging into such a corner.
    if (!this.outlines.length || this.outlines.some(poly => pointInPolygon([cx, cy], poly))) return box;
    let nearest = Infinity, dx = 0, dy = 0;
    for (const poly of this.outlines) for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ax = (a[0] - cx) / w, ay = (a[1] - cy) / h;
      const vx = (b[0] - a[0]) / w, vy = (b[1] - a[1]) / h;
      const t = clamp(-(ax * vx + ay * vy) / (vx * vx + vy * vy || 1), 0, 1);
      const px = ax + t * vx, py = ay + t * vy, d = Math.hypot(px, py);
      if (d <= 0.4) return box;
      if (d < nearest) { nearest = d; dx = px; dy = py; }
    }
    const shift = 1 - 0.4 / nearest;
    return [clamp(box[0] + dx * w * shift, left, left + width - w),
      clamp(box[1] + dy * h * shift, top, top + height - h), w, h];
  }
}
