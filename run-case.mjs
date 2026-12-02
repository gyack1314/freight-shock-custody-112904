#!/usr/bin/env node
/**
 * 案例入口：node run-case.mjs [资料目录]
 * 1) 校验并读取资料；2) 执行 journey.requests（接入→预约→实际完成→迟到锚点缩窄）；
 * 3) 输出复核与派检报告；4) 用同一项目接入下一票，模拟换装并判明哪个检查站可受理。
 */
import { resolve } from 'node:path';
import { IntermodalProject } from './src/project.mjs';
import { loadJourney, runRequests, finalReport } from './src/journey.mjs';
import { nextShipmentSpec, runNextShipment } from './src/simulate.mjs';

const directory = resolve(process.argv[2] ?? 'inputs');
const journey = await loadJourney(directory);

const project = new IntermodalProject({
  matchTolerance: journey.matchTolerance,
  threshold: journey.threshold,
  capacity: journey.capacity,
});

const steps = runRequests(project, journey);
const report = {
  case: { shipment: journey.shipment, steps, final: finalReport(project, journey.shipment) },
};

// 下一票合成货物：同一项目接入、模拟换装、判明受理站。
const spec = nextShipmentSpec();
const next = runNextShipment(project, { shipment: 'B', spec });

// 上一票在东段的 held 名额已允许改站，释放后下一票才能兑现。
project.release('east', 'A', { reason: 'T2 复检名额改让（已允许改站的名额可释放）' });
const reservation = project.reserve('east', 'B');
const disposition = project.checked('east', 'B', { note: '迟到锚点判明东段后完成复检' });

report.nextShipment = {
  shipment: 'B',
  offered: next.offered.shocks.map(s => ({
    members: s.members, window: s.window, attribution: s.attribution, custodians: s.custodians,
  })),
  steps: next.steps,
  released: 'east/A',
  reservation: { id: reservation.id, station: reservation.station, state: reservation.state },
  disposition: { id: disposition.id, station: disposition.station },
  acceptance: project.acceptance(),
};

console.log(JSON.stringify(report, null, 2));
