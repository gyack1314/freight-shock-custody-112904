/**
 * 区间与线性时基换算。
 * 时间一律为合成毫秒，区间为闭区间 [lo, hi]。
 */

export function interval(lo, hi) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    throw new Error('区间端点须为有限数');
  }
  if (lo > hi) throw new Error(`空区间：[${lo}, ${hi}]`);
  return { lo, hi };
}

/** 两区间间距；相交或相接为 0。 */
export function gapBetween(a, b) {
  return Math.max(0, a.lo - b.hi, b.lo - a.hi);
}

/** 相容判定：间距不超过容差（含边界）。任一区间未知则无法证明相容。 */
export function compatible(a, b, tolerance) {
  if (!a || !b) return false;
  return gapBetween(a, b) <= tolerance;
}

/** 交集；不相交返回 null。 */
export function intersect(a, b) {
  const lo = Math.max(a.lo, b.lo);
  const hi = Math.min(a.hi, b.hi);
  return lo <= hi ? { lo, hi } : null;
}

/** 包络（覆盖两区间的最小区间）。 */
export function hull(a, b) {
  return { lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) };
}

/**
 * 线性时基：某一代（boot）的全部锚点给出 offset = global - local 的相容范围。
 * 每个锚点贡献一段 offset 区间，全部锚点的交集即相容时基；
 * 交集为空说明锚点互相矛盾（冲突，不强行换算）。
 * clockError 为设备自报时钟误差，换算结果再向两侧放宽。
 */
export function offsetBasis(anchors, clockError = 0) {
  if (!anchors.length) return { status: 'no-anchor', per: [] };
  let lo = -Infinity;
  let hi = Infinity;
  const per = [];
  for (const anchor of anchors) {
    const offset = { lo: anchor.global[0] - anchor.local, hi: anchor.global[1] - anchor.local };
    per.push({ aid: anchor.aid, offset });
    lo = Math.max(lo, offset.lo);
    hi = Math.min(hi, offset.hi);
  }
  const basis = per.map(p => p.aid);
  if (lo > hi) return { status: 'conflict', per, basis };
  return {
    status: 'ok',
    offset: { lo: lo - clockError, hi: hi + clockError },
    per,
    basis,
  };
}

/** 设备时刻 → 相容发生区间；时基不可用返回 null。 */
export function toWindow(basis, local) {
  if (basis.status !== 'ok') return null;
  return { lo: basis.offset.lo + local, hi: basis.offset.hi + local };
}
