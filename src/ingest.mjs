import { offsetBasis } from './timeline.mjs';

/**
 * 接入层：各端自报序号（事件 id / 数值 seq）、锚点、时钟误差与实际交接。
 *
 * 规则：
 * - 已提交的读数不可改写：同 id 内容一致视为幂等重报，内容不一致直接拒绝；
 * - 锚点按（设备, boot）归档，重启后的新一代不继承上一代换算；
 * - 在读数之后到达的锚点标记为迟到锚点，只允许缩窄候选区间。
 */
export class IngestService {
  constructor() {
    this.shipments = new Map();
    this._n = 0;
  }

  addShipment(id, handoff = null) {
    if (this.shipments.has(id)) throw new Error(`票 ${id} 已存在`);
    const shipment = {
      id,
      handoff: null,
      devices: new Map(),
      anchors: [],
      events: new Map(),
      gaps: [],
      _lastSeq: new Map(),
    };
    this.shipments.set(id, shipment);
    if (handoff) this.setHandoff(id, handoff);
    return shipment;
  }

  _shipment(id) {
    const shipment = this.shipments.get(id);
    if (!shipment) throw new Error(`未知票 ${id}`);
    return shipment;
  }

  /** 设备自报时钟误差（默认 0）。 */
  addDevice(shipmentId, { id, clockError = 0 }) {
    const shipment = this._shipment(shipmentId);
    if (shipment.devices.has(id)) return shipment.devices.get(id);
    const device = { id, clockError };
    shipment.devices.set(id, device);
    return device;
  }

  /** 实际交接（自报，带不确定区间）：start 前属 before 方，end 后属 after 方。 */
  setHandoff(shipmentId, { start, end, before = 'west', after = 'east' }) {
    const shipment = this._shipment(shipmentId);
    if (!(start <= end)) throw new Error(`交接区间非法：[${start}, ${end}]`);
    shipment.handoff = { start, end, before, after };
    return shipment.handoff;
  }

  /** 锚点：设备时刻 local 对应全局区间 global=[lo,hi]。 */
  addAnchor(shipmentId, { dev, boot, local, global: g, source = 'self' }) {
    const shipment = this._shipment(shipmentId);
    if (!Array.isArray(g) || g.length !== 2 || !(g[0] <= g[1])) {
      throw new Error(`锚点全局区间非法：${JSON.stringify(g)}`);
    }
    const anchor = {
      aid: `K${++this._n}`,
      dev,
      boot,
      local,
      global: [g[0], g[1]],
      source,
      // 读数之后到达的锚点属于迟到锚点：可缩窄候选，不可改写读数
      late: shipment.events.size > 0,
    };
    shipment.anchors.push(anchor);
    return anchor;
  }

  /**
   * 事件读数（冲击脉冲）。
   * 同 id 重报：内容一致幂等通过；内容不一致拒绝（不可重新填造已提交的读数）。
   * 数值 seq 用于同（设备, boot）内的顺序检查：回退提示疑似未申报重启，跳号记录缺口。
   */
  addEvent(shipmentId, { id, dev, boot, local, peak, seq }) {
    const shipment = this._shipment(shipmentId);
    if (!shipment.devices.has(dev)) this.addDevice(shipmentId, { id: dev });
    const existing = shipment.events.get(id);
    if (existing) {
      const same = existing.dev === dev && existing.boot === boot
        && existing.local === local && existing.peak === peak;
      if (!same) throw new Error(`不可重新填造已提交的读数：${id}`);
      return { event: existing, deduped: true };
    }
    const event = Object.freeze({ id, dev, boot, local, peak, seq: seq ?? null });
    shipment.events.set(id, event);
    if (typeof seq === 'number') {
      const key = `${dev}#${boot}`;
      const last = shipment._lastSeq.get(key);
      if (last !== undefined) {
        if (seq < last) {
          shipment.gaps.push({ dev, boot, kind: 'seq-rollback', last, got: seq });
        } else if (seq > last + 1) {
          shipment.gaps.push({ dev, boot, kind: 'seq-gap', last, got: seq });
        }
      }
      shipment._lastSeq.set(key, Math.max(last ?? seq, seq));
    }
    return { event, deduped: false };
  }

  /** 只取该设备该代的锚点 —— 重启不继承上一代换算。 */
  anchorsFor(shipmentId, dev, boot) {
    return this._shipment(shipmentId).anchors.filter(a => a.dev === dev && a.boot === boot);
  }

  /** 该设备该代的线性时基（含自报时钟误差）。 */
  basisFor(shipmentId, dev, boot) {
    const shipment = this._shipment(shipmentId);
    const device = shipment.devices.get(dev);
    return offsetBasis(this.anchorsFor(shipmentId, dev, boot), device?.clockError ?? 0);
  }

  eventsOf(shipmentId) {
    return [...this._shipment(shipmentId).events.values()];
  }

  handoffOf(shipmentId) {
    const { handoff } = this._shipment(shipmentId);
    if (!handoff) throw new Error(`票 ${shipmentId} 尚未登记实际交接`);
    return handoff;
  }

  gapsOf(shipmentId) {
    return [...this._shipment(shipmentId).gaps];
  }
}
