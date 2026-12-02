import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IngestService } from '../src/ingest.mjs';

function setup() {
  const ingest = new IngestService();
  ingest.addShipment('A', { start: 20, end: 21 });
  ingest.addDevice('A', { id: 'box', clockError: 0 });
  return ingest;
}

test('重启不继承上一代换算：新一代无锚点则不可换算', () => {
  const ingest = setup();
  ingest.addAnchor('A', { dev: 'box', boot: 1, local: 0, global: [10, 12] });
  // boot 2 没有任何锚点
  const basis = ingest.basisFor('A', 'box', 2);
  assert.equal(basis.status, 'no-anchor');
  // boot 1 正常换算
  assert.equal(ingest.basisFor('A', 'box', 1).status, 'ok');
});

test('各代锚点严格隔离', () => {
  const ingest = setup();
  ingest.addAnchor('A', { dev: 'box', boot: 1, local: 0, global: [10, 12] });
  ingest.addAnchor('A', { dev: 'box', boot: 2, local: 0, global: [50, 52] });
  assert.equal(ingest.anchorsFor('A', 'box', 1).length, 1);
  assert.equal(ingest.anchorsFor('A', 'box', 2).length, 1);
  assert.deepEqual(ingest.basisFor('A', 'box', 2).offset, { lo: 50, hi: 52 });
});

test('已提交读数不可重新填造：内容一致幂等，不一致拒绝', () => {
  const ingest = setup();
  ingest.addEvent('A', { id: 'B', dev: 'box', boot: 2, local: 5, peak: 9 });
  const again = ingest.addEvent('A', { id: 'B', dev: 'box', boot: 2, local: 5, peak: 9 });
  assert.equal(again.deduped, true);
  assert.throws(
    () => ingest.addEvent('A', { id: 'B', dev: 'box', boot: 2, local: 5, peak: 10 }),
    /不可重新填造已提交的读数/,
  );
});

test('读数之后到达的锚点标记为迟到锚点', () => {
  const ingest = setup();
  const early = ingest.addAnchor('A', { dev: 'box', boot: 2, local: 0, global: [14, 16] });
  assert.equal(early.late, false);
  ingest.addEvent('A', { id: 'B', dev: 'box', boot: 2, local: 5, peak: 9 });
  const late = ingest.addAnchor('A', { dev: 'box', boot: 2, local: 5, global: [19, 19] });
  assert.equal(late.late, true);
});

test('自报数值序号：跳号与回退均留痕', () => {
  const ingest = setup();
  ingest.addEvent('A', { id: 'E1', dev: 'box', boot: 1, local: 1, peak: 3, seq: 1 });
  ingest.addEvent('A', { id: 'E2', dev: 'box', boot: 1, local: 2, peak: 3, seq: 4 });
  ingest.addEvent('A', { id: 'E3', dev: 'box', boot: 1, local: 3, peak: 3, seq: 2 });
  const kinds = ingest.gapsOf('A').map(g => g.kind);
  assert.deepEqual(kinds, ['seq-gap', 'seq-rollback']);
});

test('实际交接登记并校验区间', () => {
  const ingest = setup();
  assert.deepEqual(ingest.handoffOf('A'), { start: 20, end: 21, before: 'west', after: 'east' });
  assert.throws(() => ingest.setHandoff('A', { start: 30, end: 20 }), /交接区间非法/);
});
