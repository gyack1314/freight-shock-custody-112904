import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inspectInputs } from '../inspect-inputs.mjs';

/** 读取资料目录中的 journey.json（先经资料入口校验）。 */
export async function loadJourney(directory) {
  await inspectInputs(directory);
  const text = await readFile(join(directory, 'journey.json'), 'utf8');
  return JSON.parse(text);
}

/** 把 journey 资料整理成 offer 规格。 */
export function offerSpec(journey) {
  const anchors = Object.entries(journey.anchors ?? {}).flatMap(([dev, list]) =>
    list.map(a => ({ dev, boot: a.boot, local: a.local, global: a.global })));
  return {
    handoff: { start: journey.handoff[0], end: journey.handoff[1] },
    devices: Object.keys(journey.anchors ?? {}).map(id => ({ id })),
    anchors,
    events: journey.events ?? [],
    evidence: journey.dedupeEvidence ?? {},
  };
}

/**
 * 依次执行 journey.requests：
 *   offer   接入该票并复核；
 *   reserve 预约某站名额；
 *   checked 在某站实际完成复检（每票仅一次）；
 *   narrow   迟到锚点到达，缩窄候选后重新复核。
 */
export function runRequests(project, journey) {
  const steps = [];
  let current = null;
  for (const [op, ...args] of journey.requests) {
    if (op === 'offer') {
      const [shipment] = args;
      current = shipment;
      const review = project.offer(shipment, offerSpec(journey));
      steps.push({ op, shipment, shocks: summarizeShocks(review), needs: [...review.needs.keys()] });
    } else if (op === 'reserve') {
      const [station, shipment] = args;
      const r = project.reserve(station, shipment);
      steps.push({ op, shipment, station, reservation: r.id, state: r.state });
    } else if (op === 'checked') {
      const [station, shipment] = args;
      const d = project.checked(station, shipment);
      steps.push({ op, shipment, station, disposition: d.id });
    } else if (op === 'narrow') {
      const [eventId] = args;
      const result = project.narrow(current, journey.later);
      steps.push({
        op,
        shipment: current,
        event: eventId,
        anchor: result.anchor.aid,
        narrowed: result.narrowed,
        shocks: summarizeShocks(result.review),
      });
    } else {
      throw new Error(`未知请求：${op}`);
    }
  }
  return steps;
}

function summarizeShocks(review) {
  return review.shocks.map(s => ({
    id: s.id,
    members: s.members,
    window: s.window,
    peak: s.peak,
    attribution: s.attribution,
    custodians: s.custodians,
  }));
}

/** 汇总项目当前状态（按票快照，后续流程不会回写此报告）。 */
export function finalReport(project, shipment) {
  const review = project.reviewOf(shipment);
  return {
    shocks: review.shocks.map(s => ({
      id: s.id,
      members: s.members,
      window: s.window,
      peak: s.peak,
      attribution: s.attribution,
      custodians: s.custodians,
      perEvent: s.perEvent.map(m => ({ id: m.id, dev: m.dev, window: m.window, custodians: m.custodians })),
      needsReinspection: s.needsReinspection,
    })),
    needs: [...review.needs.values()].map(n => ({ station: n.station, mode: n.mode, shocks: n.shocks })),
    reservations: project.dispatch.reservationsOf(shipment).map(r => ({
      id: r.id, station: r.station, state: r.state, basis: r.basis,
    })),
    dispositions: project.dispatch.dispositions
      .filter(d => d.shipment === shipment).map(d => structuredClone(d)),
    corrections: project.dispatch.corrections
      .filter(c => c.shipment === shipment).map(c => structuredClone(c)),
    acceptance: project.acceptance(),
    audit: project.dispatch.audit.filter(a => a.shipment === shipment).map(a => ({ ...a })),
  };
}
