import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { IntermodalProject } from '../src/project.mjs';
import { loadJourney, runRequests, finalReport } from '../src/journey.mjs';

const inputs = fileURLToPath(new URL('../inputs/', import.meta.url));

async function runCase() {
  const journey = await loadJourney(inputs);
  const project = new IntermodalProject({
    matchTolerance: journey.matchTolerance,
    threshold: journey.threshold,
    capacity: journey.capacity,
  });
  const steps = runRequests(project, journey);
  return { journey, project, steps };
}

test('案例全程：接入→预约→实际完成→迟到锚点缩窄', async () => {
  const { project, steps } = await runCase();
  assert.deepEqual(steps.map(s => s.op), ['offer', 'reserve', 'reserve', 'checked', 'narrow']);

  // offer：三条读数并为两次冲击，跨交接的冲击保持歧义
  const offer = steps[0];
  assert.equal(offer.shocks.length, 2);
  const merged = offer.shocks.find(s => s.members.includes('B'));
  assert.deepEqual(merged.members, ['B', 'T']);
  assert.equal(merged.attribution, 'ambiguous');
  assert.deepEqual(offer.needs.sort(), ['east', 'west']);

  // narrow：B 缩窄到交接前，冲击判明 west，不让后一方承担
  const narrow = steps[4];
  assert.deepEqual(narrow.narrowed.B.before, { lo: 19, hi: 21 });
  assert.deepEqual(narrow.narrowed.B.after, { lo: 19, hi: 19 });
  const resolved = narrow.shocks.find(s => s.members.includes('B'));
  assert.equal(resolved.attribution, 'determined');
  assert.deepEqual(resolved.custodians, ['west']);

  const report = finalReport(project, 'A');

  // 西段名额已用且有依据；东段预约仍保留（T2 确定东段，仍需复检）
  const west = report.reservations.find(r => r.station === 'west');
  const east = report.reservations.find(r => r.station === 'east');
  assert.equal(west.state, 'used');
  assert.equal(west.basis, report.dispositions[0].id);
  assert.equal(east.state, 'held');

  // 处置记录只有一份（不能记两次实际领取），且保留处置时的歧义快照
  assert.equal(report.dispositions.length, 1);
  assert.equal(report.dispositions[0].station, 'west');
  const snapshot = report.dispositions[0].attribution.find(a => a.shock === 'B+T');
  assert.equal(snapshot.attribution, 'ambiguous');

  // 归因更正留痕：歧义 → west，原处置不改写
  assert.equal(report.corrections.length, 1);
  assert.deepEqual(report.corrections[0].from, ['west', 'east']);
  assert.deepEqual(report.corrections[0].to, ['west']);
  assert.deepEqual(report.corrections[0].preserved, [report.dispositions[0].id]);

  // 两站名额均被占（一用一留），暂不可受理新票
  assert.equal(report.acceptance.west.accept, false);
  assert.equal(report.acceptance.east.accept, false);
});

test('案例中已提交的读数不被迟到锚点改写', async () => {
  const { project } = await runCase();
  const events = project.ingest.eventsOf('A');
  const b = events.find(e => e.id === 'B');
  assert.equal(b.local, 5, '原始读数保持设备时间不变');
  assert.equal(b.peak, 9);
  // 换算依据包含迟到锚点
  const basis = project.ingest.basisFor('A', 'box', 2);
  assert.equal(basis.per.length, 3);
  assert.equal(project.ingest.anchorsFor('A', 'box', 2).filter(a => a.late).length, 1);
});
