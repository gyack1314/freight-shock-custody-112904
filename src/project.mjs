import { IngestService } from './ingest.mjs';
import { ReviewService } from './review.mjs';
import { DispatchService } from './dispatch.mjs';

/**
 * 联运监测项目：接入 → 复核 → 派检的门面。
 * 同一项目实例可连续接入多票合成货物，检查站容量在各票之间共享。
 */
export class IntermodalProject {
  constructor({ matchTolerance = 1, threshold = 8, capacity = {} } = {}) {
    this.ingest = new IngestService();
    this.review = new ReviewService(this.ingest, { matchTolerance, threshold });
    this.dispatch = new DispatchService({ capacity });
    this.shipments = new Map(); // id → { evidence, review }
  }

  /**
   * 接入一票：登记交接、设备、锚点与读数，然后复核并规划复检需求。
   * spec: { handoff, devices, anchors, events, evidence }
   */
  offer(shipmentId, spec) {
    this.ingest.addShipment(shipmentId, spec.handoff);
    for (const device of spec.devices ?? []) this.ingest.addDevice(shipmentId, device);
    for (const anchor of spec.anchors ?? []) this.ingest.addAnchor(shipmentId, anchor);
    for (const event of spec.events ?? []) this.ingest.addEvent(shipmentId, event);
    this.shipments.set(shipmentId, { evidence: spec.evidence ?? {}, review: null });
    return this.refresh(shipmentId);
  }

  /** 重新复核并对账派检：归因变化留痕，不再需要的 held 名额释放。 */
  refresh(shipmentId) {
    const entry = this.shipments.get(shipmentId);
    if (!entry) throw new Error(`未知票 ${shipmentId}`);
    const previous = entry.review;
    const review = this.review.review(shipmentId, { evidence: entry.evidence });

    if (previous) {
      const before = new Map(previous.shocks.map(s => [s.signature, s]));
      for (const shock of review.shocks) {
        const old = before.get(shock.signature);
        if (old && old.attribution !== shock.attribution) {
          this.dispatch.recordCorrection(shipmentId, {
            shock: shock.signature,
            from: old.custodians,
            to: shock.custodians,
          });
        }
      }
    }

    this.dispatch.planNeeds(shipmentId, review.needs);
    this.dispatch.reconcileNeeds(shipmentId, review.needs.keys());
    entry.review = review;
    return review;
  }

  /** 迟到锚点：只缩窄候选区间，不改写已提交读数；随后重新复核。 */
  narrow(shipmentId, anchor) {
    const before = this.review.eventWindows(shipmentId);
    const recorded = this.ingest.addAnchor(shipmentId, anchor);
    const review = this.refresh(shipmentId);
    const after = this.review.eventWindows(shipmentId);
    const narrowed = {};
    for (const [id, w] of after) {
      const b = before.get(id)?.window;
      const a = w.window;
      if (b && a && (a.lo !== b.lo || a.hi !== b.hi)) {
        narrowed[id] = { before: b, after: a };
      }
    }
    return { anchor: recorded, narrowed, review };
  }

  reserve(station, shipmentId, options = {}) {
    return this.dispatch.reserve(station, shipmentId, options);
  }

  /** 实际完成复检：处置记录带上当前归因快照，事后更正不改写。 */
  checked(station, shipmentId, options = {}) {
    const review = this.shipments.get(shipmentId)?.review;
    const attribution = review
      ? review.shocks.filter(s => s.needsReinspection)
        .map(s => ({ shock: s.signature, attribution: s.attribution, custodians: s.custodians }))
      : null;
    return this.dispatch.checked(station, shipmentId, { ...options, attribution });
  }

  release(station, shipmentId, options = {}) {
    return this.dispatch.release(station, shipmentId, options);
  }

  /** 判明哪个检查站可受理。 */
  acceptance() {
    return this.dispatch.acceptance();
  }

  reviewOf(shipmentId) {
    return this.shipments.get(shipmentId)?.review ?? null;
  }
}
