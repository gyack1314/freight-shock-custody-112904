/**
 * 模拟换装：为下一票合成货物生成各端自报数据，走同一项目接入。
 * 箱端时钟在交接中重启（boot 1 → boot 2），重启后换算只用新一代锚点；
 * 换装完成附近的高冲击先保持歧义，待迟到锚点到达后再判明归属。
 */

/** 生成下一票的 offer 规格（含一份迟到锚点，供后续 narrow）。 */
export function nextShipmentSpec({
  handoff = { start: 50, end: 52 },
} = {}) {
  return {
    handoff,
    devices: [{ id: 'box2' }, { id: 'truck2' }],
    anchors: [
      // 箱端重启前一代（boot 1）：只覆盖交接前的低峰值脉冲
      { dev: 'box2', boot: 1, local: 0, global: [40, 44] },
      // 箱端重启后新一代（boot 2）：换算不继承 boot 1
      { dev: 'box2', boot: 2, local: 0, global: [44, 50] },
      { dev: 'box2', boot: 2, local: 14, global: [58, 64] },
      // 车端（boot 1）
      { dev: 'truck2', boot: 1, local: 0, global: [38, 42] },
      { dev: 'truck2', boot: 1, local: 20, global: [58, 62] },
    ],
    events: [
      { id: 'B0', dev: 'box2', boot: 1, local: 2, peak: 5, seq: 1 }, // 交接前低峰值，不安排复检
      { id: 'B1', dev: 'box2', boot: 2, local: 7, peak: 9, seq: 1 }, // 换装附近高冲击（箱端）
      { id: 'R1', dev: 'truck2', boot: 1, local: 13, peak: 9, seq: 1 }, // 同一冲击的车端记录
      { id: 'R2', dev: 'truck2', boot: 1, local: 25, peak: 9, seq: 2 }, // 可证明各自发生的另一次
    ],
    evidence: {
      B0: { feature: 'p5', position: 'west-road' },
      B1: { feature: 'p9', position: 'ramp-2' },
      R1: { feature: 'p9', position: 'ramp-2' },
      R2: { feature: 'p7', position: 'east-road' },
    },
    // 第三份迟到的锚点：把 B1 缩窄到交接完成之后（东段）
    lateAnchor: { dev: 'box2', boot: 2, local: 7, global: [53, 53] },
  };
}

/**
 * 在同一项目上跑下一票全流程：
 * 接入 → 判明受理能力 → 迟到锚点缩窄 → 预约 → 实际完成。
 * 返回每一步的结果，供报告与测试断言。
 */
export function runNextShipment(project, { shipment = 'B', spec = nextShipmentSpec() } = {}) {
  const { lateAnchor, ...offer } = spec;
  const review = project.offer(shipment, offer);
  const outcome = { shipment, offered: review, steps: [] };

  // 判明哪个检查站可受理（此时上一票的名额占用仍生效）
  outcome.steps.push({ step: 'acceptance', acceptance: project.acceptance() });

  // 迟到锚点缩窄候选：换装附近的冲击判明归属
  const narrowed = project.narrow(shipment, lateAnchor);
  outcome.steps.push({ step: 'narrow', narrowed: narrowed.narrowed });

  return outcome;
}
