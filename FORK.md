# Fork 说明（roydecai/dsh-cost-meter）

本仓库是 [Han-1413141/dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter) 的个人 fork，
基线版本 **v1.9.112**，只做了一件事：把侧栏底部改成两行用量面板。

## 改了什么

- **两行布局**：第一行 `GPT Pro · 剩余 xx%`（周额度，来自 ChatGPT/Codex 额度接口）；
  第二行 `其他模型 · 本月 ¥…`（不含 GPT Pro，其走订阅额度不计入合计）。
- **悬停明细**：鼠标移到第二行显示按模型拆分的今日/本月消费、DeepSeek 余额、Gemini 港币说明。
- **默认口径按月**：本月取 ledger 里当月累计；`累计` 为建账以来总额。
- **入口内联**：UI 主体直接写进 `lib/client.js`，不再依赖冷启动时的按需 chunk
  （`require.async('./client.ui.js')` 在冷启动场景会静默失败，导致侧栏只剩头像）。
- **engines.dsh 放宽**：`>=0.2.0-rc.1 <0.4.0-0`，兼容 DSH 0.3.0-rc.1 的安装期兼容性校验。

## 安装

```bash
dsh plugin --profile desktop add github:roydecai/dsh-cost-meter#royd/sidebar-split
```

或在 profile 的 `package.json` 里写：

```json
"dsh-cost-meter": "github:roydecai/dsh-cost-meter#royd/sidebar-split"
```

## 改上游后如何重新套用

```bash
git checkout v1.9.11x
git apply fork-sidebar-split.patch
DSH_FORK_OVERSIZE=1 node scripts/build.mjs   # 产物超出上游 262144 字节门禁，需此开关
DSH_FORK_OVERSIZE=1 node test/verify.mjs
```

注：`test/session-log-repair.mjs` 在 macOS 上会因符号链接保护失败，属环境问题，与补丁无关。
