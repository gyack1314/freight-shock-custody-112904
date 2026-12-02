# 联运监测器的换车时钟与冲击归因

时间为合成毫秒。window 是可能发生区间，交接点带不确定区间。reserve 为预约，checked 为实际完成。 peak 只决定是否安排复检，dedupeEvidence 是可比的同型号归一特征及位置。各 boot 的锚点之间按线性时基计算候选范围。交接前属 west，完成后属 east。 故障样本的相容容差为 1 毫秒，可参考当前有效锚点；对多条相容近时事件应呈现歧义。两站在案例中各有一个名额。

资料目录 inputs 包含 journey.json。资料入口只检查文件和 JSON 外层格式。

## 项目结构

在资料入口之外，`src/` 提供联运监测的接入、复核与派检三层：

- `src/timeline.mjs`：闭区间运算与线性时基。同一 boot 的全部锚点各给出一段
  `offset = global - local` 区间，交集即相容时基；交集为空判冲突，不强行换算。
  设备自报时钟误差在换算结果上向两侧放宽。
- `src/ingest.mjs`：接入层。各端自报序号（事件 id / 数值 seq）、锚点、时钟误差与
  实际交接（带不确定区间）。已提交读数不可改写（同 id 内容不一致即拒绝）；锚点按
  （设备, boot）归档，重启后的新一代不继承上一代换算；读数之后到达的锚点标记为迟到。
- `src/review.mjs`：复核层。事件从设备时间推到相容发生区间；同一冲击要求归一特征、
  设备位置相同且区间相容（容差 matchTolerance），聚类时新成员须与簇内全部成员相容，
  邻近但可证明各自发生的两次分别记。归因按交接不确定区间取全簇共识：共识为双方时
  保持歧义，不为了给出结论让后一方承担。
- `src/dispatch.mjs`：派检层。到站前按复核需求备出名额（held）；每票只允许一次实际
  完成（checked，不能记两次实际领取）；已允许改站的 held 名额可释放，已用（used）
  的不可释放且以处置记录为依据可追；处置只追加不改写，归因更正另行留痕。
- `src/project.mjs`：三层门面，同一项目实例可连续接入多票，检查站容量跨票共享。
- `src/journey.mjs`：读取 journey.json 并依次执行其中的 requests
  （offer / reserve / checked / narrow）。
- `src/simulate.mjs`：模拟换装——为下一票生成含换车时钟重开的各端自报数据。

## 运行案例

```sh
node run-case.mjs          # 执行 inputs/journey.json 全流程并输出报告
npm run case               # 同上
```

报告包含：去重后的冲击与归因（歧义如实呈现）、各站名额状态（held/used 及依据）、
处置记录与归因更正留痕、各站受理能力，以及下一票在同一项目上的接入、模拟换装与
受理判定结果。

## 本地运行

使用 Node.js 22 和 npm 安装锁定环境、检查资料并运行测试。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node inspect-inputs.mjs
npm test
```

可向检查入口传入另一个资料目录。输出包含相对文件名及字节数，错误会附上文件名。
