import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DispatchService } from '../src/dispatch.mjs';

function setup(needs = { west: 'ambiguous', east: 'ambiguous' }) {
  const dispatch = new DispatchService({ capacity: { west: 1, east: 1 } });
  dispatch.planNeeds('A', new Map(Object.entries(needs).map(([station, mode]) => [station, { station, mode, shocks: [] }])));
  return dispatch;
}

test('预约占用名额，容量不足判明不可受理', () => {
  const dispatch = setup();
  dispatch.planNeeds('B', new Map([['west', { station: 'west', mode: 'ambiguous', shocks: [] }]]));
  dispatch.reserve('west', 'A');
  assert.equal(dispatch.usage('west').remaining, 0);
  assert.throws(() => dispatch.reserve('west', 'B'), /名额不足.*不可受理/);
});

test('无复检需求的站不能预约', () => {
  const dispatch = new DispatchService({ capacity: { west: 1, east: 1 } });
  dispatch.planNeeds('A', new Map([['west', { station: 'west', mode: 'determined', shocks: [] }]]));
  assert.throws(() => dispatch.reserve('east', 'A'), /无复检需求/);
});

test('重复预约同站同票幂等', () => {
  const dispatch = setup();
  const first = dispatch.reserve('west', 'A');
  const second = dispatch.reserve('west', 'A');
  assert.equal(first.id, second.id);
  assert.equal(dispatch.usage('west').held, 1);
});

test('每票只能实际完成一次，不能记两次实际领取', () => {
  const dispatch = setup();
  dispatch.reserve('west', 'A');
  dispatch.reserve('east', 'A');
  dispatch.checked('west', 'A');
  assert.throws(() => dispatch.checked('east', 'A'), /不能记两次实际领取/);
});

test('实际完成需先有预约，完成后名额转为已用且有依据', () => {
  const dispatch = setup();
  assert.throws(() => dispatch.checked('west', 'A'), /没有可兑现的预约/);
  dispatch.reserve('west', 'A');
  const disposition = dispatch.checked('west', 'A', { attribution: [{ shock: 'B+T', attribution: 'ambiguous' }] });
  const [r] = dispatch.reservationsOf('A');
  assert.equal(r.state, 'used');
  assert.equal(r.basis, disposition.id);
  assert.equal(disposition.attribution[0].attribution, 'ambiguous', '处置保留当时归因快照');
});

test('已允许改站的名额可释放，已用的不可释放且须有依据可追', () => {
  const dispatch = setup();
  dispatch.reserve('west', 'A');
  dispatch.reserve('east', 'A');
  dispatch.checked('west', 'A');
  const released = dispatch.release('east', 'A', { reason: '改站' });
  assert.equal(released.state, 'released');
  assert.throws(() => dispatch.release('west', 'A'), /已用.*依据/);
});

test('复核对账：不再需要的 held 释放，used 保留', () => {
  const dispatch = setup();
  dispatch.reserve('west', 'A');
  dispatch.reserve('east', 'A');
  dispatch.checked('west', 'A');
  const released = dispatch.reconcileNeeds('A', ['west']);
  assert.deepEqual(released.map(r => r.station), ['east']);
  assert.equal(dispatch.usage('west').used, 1, '已用名额保留');
});

test('归因更正留痕，原处置不改写', () => {
  const dispatch = setup();
  dispatch.reserve('west', 'A');
  const disposition = dispatch.checked('west', 'A', { attribution: [{ shock: 'B+T', attribution: 'ambiguous' }] });
  const correction = dispatch.recordCorrection('A', { shock: 'B+T', from: ['west', 'east'], to: ['east'] });
  assert.equal(dispatch.dispositions.length, 1);
  assert.equal(dispatch.dispositions[0].attribution[0].attribution, 'ambiguous', '原处置保持原样');
  assert.deepEqual(correction.preserved, [disposition.id]);
  assert.equal(dispatch.corrections.length, 1);
});

test('受理能力查询', () => {
  const dispatch = setup();
  assert.deepEqual(dispatch.acceptance().west.accept, true);
  dispatch.reserve('west', 'A');
  assert.equal(dispatch.acceptance().west.accept, false);
  assert.equal(dispatch.acceptance().east.accept, true);
});

test('每一步均留审计', () => {
  const dispatch = setup();
  dispatch.reserve('west', 'A');
  dispatch.checked('west', 'A');
  const ops = dispatch.audit.map(a => a.op);
  assert.deepEqual(ops, ['plan', 'reserve', 'checked']);
});
