/** 窗口很小时平分，否则两侧各保留至少 120 像素。 */
export function splitRatio(top: number, height: number) {
  if (height <= 240) return 0.5;
  return Math.max(120, Math.min(height - 120, top)) / height;
}
