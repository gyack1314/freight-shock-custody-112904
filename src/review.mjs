import { compatible, hull, toWindow } from './timeline.mjs';

/**
 * 复核层：把读数换算为相容发生区间，跨端去重同一冲击，并按实际交接归因。
 *
 * 同一冲击判定：归一特征相同 ∧ 设备位置相同 ∧ 发生区间相容（容差 matchTolerance）
 * ∧ 来自不同设备；聚类要求新成员与簇内全部成员相容 ——
 * 邻近但可证明各自发生的两次分别记，不并入同一冲击。
 *
 * 归因：每个成员的窗口先映射为交接双方的可能集合，全簇取交集作为共识；
 * 共识为双方时保持歧义（呈现歧义），不为了给出结论让后一方承担。
 */
export class ReviewService {
  constructor(ingest, { matchTolerance = 1, threshold = 8 } = {}) {
    this.ingest = ingest;
    this.matchTolerance = matchTolerance;
    this.threshold = threshold;
  }

  /** 每个事件的相容发生区间及换算依据（锚点 id 列表）。 */
  eventWindows(shipmentId) {
    const result = new Map();
    for (const event of this.ingest.eventsOf(shipmentId)) {
      const basis = this.ingest.basisFor(shipmentId, event.dev, event.boot);
      result.set(event.id, {
        event,
        window: toWindow(basis, event.local),
        status: basis.status, // ok | no-anchor | conflict
        basis: basis.basis ?? [],
      });
    }
    return result;
  }

  /** 跨端去重：把可能同一冲击的读数聚成一簇。 */
  dedupe(shipmentId, evidence = {}) {
    const windows = this.eventWindows(shipmentId);
    const items = [...windows.values()].map(w => ({
      ...w,
      feature: evidence[w.event.id]?.feature ?? null,
      position: evidence[w.event.id]?.position ?? null,
    }));
    items.sort((a, b) => {
      const al = a.window ? a.window.lo : Infinity;
      const bl = b.window ? b.window.lo : Infinity;
      return al - bl || (a.event.id < b.event.id ? -1 : 1);
    });

    const clusters = [];
    for (const item of items) {
      let target = null;
      for (const cluster of clusters) {
        if (cluster.members.every(m => this._compatible(m, item))) {
          target = cluster;
          break;
        }
      }
      if (!target) {
        target = { members: [] };
        clusters.push(target);
      }
      target.members.push(item);
    }

    return clusters.map((cluster, i) => this._shock(shipmentId, i, cluster));
  }

  _compatible(a, b) {
    if (a.event.dev === b.event.dev) return false; // 同端两次脉冲分别记
    if (a.feature === null || b.feature === null || a.feature !== b.feature) return false;
    if (a.position === null || b.position === null || a.position !== b.position) return false;
    return compatible(a.window, b.window, this.matchTolerance);
  }

  _shock(shipmentId, index, cluster) {
    const members = cluster.members;
    const known = members.map(m => m.window).filter(Boolean);
    const window = known.length ? known.reduce(hull) : null;
    const handoff = this.ingest.handoffOf(shipmentId);
    const perEvent = members.map(m => ({
      id: m.event.id,
      dev: m.event.dev,
      boot: m.event.boot,
      peak: m.event.peak,
      window: m.window,
      status: m.status,
      basis: m.basis,
      custodians: custodyOf(m.window, handoff),
    }));
    // 归因共识：全簇成员可能集合的交集
    let consensus = null;
    for (const m of perEvent) {
      consensus = consensus === null
        ? [...m.custodians]
        : consensus.filter(c => m.custodians.includes(c));
    }
    const peak = Math.max(...members.map(m => m.event.peak));
    const ids = members.map(m => m.event.id).sort();
    return {
      id: `S${index + 1}`,
      signature: ids.join('+'),
      shipment: shipmentId,
      members: ids,
      devices: [...new Set(members.map(m => m.event.dev))],
      window,
      peak,
      perEvent,
      custodians: consensus,
      attribution: consensus.length === 1 ? 'determined'
        : consensus.length === 0 ? 'conflict' : 'ambiguous',
      needsReinspection: peak >= this.threshold,
    };
  }

  /**
   * 复核一票：事件区间、去重后的冲击、按站的复检需求。
   * 需求模式：determined 立即进入相应站流程；ambiguous 跨交接保留合适范围。
   */
  review(shipmentId, { evidence = {} } = {}) {
    const shocks = this.dedupe(shipmentId, evidence);
    const needs = new Map();
    for (const shock of shocks) {
      if (!shock.needsReinspection) continue;
      const stations = shock.attribution === 'conflict'
        ? [...shock.perEvent.flatMap(m => m.custodians)]
        : shock.custodians;
      for (const station of new Set(stations)) {
        const entry = needs.get(station) ?? { station, mode: 'ambiguous', shocks: [] };
        entry.shocks.push(shock.signature);
        if (shock.attribution === 'determined') entry.mode = 'determined';
        needs.set(station, entry);
      }
    }
    return {
      shipment: shipmentId,
      handoff: this.ingest.handoffOf(shipmentId),
      events: this.eventWindows(shipmentId),
      shocks,
      needs,
      gaps: this.ingest.gapsOf(shipmentId),
    };
  }
}

/** 窗口映射为交接双方可能集合：完全在交接前 → before 方；完全在完成后 → after 方。 */
export function custodyOf(window, handoff) {
  if (!window) return [handoff.before, handoff.after]; // 未知区间不约束
  if (window.hi < handoff.start) return [handoff.before];
  if (window.lo > handoff.end) return [handoff.after];
  return [handoff.before, handoff.after];
}
