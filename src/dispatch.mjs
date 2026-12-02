/**
 * 派检层：复检名额的预约、实际完成、释放与留痕。
 *
 * 规则：
 * - 到站前按复核需求备出名额（held）；确定归属的立即进入相应站流程；
 * - 每票只允许一次实际完成（checked）——不能记两次实际领取；
 * - 已允许改站的名额（held）可释放；已用（used）的不可释放，须有依据可追；
 * - 处置记录只追加不改写：归因更正后原处置保留，更正另行留痕。
 */
export class DispatchService {
  constructor({ capacity = {} } = {}) {
    this.capacity = { ...capacity };
    this.reservations = new Map(); // `${shipment}@${station}` → reservation
    this.needs = new Map(); // shipment → Map(station → need)
    this.dispositions = [];
    this.corrections = [];
    this.audit = [];
    this._auditSeq = 0;
    this._counters = { R: 0, D: 0, C: 0 };
  }

  _nextId(kind) {
    this._counters[kind] += 1;
    return `${kind}${this._counters[kind]}`;
  }

  _log(op, detail) {
    const entry = { seq: ++this._auditSeq, op, ...detail };
    this.audit.push(entry);
    return entry;
  }

  _key(shipment, station) {
    return `${shipment}@${station}`;
  }

  _station(station) {
    if (!(station in this.capacity)) throw new Error(`未知检查站：${station}`);
    return station;
  }

  /** 到站前登记一票的复检需求（备名额的依据）。 */
  planNeeds(shipment, needs) {
    this.needs.set(shipment, new Map(needs));
    this._log('plan', { shipment, stations: [...needs.keys()] });
  }

  needsOf(shipment) {
    return this.needs.get(shipment) ?? new Map();
  }

  usage(station) {
    this._station(station);
    let held = 0;
    let used = 0;
    for (const r of this.reservations.values()) {
      if (r.station !== station) continue;
      if (r.state === 'held') held += 1;
      if (r.state === 'used') used += 1;
    }
    const capacity = this.capacity[station];
    return { station, capacity, held, used, remaining: capacity - held - used };
  }

  /** 预约名额。重复预约同站同票幂等；容量不足或不在需求内则拒绝。 */
  reserve(station, shipment, { reason = '' } = {}) {
    this._station(station);
    const key = this._key(shipment, station);
    const existing = this.reservations.get(key);
    if (existing && existing.state !== 'released') return existing;
    const needs = this.needsOf(shipment);
    if (!needs.has(station)) {
      throw new Error(`票 ${shipment} 在 ${station} 无复检需求，不能预约`);
    }
    if (this.usage(station).remaining <= 0) {
      this._log('reserve-denied', { shipment, station, reason: 'capacity' });
      throw new Error(`检查站 ${station} 名额不足，暂不可受理票 ${shipment}`);
    }
    const reservation = {
      id: this._nextId('R'),
      shipment,
      station,
      state: 'held',
      basis: null,
      reason,
      history: [],
    };
    this.reservations.set(key, reservation);
    const log = this._log('reserve', { shipment, station, reservation: reservation.id, reason });
    reservation.history.push({ seq: log.seq, state: 'held', reason });
    return reservation;
  }

  /**
   * 实际完成复检（实际领取）：需先有该站预约；每票仅一次。
   * 完成后名额转为 used，依据为处置记录 id。
   */
  checked(station, shipment, { attribution = null, note = '' } = {}) {
    this._station(station);
    for (const r of this.reservations.values()) {
      if (r.shipment === shipment && r.state === 'used') {
        throw new Error(`票 ${shipment} 已完成复检（${r.station}），不能记两次实际领取`);
      }
    }
    const reservation = this.reservations.get(this._key(shipment, station));
    if (!reservation || reservation.state !== 'held') {
      throw new Error(`票 ${shipment} 在 ${station} 没有可兑现的预约`);
    }
    const disposition = {
      id: this._nextId('D'),
      shipment,
      station,
      attribution, // 处置时的归因快照，事后更正不改写此记录
      note,
    };
    this.dispositions.push(disposition);
    reservation.state = 'used';
    reservation.basis = disposition.id;
    const log = this._log('checked', { shipment, station, disposition: disposition.id });
    reservation.history.push({ seq: log.seq, state: 'used', basis: disposition.id });
    return disposition;
  }

  /** 释放名额：仅 held 可释放（已允许改站的名额可释放）；used 拒绝。 */
  release(station, shipment, { reason = '' } = {}) {
    this._station(station);
    const reservation = this.reservations.get(this._key(shipment, station));
    if (!reservation || reservation.state === 'released') {
      throw new Error(`票 ${shipment} 在 ${station} 没有可释放的预约`);
    }
    if (reservation.state === 'used') {
      throw new Error(`票 ${shipment} 在 ${station} 的名额已用（依据 ${reservation.basis}），不可释放，须有依据可追`);
    }
    reservation.state = 'released';
    const log = this._log('release', { shipment, station, reservation: reservation.id, reason });
    reservation.history.push({ seq: log.seq, state: 'released', reason });
    return reservation;
  }

  /** 复核后需求变化：释放该票不再需要的 held 名额，used 一律保留。 */
  reconcileNeeds(shipment, neededStations, { by = 'refresh' } = {}) {
    const needed = new Set(neededStations);
    const released = [];
    for (const r of this.reservations.values()) {
      if (r.shipment !== shipment || r.state !== 'held') continue;
      if (!needed.has(r.station)) {
        released.push(this.release(r.station, shipment, {
          reason: `复核后 ${r.station} 不再需要（${by}），释放预留`,
        }));
      }
    }
    return released;
  }

  /** 归因更正留痕：原处置不改写，更正单独记录。 */
  recordCorrection(shipment, { shock, from, to, by = 'refresh' }) {
    const correction = {
      id: this._nextId('C'),
      shipment,
      shock,
      from,
      to,
      by,
      preserved: this.dispositions.filter(d => d.shipment === shipment).map(d => d.id),
    };
    this.corrections.push(correction);
    this._log('correction', { shipment, shock, from, to });
    return correction;
  }

  /** 各站受理能力：remaining > 0 才可受理。 */
  acceptance() {
    const result = {};
    for (const station of Object.keys(this.capacity)) {
      const u = this.usage(station);
      result[station] = { ...u, accept: u.remaining > 0 };
    }
    return result;
  }

  reservationsOf(shipment) {
    return [...this.reservations.values()].filter(r => r.shipment === shipment);
  }
}
