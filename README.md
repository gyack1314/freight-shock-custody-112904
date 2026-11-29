# 联运监测器的换车时钟与冲击归因

时间为合成毫秒。window 是可能发生区间，交接点带不确定区间。reserve 为预约，checked 为实际完成。 peak 只决定是否安排复检，dedupeEvidence 是可比的同型号归一特征及位置。各 boot 的锚点之间按线性时基计算候选范围。交接前属 west，完成后属 east。 故障样本的相容容差为 1 毫秒，可参考当前有效锚点；对多条相容近时事件应呈现歧义。两站在案例中各有一个名额。

资料目录 inputs 包含 journey.json。资料入口只检查文件和 JSON 外层格式。

## 本地运行

使用 Node.js 22 和 npm 安装锁定环境、检查资料并运行测试。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node inspect-inputs.mjs
npm test
```

可向检查入口传入另一个资料目录。输出包含相对文件名及字节数，错误会附上文件名。
