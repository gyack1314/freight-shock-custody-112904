import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compatible, gapBetween, hull, intersect, interval, offsetBasis, toWindow,
} from '../src/timeline.mjs';

test('区间构造拒绝空区间与非有限端点', () => {
  assert.deepEqual(interval(1, 2), { lo: 1, hi: 2 });
  assert.throws(() => interval(3, 2), /空区间/);
  assert.throws(() => interval(NaN, 2), /有限数/);
});

test('间距与相容：相接为 0，容差含边界', () => {
  const a = interval(19, 19);
  const b = interval(20, 20);
  assert.equal(gapBetween(a, b), 1);
  assert.equal(compatible(a, b, 1), true);
  assert.equal(compatible(a, b, 0.5), false);
  assert.equal(compatible(null, b, 1), false, '未知区间无法证明相容');
});

test('交集与包络', () => {
  assert.deepEqual(intersect(interval(19, 21), interval(20, 20)), { lo: 20, hi: 20 });
  assert.equal(intersect(interval(19, 19), interval(20, 20)), null);
  assert.deepEqual(hull(interval(19, 19), interval(20, 20)), { lo: 19, hi: 20 });
});

test('线性时基：各锚点 offset 的交集即相容时基', () => {
  // 对应 journey.json 箱端 boot 2：local 0→[14,16]，local 10→[24,26]
  const basis = offsetBasis([
    { aid: 'K1', local: 0, global: [14, 16] },
    { aid: 'K2', local: 10, global: [24, 26] },
  ]);
  assert.equal(basis.status, 'ok');
  assert.deepEqual(basis.offset, { lo: 14, hi: 16 });
  assert.deepEqual(toWindow(basis, 5), { lo: 19, hi: 21 });
});

test('迟到锚点进一步缩窄时基', () => {
  const basis = offsetBasis([
    { aid: 'K1', local: 0, global: [14, 16] },
    { aid: 'K2', local: 10, global: [24, 26] },
    { aid: 'K3', local: 5, global: [19, 19] },
  ]);
  assert.equal(basis.status, 'ok');
  assert.deepEqual(basis.offset, { lo: 14, hi: 14 });
  assert.deepEqual(toWindow(basis, 5), { lo: 19, hi: 19 });
});

test('锚点互相矛盾时报告冲突，不强行换算', () => {
  const basis = offsetBasis([
    { aid: 'K1', local: 0, global: [14, 16] },
    { aid: 'K2', local: 10, global: [40, 42] },
  ]);
  assert.equal(basis.status, 'conflict');
  assert.equal(toWindow(basis, 5), null);
});

test('无锚点不可换算；自报时钟误差向两侧放宽', () => {
  assert.equal(offsetBasis([]).status, 'no-anchor');
  const basis = offsetBasis([{ aid: 'K1', local: 0, global: [10, 10] }], 2);
  assert.deepEqual(toWindow(basis, 5), { lo: 13, hi: 17 });
});
