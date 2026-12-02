import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { IntermodalProject } from '../src/project.mjs';
import { loadJourney, runRequests } from '../src/journey.mjs';
import { nextShipmentSpec, runNextShipment } from '../src/simulate.mjs';

const inputs = fileURLToPath(new URL('../inputs/', import.meta.url));

async function projectAfterCase() {
  const journey = await loadJourney(inputs);
  const project = new IntermodalProject({
    matchTolerance: journey.matchTolerance,
    threshold: journey.threshold,
    capacity: journey.capacity,
  });
  runRequests(project, journey);
  return project;
}

test('模拟换装的换算：重启后只用新一代锚点', () => {
  const project = new IntermodalProject({ matchTolerance: 1, threshold: 8, capacity: { west: 1, east: 1 } });
  const spec = nextShipmentSpec();
  const { lateAnchor, ...offer } = spec;
  const review = project.offer('B', offer);

  // boot 1 的低峰值脉冲用上一代时基，不安排复检
  const b0 = review.events.get('B0');
  assert.deepEqual(b0.window, { lo: 42, hi: 46 });
  const s0 = review.shocks.find(s => s.members.includes('B0'));
  assert.equal(s0.needsReinspection, false);

  // boot 2 的换算不继承 boot 1：时基来自 boot 2 自己的锚点
  const basis = project.ingest.basisFor('B', 'box2', 2);
  assert.deepEqual(basis.offset, { lo: 44, hi: 50 });
  assert.deepEqual(review.events.get('B1').window, { lo: 51, hi: 57 });
});

test('下一票：同一项目接入、歧义呈现、迟到锚点判明归属', async () => {
  const project = await projectAfterCase();
  const spec = nextShipmentSpec();
  const next = runNextShipment(project, { shipment: 'B', spec });

  // 换装附近的冲击：箱端与车端各一份记录，并为一簇且保持歧义
  const offered = next.offered;
  const merged = offered.shocks.find(s => s.members.includes('B1'));
  assert.deepEqual(merged.members, ['B1', 'R1']);
  assert.equal(merged.attribution, 'ambiguous');
  assert.deepEqual(merged.custodians, ['west', 'east']);

  // R2 可证明各自发生，单独成簇并确定东段
  const r2 = offered.shocks.find(s => s.members.includes('R2'));
  assert.deepEqual(r2.members, ['R2']);
  assert.deepEqual(r2.custodians, ['east']);

  // 此时上一票名额占满，两站均不可受理
  const acceptance = next.steps[0].acceptance;
  assert.equal(acceptance.west.accept, false);
  assert.equal(acceptance.east.accept, false);
  assert.throws(() => project.reserve('east', 'B'), /名额不足/);

  // 迟到锚点把 B1 缩窄到交接完成之后，判明东段
  const narrowed = next.steps[1].narrowed;
  assert.deepEqual(narrowed.B1.after, { lo: 53, hi: 53 });
  const review = project.reviewOf('B');
  const resolved = review.shocks.find(s => s.members.includes('B1'));
  assert.equal(resolved.attribution, 'determined');
  assert.deepEqual(resolved.custodians, ['east']);
});

test('下一票：释放改站名额后完成复检，全程留痕', async () => {
  const project = await projectAfterCase();
  const spec = nextShipmentSpec();
  runNextShipment(project, { shipment: 'B', spec });

  // 上一票东段的 held 名额已允许改站，可释放；西段已用名额不可释放
  project.release('east', 'A', { reason: '改站' });
  assert.throws(() => project.release('west', 'A'), /已用/);
  assert.equal(project.acceptance().east.accept, true, '释放后东段可受理');

  // 下一票预约并实际完成；每票仍只能实际完成一次
  project.reserve('east', 'B');
  const disposition = project.checked('east', 'B');
  assert.equal(disposition.station, 'east');
  assert.throws(() => project.checked('east', 'B'), /不能记两次实际领取/);

  // 两票的处置记录各自保留
  assert.equal(project.dispatch.dispositions.length, 2);
  const ops = project.dispatch.audit.map(a => a.op);
  assert.ok(ops.includes('release') && ops.includes('checked'));
});
