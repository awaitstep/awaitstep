/**
 * The point `t` of the way (0 to 1) along the path `getBezierPath` returns:
 * `Msx,sy Cx1,y1 x2,y2 tx,ty`. Null for a path of another shape.
 */
export function pointOnBezier(path: string, t: number): { x: number; y: number } | null {
  const n = path.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)?.map(Number)
  if (!n || n.length !== 8) return null
  const u = 1 - t
  const at = (a: number, b: number, c: number, d: number) =>
    u ** 3 * a + 3 * u ** 2 * t * b + 3 * u * t ** 2 * c + t ** 3 * d
  return { x: at(n[0]!, n[2]!, n[4]!, n[6]!), y: at(n[1]!, n[3]!, n[5]!, n[7]!) }
}
