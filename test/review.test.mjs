import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IngestService } from '../src/ingest.mjs';
import { ReviewService, custodyOf } from '../src/review.mjs';

/** 按 journey.json 搭建箱端+车端各一代的接入数据。 */
function journeyLike() {
  const ingest = new IngestService();
  ingest.addShipment('A', { start: 20, end: 21 });
  ingest.addAnchor('A', { dev: 'box', boot: 2, local: 0, global: [14, 16] });
  ingest.addAnchor('A', { dev: 'box', boot: 2, local: 10, global: [24, 26] });
  ingest.addAnchor('A', { dev: 'truck', boot: 4, local: 0, global: [0, 0] });
  ingest.addAnchor('A', { dev: 'truck', boot: 4, local: 30, global: [30, 30] });
  ingest.addEvent('A', { id: 'B', dev: 'box', boot: 2, local: 5, peak: 9 });
  ingest.addEvent('A', { id: 'T', dev: 'truck', boot: 4, local: 20, peak: 9 });
  ingest.addEvent('A', { id: 'T2', dev: 'truck', boot: 4, local: 27, peak: 9 });
  const evidence = {
    B: { feature: 'p9', position: 'transfer-ramp' },
    T: { feature: 'p9', position: 'transfer-ramp' },
    T2: { feature: 'p8', position: 'east-road' },
  };
  const review = new ReviewService(ingest, { matchTolerance: 1, threshold: 8 });
  return { ingest, review, evidence };
}

test('事件从设备时间推到相容发生区间', () => {
  const { review } = journeyLike();
  const windows = review.eventWindows('A');
  assert.deepEqual(windows.get('B').window, { lo: 19, hi: 21 });
  assert.deepEqual(windows.get('T').window, { lo: 20, hi: 20 });
  assert.deepEqual(windows.get('T2').window, { lo: 27, hi: 27 });
});

test('同一冲击跨端去重：B 与 T 并为一簇，不按小时合并算两次', () => {
  const { review, evidence } = journeyLike();
  const result = review.review('A', { evidence });
  assert.equal(result.shocks.length, 2, '三条读数应并为两次冲击');
  const merged = result.shocks.find(s => s.members.includes('B'));
  assert.deepEqual(merged.members, ['B', 'T']);
  assert.equal(merged.peak, 9);
});

test('邻近但可证明各自发生的两次分别记', () => {
  const { review, evidence } = journeyLike();
  const result = review.review('A', { evidence });
  const t2 = result.shocks.find(s => s.members.includes('T2'));
  assert.deepEqual(t2.members, ['T2'], 'T2 特征、位置、区间均不相容，须单独成簇');
});

test('交接不确定区间内的冲击保持歧义，不让后一方承担', () => {
  const { review, evidence } = journeyLike();
  const result = review.review('A', { evidence });
  const merged = result.shocks.find(s => s.members.includes('B'));
  assert.equal(merged.attribution, 'ambiguous');
  assert.deepEqual(merged.custodians, ['west', 'east']);
  const t2 = result.shocks.find(s => s.members.includes('T2'));
  assert.equal(t2.attribution, 'determined');
  assert.deepEqual(t2.custodians, ['east']);
});

test('迟到锚点缩窄候选：B 收窄到交接前，全簇共识判明 west', () => {
  const { ingest, review, evidence } = journeyLike();
  ingest.addAnchor('A', { dev: 'box', boot: 2, local: 5, global: [19, 19] });
  const result = review.review('A', { evidence });
  assert.deepEqual(result.events.get('B').window, { lo: 19, hi: 19 });
  const merged = result.shocks.find(s => s.members.includes('B'));
  assert.equal(merged.attribution, 'determined');
  assert.deepEqual(merged.custodians, ['west']);
});

test('复检需求：歧义冲击保留双方范围，确定的立即进相应站', () => {
  const { review, evidence } = journeyLike();
  const result = review.review('A', { evidence });
  assert.equal(result.needs.get('west').mode, 'ambiguous');
  assert.equal(result.needs.get('east').mode, 'determined'); // T2 确定东段
});

test('custodyOf 边界：完全在前/在后/压线', () => {
  const handoff = { start: 20, end: 21, before: 'west', after: 'east' };
  assert.deepEqual(custodyOf({ lo: 19, hi: 19 }, handoff), ['west']);
  assert.deepEqual(custodyOf({ lo: 22, hi: 25 }, handoff), ['east']);
  assert.deepEqual(custodyOf({ lo: 20, hi: 20 }, handoff), ['west', 'east']);
  assert.deepEqual(custodyOf(null, handoff), ['west', 'east']);
});

test('锚点冲突的读数不强行换算，也不参与合并', () => {
  const ingest = new IngestService();
  ingest.addShipment('A', { start: 20, end: 21 });
  ingest.addAnchor('A', { dev: 'box', boot: 1, local: 0, global: [0, 1] });
  ingest.addAnchor('A', { dev: 'box', boot: 1, local: 10, global: [50, 60] }); // 矛盾
  ingest.addEvent('A', { id: 'X', dev: 'box', boot: 1, local: 5, peak: 9 });
  const review = new ReviewService(ingest, { matchTolerance: 1, threshold: 8 });
  const result = review.review('A', { evidence: { X: { feature: 'p9', position: 'ramp' } } });
  assert.equal(result.events.get('X').status, 'conflict');
  assert.equal(result.events.get('X').window, null);
});
