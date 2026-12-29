# AI Context Doctor

[![npm](https://img.shields.io/npm/v/ai-context-doctor)](https://www.npmjs.com/package/ai-context-doctor)
[![CI](https://github.com/WJDdidi-1/ai-context-doctor/actions/workflows/ci.yml/badge.svg)](https://github.com/WJDdidi-1/ai-context-doctor/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/ai-context-doctor)](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/LICENSE)
[![downloads](https://img.shields.io/npm/dm/ai-context-doctor)](https://www.npmjs.com/package/ai-context-doctor)

[English README](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/README.md)

**AI 编程助手会一个文件一个文件地读你的仓库。其中有些文件其实没用——构建产物、日志、lockfile、一个 40 MB 的数据文件。这个工具几秒钟就能把它们找出来，告诉你哪些该挡在 AI 之外。**

```bash
npx -y ai-context-doctor
```

不用安装、不用登录、不需要 API key、不上传任何东西。它只看文件名、大小、git 的跟踪/忽略状态，以及你的忽略/策略文件；不读文件内容。

**它不是什么。** 它不测量 agent 实际读了什么，也不声称能省多少 token：它给出的每个分数都是基于文件名、大小和 git 元数据的静态扫描估计值，agent 实际读进什么取决于 agent 本身。它不是密钥扫描器，CLI 本身也不拦截任何读取——它只报告和建议，只有 `--write` 会改文件。

## 跑起来是什么样

![终端录屏：ai-context-doctor 0.11.0 扫描 jqlang/jq 的克隆，再解释它拦下的那个文件](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/docs/assets/terminal-demo.gif)

这是在 [`jqlang/jq`](https://github.com/jqlang/jq)（`9ec6309`）的未改动克隆上，用 `npx` 运行已发布的 `ai-context-doctor@0.11.0` 的真实终端录屏：先扫描一次，再用 `--explain` 解释它拦下的那一个文件。输出没有任何改动，[`docs/assets/terminal-demo.tape`](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/assets/terminal-demo.tape) 可以重放这段录制。分数是静态扫描的估计值，不是 agent 实际读到的内容。

下面是本仓库干净 checkout 里运行 `node bin/ai-context-doctor.js ./demo-ai-context-noise-repo` 的真实输出：

```text
AI Context Doctor

Repo: demo-ai-context-noise-repo
Scanned: 8 files, 1.50 MB

Size: 1.50 MB in 8 files · not scored: an agent reads a subset.

AI Context Health: 78/100
  Describes the repository's own content, whatever the strength; removing noise files from the repository is what raises it.
Status: A little fixable noise found
Where the points go:
  context noise         -21.7 / 60
  binary payloads           0 / 20
  actionable rules          0 / 15

What reaches the model: 100/100
  the current strength plus .aiignore rules · strength 3 (Balanced) · 335.0 KB of 1.50 MB let through

Blocked from the model:
- coverage/lcov.info           16.7 KB   build · category rule at strength 3 (Balanced)
…
Suggested .aiignore:
*.log
package-lock.json
coverage/
dist/

At strength 3 the strength already blocks these files: writing them changes nothing that reaches the model.

Next step:
Run this before asking your coding agent to inspect a larger repo.
```

输出正文目前是英文，命令行参数也一样；本文件解释每一行是什么意思。

**力度（strength）**是不看 `.aiignore`、单靠它自己拦掉多少。默认是 3，`Balanced`：生成产物、锁文件、日志和超过 1 MB 的文件会被拦掉。力度 3 及以下时，二进制文件只按体积拦：没被这几类规则或 `.aiignore` 规则拦下、又没超过体积上限的图片、压缩包、字体，会算作到达模型。力度 4、5（Strong、Strict）时，二进制文件单独算一类，和生成产物、锁文件、日志一样不论大小都会被拦掉。到达模型的二进制字节超过到达模型总字节的 1% 时，建议规则里会有它们——按扩展名从大到小、最多三条（`*.扩展名` 的通配会盖到非二进制文件时，改为逐个写路径）；只有你调用 `--write` 时才会写进 `.aiignore`。扫描目录里的 `.aiignore.policy.json` 写着别的 `level` 时以它为准，比如 `{ "level": 1 }` 是 `Off`，这时只有 `.aiignore` 规则生效。没有对应的命令行选项。

## 在真实仓库上

2026-12-23 在 [`vuejs/core`](https://github.com/vuejs/core)（`f6d7e14`）的浅克隆上运行本版本的真实输出，中间几段略去：

```text
AI Context Doctor

Repo: vuejs-core
Scanned: 705 files, 6.58 MB

Size: 6.58 MB in 705 files · not scored: an agent reads a subset.

AI Context Health: 83/100
  Describes the repository's own content, whatever the strength; removing noise files from the repository is what raises it.
Status: Binary files are a large share of the repository's bytes, held back or not
Where the points go:
  context noise          -3.9 / 60
  binary payloads         -13 / 20
  actionable rules          0 / 15

What reaches the model: 87/100
  the current strength plus .aiignore rules · strength 3 (Balanced) · 6.39 MB of 6.58 MB let through

Blocked from the model:
- pnpm-lock.yaml              192.8 KB   lockfile · category rule at strength 3 (Balanced)
…
Suggested .aiignore:
pnpm-lock.yaml
*.png

1 rule above would hold back 2 files that reach the model today and change what reaches the model by +13 points at strength 3.
At strength 3 the strength already blocks the files 1 of the rules above matches: writing it changes nothing that reaches the model.

Next step:
Run this before asking your coding agent to inspect a larger repo.
```

已发布的 0.9.2 也跑了 40 个知名公开仓库（TypeScript/JavaScript、Python、Go、Rust、Java、C），版本与 0.8.0、0.9.0、0.9.1 三次研究完全相同。80 次扫描没有一次失败。单次耗时 0.77 秒到 4.76 秒，中位数 0.92 秒（经 `npx` 运行，含启动时间；与 0.8.0 的测法相同）。

| 40 个公开仓库 | 最低 | 中位数 | 最高 |
| --- | --- | --- | --- |
| `AI Context Health` | 50 | 90.5 | 100 |
| `What reaches the model`（默认强度，无 `.aiignore`） | 80 | 94.0 | 100 |
| `Context noise estimate`（占扫描字节的比例） | 0 % | 0.0 % | 16 % |

健康分数现在由噪音和可行动的问题决定，不再由体积决定。在 0.8.0 里，这 40 个仓库扣掉的分数有 58.0 % 来自总体积、24.3 % 来自文件数；现在体积不扣分，只作为不计分的 `Size` 行打印出来，因为 agent 读的是仓库的一个子集，仓库大不等于仓库不好。40 个仓库扣掉的分数现在是噪音 155.8、二进制 368.4、可行动规则 0；正好 100 分的有 10 个。

`--write` 会把建议的规则写进 `.aiignore`。在其中 5 个仓库上，对比已发布的 0.9.2 写入这个文件之前和之后（`What reaches the model`；静态扫描估计值，不是 agent 实际读到的东西）：

| 仓库 | 默认强度：之前 → 之后 | 强度 `Off`（只靠规则）：之前 → 之后 | `Off` 下放行的 KB：之前 → 之后 |
| --- | --- | --- | --- |
| `facebook/react` | 94 → 100 | 54 → 88 | 40,172 → 32,700 |
| `vercel/next.js` | 80 → 88 | 78 → 84 | 162,083 → 142,869 |
| `spring-projects/spring-boot` | 99 → 100 | 99 → 100 | 35,142 → 34,439 |
| `golang/go` | 95 → 100 | 96 → 100 | 137,894 → 135,004 |
| `psf/requests` | 80 → 100 | 80 → 80 | 4,347 → 3,635 |

0.9.0 的建议全是噪音规则，在那 40 个仓库上 `--write` 在默认强度下都没有改变分数：强度本身已经把那些文件挡住了。0.9.1 起还会为到达模型的二进制文件建议规则，比如 `*.png`，这条规则在默认强度下确实会改变分数：用 0.9.2 做 `--write` 试运行（dry run），在 40 个仓库中的 26 个上改变了 `What reaches the model`，最多 20 分，上面 5 个都变了。从 0.9.2 起，生成文件的建议规则是它所在的目录（带路径），不再是文件的裸名。对照 `git ls-files`，`--write` 会写入的规则多挡住 2,512 个扫描本身放行的文件，其中没有手写源码；0.9.1 的规则会多挡住 8,376 个手写源码文件。规则起作用的地方还有强度 `Off`，那时 `.aiignore` 是唯一的过滤器，分数最多变了 34 分。名为 `build/`、`dist/` 或 `coverage/` 的目录不再仅凭名字被当作生成产物：从 0.9.0 起，里面的文件要有证据才算，手写源码永远不会被挡。

方法、全部 40 行数据，以及过程中遇到的摩擦点和误判，见[公开仓库研究](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/research/2026-12-21-public-repo-study.md)（英文）。

它和 repomix、gitingest、files-to-prompt、llm-context 在五个公开仓库上的实测对比，见[替代工具对比](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/research/2026-12-26-alternatives-comparison.md)（英文）。

## 这份报告怎么读

| 这一行 | 意思 |
| --- | --- |
| `Scanned: 8 files, 1.50 MB` | 实际扫了多少内容。`.git/` 和 `node_modules/` 不扫。 |
| `AI Context Health: 78/100` | 仓库本身的内容，与强度无关：100 减去噪音项（最多 60）、二进制项（最多 20）和可行动项（最多 15）。体积不计入。把噪音文件从仓库里删掉，这个分数才会升高。 |
| `Size: … not scored` | 字节数和文件数，仅供参考。 |
| `What reaches the model` | 应用 `.aiignore` 规则和当前力度之后，模型实际会看到的分数和字节数。 |
| `Blocked from the model` | 最多列出五个被挡的文件，以及各自的类别和做出决定的规则或力度阈值。超过五个时在下一行给出数量；完整列表在 `--json` 输出的 `blockedDetails` 里。 |
| `Text-format image payloads over 64 KB` | 从 0.9.3 起，仅在存在时出现：当前力度下会到达模型、严格大于 64 KB 的 `.svg` 和 `.eps` 文件。它们是文本，所以不算二进制载荷；是图片，所以也不算噪音。只报告、从不计分，也不会为它们建议规则。完整清单在 `--json` 输出的 `textImagePayloads.list` 里。 |
| `Where the points go` | 分数背后的各个计分项，低分因此可以解释。 |
| `Status:` | 把最大的非零计分项翻译成一句话。只有该项失分达到上限的一半，才用强措辞（`Fixable noise found`、`Binary files are a large share of the repository's bytes, held back or not`）；不到一半时用 `A little fixable noise found` 或 `Binary files are a small share of the repository's bytes, held back or not`。二进制那句说的是仓库自身的字节：不管文件有没有被规则或力度拦掉，都算在内；真正到达模型的是 `What reaches the model` 那个分数。噪音项为 0 时绝不会说噪音；不满 64 KB 或不满 5 个文件时显示 `Too little to judge`。 |
| `Top context waste` | 体积最大的五个噪音来源，以及各自被标出来的原因。 |
| `Review before sharing` | 看起来像凭证或部署脚本的文件。**工具没有说它们一定是密钥**，只是提醒你：把这个仓库贴进聊天窗口之前先看一眼。 |
| `Suggested .aiignore` | 可以直接复制进忽略文件的行。工具不会替你写。 |

## 它是怎么判断的

![仓库和对话是怎么被打分的](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/docs/assets/architecture.svg)

两条路径读的是同一个判断函数，所以面板上的数字和「实际被挡住的文件」不会互相矛盾：扫描把文件夹拆成文件、字节和噪音并打分；Agent 的每一次读取都用同一套 `.aiignore` 规则和当前力度去判断。Optimize 写下的规则，下一次扫描和下一次读取都会立刻用上。

## 拿它能干什么

- **在让 AI 读一个大仓库之前**：先跑一遍，把建议的行贴进 `.aiignore`（或你所用助手的忽略配置），再跑一遍，看分数有没有变高。
- **刚 clone 下一个项目时**：先看看里面有多少是自动生成的产物，免得 AI 一上来就读这些。
- **CI 里**：用 `--json` 拿到稳定的结构化结果，上下文健康度掉下去就让构建失败。
- **自己的工具里**：`require('ai-context-doctor')` 可以直接调用同一套扫描。
- **在 DeepSeek Harness 里**：装上 [`dsh-aiignore`](https://www.npmjs.com/package/dsh-aiignore)，会话打开工作区时会自动提醒 AI 哪些文件会浪费上下文，你不用记着去跑任何东西。

## 安装

零安装直接跑：

```bash
npx -y ai-context-doctor
```

或者装一次：

```bash
npm install -g ai-context-doctor
```

需要 Node.js 22 或更新版本。

## 用法

```bash
ai-context-doctor              # 扫描当前目录
ai-context-doctor ../some-repo # 扫描另一个仓库
ai-context-doctor --json       # 机器可读输出
ai-context-doctor --explain src/index.js   # 解释单个文件为什么被挡
ai-context-doctor --write      # 把建议的规则写进 .aiignore
ai-context-doctor --write --dry-run   # 只看会加什么，不写文件
ai-context-doctor --help
ai-context-doctor --version
```

### 这个文件为什么被挡？

以随源码分发的 demo 仓库为例：

```bash
node bin/ai-context-doctor.js ./demo-ai-context-noise-repo --explain package-lock.json
```

它会打印这个路径的结论、做出决定的规则、所属类别，以及放行它会付出多少分：

```text
AI Context Doctor — explain

Path: package-lock.json
Verdict: blocked
Rule: strength 3 (Balanced) skips lockfiles
Category: lockfile
Size: 35.2 KB (~8,342–11,700 tokens, estimated from the bytes at 3.08–4.32 bytes per token)
Why: lockfile
Score impact: allowing it would cost 18 points (100/100 -> 82/100).
Bytes reaching the model: 343,036 -> 379,072 if allowed (+36,036, this file).
```

`Size:` 一行里的 token 区间是估算，不是数出来的：文件字节数除以每个 token 3.08–4.32 字节，这个比例是在 `docs/research/token-estimation.md` 里测出来的。从 0.10.2 起，`--explain` 还会把字节这一面单独印成一行。分数可能一动不动，而到达模型的字节却多了整个文件那么多；出现这种情况时这一行会直接说明（`The score does not move; the bytes do.`）。

如果决定它的是 `.aiignore` 里的某一行，`Rule:` 会打印那一行，而不是力度。没被挡的路径会显示 `Verdict: not blocked`。未知路径会报错并以退出码 2 结束，不会悄悄说「没被挡」。加 `--json` 可以得到同样内容的结构化对象。

严格大于 64 KB 的 `.svg` 或 `.eps` 既不是普通源码文件，也不是二进制载荷：它是文本，模型会把它当文本读，而一份很大的导出文件就是一次很大的读取。从 0.9.3 起，`--explain` 会把它叫作文本格式的图片载荷（text-format image payload），说明它不计分，并点名从哪一档力度起会被体积上限挡住（`Held back from strength 4 (Strong) on, for its size (over 256.0 KB).`）。它不会为此建议规则，因为同样这两个扩展名也承载着所有手写的图标；要不要往 `.aiignore` 里写一行由你决定，而且写了也不会改变任何分数。`--json --explain` 里对应 `kind: "text-image"` 和一个 `textImage` 对象。

### 运行示例

[`examples/`](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/examples/README.md) 里有一个自包含的 `--explain` 演示。它会建一个临时仓库，用真实 CLI 跑两次——第一次没有 `.aiignore`，第二次加了一条规则——打印两个结论，然后删掉临时目录：

```bash
node examples/explain-blocked-path.js
# 或者
npm run example
```

不需要安装，也不联网；只用 Node.js 内置模块和本仓库的代码。第一个结论是 lockfile 被默认力度 3 挡住，第二个会点名 `.aiignore` 里的那一行。

### 写入 `.aiignore`

```bash
npx -y ai-context-doctor --write
```

`--write` 会把报告建议的规则追加到被扫描目录的 `.aiignore`。它只追加：你已有的注释和规则原样保留，连续跑两次第二次什么都不会加。文件不存在时会新建，并带两行说明性注释。从 0.9.1 起，如果文件里已有的规则已经拦住了某条建议匹配的全部文件（例如 `*.key` 之于 `server.key`、`tests/certs/` 之于 `client.pem`），或者其中某个文件被一条 `!` 规则有意放行，这条建议也不会追加；输出会按原因列出跳过了哪几条（每种原因最多列五个名字，其余只给数量，完整列表在 `--json` 的 `write.withheld` 里）。

`--write --dry-run` 只打印会加什么，不写文件。

它不会顺着符号链接写到别处，也拒绝把恰好叫 `.aiignore` 的目录替换掉。

原始健康分是基于文件名和大小的启发式判断，写规则不会改变它。`What reaches the model` 会应用被扫描目录里的 `.aiignore` 规则和当前力度，所以写规则可以改变 AI 实际看到的内容。这个文件也是写给你的助手、编辑器和同事看的。

### JSON 输出

```bash
npx -y ai-context-doctor ./some-repo --json
```

返回 `schemaVersion`、`repo`、`scannedFiles`、`scannedBytes`、`healthScore`、`status`、`noisePercent`、`usefulPercent`、`topNoise`、`scoreBreakdown`（健康分背后的计分项：`noise`、`binary`、`actionable`）、`scoreLost`、`effectiveScore`、`effectiveScoreWithoutRules`、`rulesChangeTheScore`、`suggestedRulesChangeTheScore`、`suggestedRulesPoints`、`actionableRules`、`effectiveBreakdown`、`effectiveLost`、`blockedBytes`、`blockedFiles`、`allowedBytes`、`allowedFiles`、`largestBytes`、`binaryBytes`、`size`、`largeFiles`、`unknownOutput`、`textImagePayloads`、`gitMetadata`、`blocked`、`blockedDetails`（别名 `blockedReasons`：逐文件一条，带 `rule`、`matchedRule`、`category`、`level`、`levelLabel`、`blockedBy`、`source`，因力度被挡时还有 `levelReason` / `limitBytes`）、`review`、`suggestedAiignore`、`suggestionEffects`（每条 `suggestedAiignore` 规则一项：它匹配多少文件、其中今天已拦住多少、仅靠力度就拦住多少、写入后会多拦住多少）、`tokenEstimate`，以及 `strength` / `strengthLabel`（这次评分用的力度，方便两次运行对比）。`size`、`largeFiles`、`unknownOutput` 和 `textImagePayloads` 只报告、不计分：`unknownOutput` 是构建目录下没有任何证据、说不清是不是产物的文件数；`textImagePayloads` 是严格大于 `overBytes` 且会到达模型的 `.svg` / `.eps` 文件（`files` 和 `bytes` 是总数，`list` 按体积从大到小）。默认力度 3 下，噪音类的建议规则通常不会改变分数——力度本身已经挡住了那些类别——而针对到达模型的二进制文件的规则会改变分数；命令行会直接说出是哪种情况，而不是暗示这个文件有用。触发扫描上限时还会带 `truncated: true`。

`blocked` 里每个路径标签都带 `rule`（匹配到的规则文本，力度挡住时为 `null`）、`category`、`level` / `levelLabel` 和 `blockedBy`（`rule` 或 `level`），`files` 再列出该标签下的每个文件。这样一条 `dist/app.js` 记录能直接回答「哪条规则、哪一类、哪一档力度」。

加上 `--write` 时会多一个 `write` 对象：`path`、`created`、`added`、`written`、`dryRun`；0.9.1 起还有 `withheld`，列出没有追加的建议和原因（`covered` 已被已有规则覆盖，`released` 被 `!` 规则放行）。

在一个没有 git 元数据的小仓库上——六个源码文件、一个 `package-lock.json`、一个 `dist/`（里面有产物 `app.min.js` 和一个普通脚本 `app.js`）、一个 `deploy.sh` 和一张 2 KB 的 logo——运行 `npx -y ai-context-doctor ./some-repo --json`，输出是：

```json
{
  "schemaVersion": 2,
  "repo": "some-repo",
  "scannedFiles": 12,
  "scannedBytes": 175438,
  "healthScore": 96,
  "status": "A little fixable noise found",
  "noisePercent": 3,
  "usefulPercent": 97,
  "topNoise": [{"path": "package-lock.json", "bytes": 2840, "reason": "lockfile"}, {"path": "dist/", "bytes": 2048, "reason": "generated build output"}],
  "scoreBreakdown": [{"id": "noise", "label": "context noise", "hint": "likely-unneeded text in the repository: generated output, lockfiles, logs, generated source", "weight": 60, "lost": 3.7, "points": 6.2, "share": 2.8, "bytes": 4888, "detail": [{"id": "large", "label": "large", "bytes": 2048, "share": 1.2}, {"id": "lockfile", "label": "lockfile", "bytes": 2840, "share": 1.6}]}, {"id": "binary", "label": "binary payloads", "hint": "bytes an LLM cannot read as text", "weight": 20, "lost": 0.4, "points": 1.9, "share": 1.2, "bytes": 2048, "detail": null}, {"id": "actionable", "label": "actionable rules", "hint": "noise a suggested rule would remove and the default strength does not already block", "weight": 15, "lost": 0, "points": 0, "share": 0, "bytes": 0, "detail": []}],
  "scoreLost": 4.1,
  "effectiveScore": 100,
  "effectiveScoreWithoutRules": 100,
  "rulesChangeTheScore": false,
  "suggestedRulesChangeTheScore": false,
  "suggestedRulesPoints": 0,
  "actionableRules": [],
  "effectiveBreakdown": [{"id": "noise", "label": "context noise", "hint": "likely-unneeded text in the repository: generated output, lockfiles, logs, generated source", "weight": 60, "lost": 0, "points": 0, "share": 0, "bytes": 0, "detail": []}, {"id": "binary", "label": "binary payloads", "hint": "bytes an LLM cannot read as text", "weight": 20, "lost": 0.4, "points": 2.2, "share": 1.2, "bytes": 2048, "detail": null}, {"id": "actionable", "label": "actionable rules", "hint": "noise a suggested rule would remove and the default strength does not already block", "weight": 15, "lost": 0, "points": 0, "share": 0, "bytes": 0, "detail": []}],
  "effectiveLost": 0.4,
  "blockedBytes": 4888,
  "blockedFiles": 2,
  "allowedBytes": 170550,
  "allowedFiles": 10,
  "largestBytes": 29700,
  "binaryBytes": 2048,
  "size": {"files": 12, "bytes": 175438, "largestBytes": 29700, "largestPercent": 16.9},
  "largeFiles": {"files": 0, "bytes": 0},
  "unknownOutput": {"files": 1, "bytes": 1024},
  "textImagePayloads": {"overBytes": 65536, "files": 0, "bytes": 0, "list": []},
  "gitMetadata": false,
  "blocked": [{"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "rule": null, "rules": [], "category": "lockfile", "categories": ["lockfile"], "level": 3, "levelLabel": "Balanced", "blockedBy": "level", "source": "level", "files": [{"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "category": "lockfile", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}]}, {"path": "dist/", "bytes": 2048, "reason": "generated build output", "rule": null, "rules": [], "category": "build", "categories": ["build"], "level": 3, "levelLabel": "Balanced", "blockedBy": "level", "source": "level", "files": [{"path": "dist/app.min.js", "bytes": 2048, "reason": "generated build output", "category": "build", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}]}],
  "blockedDetails": [{"path": "dist/app.min.js", "bytes": 2048, "reason": "generated build output", "category": "build", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}, {"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "category": "lockfile", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}],
  "blockedReasons": [{"path": "dist/app.min.js", "bytes": 2048, "reason": "generated build output", "category": "build", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}, {"path": "package-lock.json", "bytes": 2840, "reason": "lockfile", "category": "lockfile", "rule": null, "matchedRule": null, "blockedBy": "level", "source": "level", "level": 3, "levelLabel": "Balanced", "levelReason": "category"}],
  "review": [{"path": "deploy.sh", "reason": "deployment script"}],
  "suggestedAiignore": ["package-lock.json", "dist/app.min.js", "*.png"],
  "suggestionEffects": {"rules": [{"rule": "package-lock.json", "matchedFiles": 1, "blockedFiles": 1, "blockedByStrength": 1, "newlyBlockedFiles": 0, "newlyBlockedBytes": 0}, {"rule": "dist/app.min.js", "matchedFiles": 1, "blockedFiles": 1, "blockedByStrength": 1, "newlyBlockedFiles": 0, "newlyBlockedBytes": 0}, {"rule": "*.png", "matchedFiles": 1, "blockedFiles": 0, "blockedByStrength": 0, "newlyBlockedFiles": 1, "newlyBlockedBytes": 2048}], "newlyBlockedFiles": 1},
  "tokenEstimate": {"noise": {"min": 1131, "max": 1587}, "useful": {"min": 39479, "max": 55373}},
  "strength": 3,
  "strengthLabel": "Balanced"
}
```

`healthScore` 是 100 减去 `scoreBreakdown` 里的各项；`effectiveScore` 是套用力度和 `.aiignore` 之后的同一套算式。`dist/app.js` 就是 `unknownOutput` 里那一个文件：它在构建目录里，但没有任何证据说明它是不是产物，所以只列出来、不计分。`textImagePayloads` 在这里是空的：logo 是 PNG，属于二进制载荷，而且这个仓库里没有严格大于 64 KB 的 `.svg` 或 `.eps`。

如果传入的路径不是可读目录，`--json` 只会输出一个 JSON 对象（不会先打印横幅），并以退出码 1 结束，CI 可以直接解析失败原因：

```json
{
  "schemaVersion": 2,
  "error": "not-a-readable-directory",
  "message": "/path/you/passed is not a readable directory.",
  "target": "/path/you/passed"
}
```

## 在代码里调用

```js
const { scanRepository } = require('ai-context-doctor');

const report = scanRepository(process.cwd());
console.log(report.healthScore, report.topNoise);
```

`explainPath(root, relativePath, { rules, level })` 是 `--explain` 背后的判断函数，返回结论、决定规则、类别和分数影响，不打印任何内容。

`scanRepository(root, { maxFiles, maxBytes })` 是同步的，没有任何依赖。传上限可以低成本扫超大目录，此时报告会带 `truncated: true`。

## 在 MCP 客户端里用

同一份扫描也是一个 MCP server：agent 可以自己来要报告，不用你把终端输出贴进对话。`ai-context-doctor-mcp` 通过 stdio 启动，带两个只读工具（两者都带 `annotations.readOnlyHint: true` 注解）：

- `scan_repository` 返回健康分、每个扣分项扣了多少、被挡住的文件（按类别计数，最多列前 20 个）和建议的 `.aiignore` 规则。可选的 `strength` 取 1 到 5，和 CLI 从 `.aiignore.policy.json` 里读的是同一组力度；不传就按策略文件来。
- `explain_path` 解释单个文件，和 `--explain` 一样：它为什么被挡住，或者为什么放行。

它不写任何文件（没有 `--write`），不发网络请求，启动时指定的目录之外的路径一律拒绝。每份扫描结果都会说明分数是什么：按文件名、大小和 git 元数据做的静态估算，不是 agent 实际读取量的测量。

凡是能用 `command` + `args` 启动 server 的客户端都可以用。Claude Desktop 的 `claude_desktop_config.json`（Cursor 的 `mcp.json` 是同样的 `mcpServers` 结构）：

```json
{
  "mcpServers": {
    "ai-context-doctor": {
      "command": "npx",
      "args": ["-y", "ai-context-doctor-mcp", "--root", "/path/to/your/repo"]
    }
  }
}
```

VS Code 的 `mcp.json` 把每个 server 列在 `servers` 下面：

```json
{
  "servers": {
    "ai-context-doctor": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "ai-context-doctor-mcp", "--root", "/path/to/your/repo"]
    }
  }
}
```

传入的目录就是根目录：`path` 参数相对它解析，外面的路径会被拒绝。命令行里两种写法都行：`npx -y ai-context-doctor-mcp [directory]`，或者上面配置里的 `--root <directory>`。不传目录时，根目录是客户端恰好启动 server 的那个工作目录，不一定是你想查的仓库。0.10.x 仍用 `npx -y ai-context-doctor mcp [directory]`；0.11.0 起 `mcp` 子命令迁到新包，旧写法只会打印迁移说明。

server 和 CLI 共用同一个库，所以数字一致；server 的测试在 demo 仓库上对比了两边。server 本身用官方 SDK 客户端通过 stdio 跑过。上面三个应用的配置按各自文档的格式写，没有在这些应用里实际跑过。

核心库不再有运行时依赖；官方的 `@modelcontextprotocol/sdk` 由独立包 `ai-context-doctor-mcp` 携带。

## DeepSeek Harness 插件

[`dsh-aiignore`](https://www.npmjs.com/package/dsh-aiignore) 把同一套扫描封装成 Host 插件：会话打开工作区时，AI 会收到一条简短提示，说明哪些文件会浪费它的上下文；工作区干净时它什么都不说。

```bash
dsh plugin --profile web add dsh-aiignore
```

插件还会在右侧栏加一个 **AIignore** 标签（从输入框旁的文件夹按钮打开）。它一打开就是 **保护** 页：这次对话里有多少读取既是噪音、又已经被你的规则挡住，以及这些内容大约多少 tokens 从没有进入模型。优化之前它说的是实话版本——「2 次读取是噪音，仍然会进模型」——按钮因此有个可衡量的对象。下面只有一个主按钮「一键优化」：重新扫描、补上缺的规则、重新读取这次对话，并给出分数前后对比；没有可补的时候它会直说，而不是假装做了什么。紧挨着计数下面就是**力度阶梯**：五档，每档直接标出这个文件夹在这一档下的分数，所以在切换之前就能看到代价；点一档就生效，并当场重新评分。再下面一行是「再严格一档」，直接带上数字（「会多挡下 2 个文件，约 65k–81k tokens」）。**文件** 页按目录浏览工作区，并把三个标签的判断标准写在筛选器下面——噪音是构建产物、锁文件或日志，需留意是先看一眼再决定（环境文件、部署脚本、大数据文件），已在 .aiignore 是已经有规则挡住——接着列出扫描器还能补的规则，点一下就写入；**设置** 页放 `.aiignore` 的逐行清单（每行带 ×）、给 AI 的说明，以及折叠在底部的评分明细（噪音、二进制、建议规则），力度则指向保护页。面板跟随 Harness 的浅色与深色主题。

![右侧栏里的上下文标签](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/docs/assets/panel-protection-light.png)

插件用和命令行相同的证据做判断：在 git 仓库里，git 报告被忽略的 `dist/` 普通脚本会被挡下；没有 git 元数据时它不被挡，只列为「不确定」。插件的测试套件随 `npm test` 一起运行。

它声明了 `engines.dsh: ">=0.2.3-alpha.1"`（从这个预发布版起，web 服务器才只为 live Peer 准入路由）：Harness 会在安装前检查这个范围，不符合就拒绝安装，而不是加载一半；同时需要 Node.js 22 或更新版本，与命令行工具相同。在 [插件市场索引](https://raw.githubusercontent.com/WJDdidi-1/ai-context-doctor/main/market/index.json) 里它归在**上下文质量**分类下，带三个标签：*不联网*、*装好即用*、*在侧栏里*。没有侧栏服务时，同一个按钮会把面板打开成浮层卡片。源码、配置项与限制见 [`plugin/README.md`](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/plugin/README.md)。

## 什么算噪音

- **生成产物**：`dist/`、`build/`、`coverage/`、`.next/`、`.turbo/` 目录里的文件——但必须有证据。文件名是工具产出的（`.min.js`、`.d.ts`、`.map`、`.class`、`.pyc`、`lcov.info` 等），或者 git 报告它被忽略，才算生成产物。里面的手写源码永远不算；其余文件列为「不确定」，不计分。
- **生成的源码**：`generated/` 或 `__generated__/` 目录下的任何文件。判断时不读文件内容。
- **Lockfile**：一份清单里的 23 个名字，包括 `package-lock.json`、`pnpm-lock.yaml`、`yarn.lock`、`Cargo.lock`、`go.sum`、`Gemfile.lock`、`poetry.lock`、`uv.lock`、`composer.lock`、`Package.resolved`、`pubspec.lock`、`flake.lock`。
- **日志**：`*.log`
- **不算噪音**：超过 1 MB 的单个文件。它只被列为「被力度的体积上限挡住」，不扣分。
- **也不算噪音**：很大的 `.svg` 或 `.eps`。严格大于 64 KB 且会到达模型时，它被列为文本格式的图片载荷（`Text-format image payloads over 64 KB`），从不计分，也不会得到规则，因为同样的扩展名也承载着所有手写的图标。已被力度或规则挡住的文件不会重复列出；`generated/` 目录下的导出文件和其他文件一样，算生成产物。
- **需要检查**：不像源码也不像文档、但名字像凭证的文件（`.env*`、`secrets.env`、`credentials.json`、`*.pem`、`*.key`），以及部署脚本：名字的第一个词是 `deploy*`/`deployment*`，或者有一个词以 `deploy` 结尾（`prod-deploy.sh`；Kubernetes 的 `typha-deployment.yaml` 清单不算），扩展名是脚本类（`deploy.sh`、`deploy.py`）或配置类（`deploy.json`），或者没有扩展名（`bin/deploy`）。不是脚本的代码（`src/deployment.go`、`lib/deployer.ts`）和文档目录下的任何文件永远不算。`.env.example` 会被识别成模板，标记为通常可以分享。
- **不遍历**：`.git/`、`node_modules/`、`.venv/`、`venv/`、`__pycache__/`、`vendor/`

如果你发现 AI Context Doctor 应该理解的仓库噪音模式，可以提交一个 [context noise example issue](https://github.com/WJDdidi-1/ai-context-doctor/issues/new?template=context-noise-example.md)。

## 它不做什么

- 不调用任何 AI 服务，不需要 API key，不上传文件。
- 只有运行 `--write` 时才会改动仓库：它把建议的规则追加到 `.aiignore`；不带 `--write` 的扫描不会写任何文件。
- 不是 `gitignore` 检查器：它看的是「AI 会读到什么」，不是「git 跟踪什么」，所以被 git 忽略的文件照样会出现。从 0.9.0 起，git 的答案是判断 `build/`、`dist/`、`coverage/` 成员的一项证据。
- 不是密钥扫描器。`Review` 列表基于文件名，没有扩展名的 `id_rsa`、粘在 `config.js` 里的密钥都会漏掉。
- 不统计 token，也不解析代码。`--explain` 会打印一个 token 区间，但那是按文件字节数换算的估算，不是数出来的。分数是体积启发式：可以当真信号，不能当测量结果。
- 没有通用配置文件。当前力度存在被扫描目录的 `.aiignore.policy.json` 里；扫描上限只能通过 API 和 Harness 插件设置。

## 常见问题

**要上传东西吗？需要 API key 吗？**
不需要账号，也不需要 API key。扫描只读取目录项、文件大小和 `.aiignore` / `.aiignore.policy.json`，不读其他文件内容，不建立网络连接，也不保存任何东西。

```bash
npx -y ai-context-doctor .
```

**为什么这个文件被挡，或者没被挡？**
`--explain` 会打印结论、做决定的规则、类别、大小，以及放行它会付出多少分：

```bash
npx -y ai-context-doctor --explain package-lock.json
```

未知路径会报错并以退出码 2 结束，不会悄悄显示「没被挡」。详见[这个文件为什么被挡？](#这个文件为什么被挡)。

**会改动我的仓库吗？**
只有传 `--write` 才会。普通扫描不写任何文件。先看会加什么：

```bash
npx -y ai-context-doctor --write --dry-run
```

`--dry-run` 只配合 `--write` 使用，单独传会被拒绝。

**分数低会让 CI 失败吗？**
不会自己失败。扫描完成就返回 0，即使只有 43/100；退出码 1 表示 CLI 没能跑完扫描（选项错误或目录不可读），2 表示传给 `--explain` 的路径不在被扫描目录里。请用 `--json` 自己判断：

```bash
npx -y ai-context-doctor --json > context-report.json
```

然后在 CI 步骤里检查 `healthScore`、`status` 或 `blockedBytes`。

**写了建议规则，分数没变，是 bug 吗？**
不是。`healthScore` 是看文件名和大小的体积启发式，写 `.aiignore` 规则不会改变它。默认力度 3 下，力度本身已经挡住了噪音类别，所以对噪音规则 `suggestedRulesChangeTheScore` 是 `false`；针对到达模型的二进制文件的规则会让它变成 `true`。`--json` 会回答：在当前力度下写出这些建议，是否会改变实际到达模型的分数：

```bash
npx -y ai-context-doctor --json
```

**CLI 会阻止我的助手读这些文件吗？**
不会。CLI 只负责报告和建议，`--write` 会修改 `.aiignore`，但不会拦截读取。在 DeepSeek Harness 里，是由 [`dsh-aiignore`](https://www.npmjs.com/package/dsh-aiignore) 把规则应用到读取上——见 [DeepSeek Harness 插件](#deepseek-harness-插件)。

## 为什么建议 `.aiignore` 而不是 `.gitignore`

因为这是两个不同的问题。`dist/` 在大多数项目里都被 git 忽略了，但一个不看 git 规则的助手照样会去读它。这个工具报告的是「AI 会读进去多少字节」，跟 git 怎么想无关。

## 隐私

全部在本地运行。工具只读取目录项、文件大小、规则/策略文件（`.aiignore`、`.aiignore.policy.json`），以及文件夹位于 git 仓库内时 git 自己的跟踪/忽略清单（`git ls-files` 和 `git check-ignore` 只读 `.git/`，不写任何东西）；不读其他文件内容，不建立网络连接，不存储任何东西。唯一会发到外面的数据，是你用 npm 安装它时 npm 自己发的。

## 开发

```bash
git clone https://github.com/WJDdidi-1/ai-context-doctor.git
cd ai-context-doctor
npm test                       # 单元测试与 CLI 测试
node bin/ai-context-doctor.js ./demo-ai-context-noise-repo
```

`demo-ai-context-noise-repo/` 是一个故意做得很乱的仓库，随源码分发（不在 npm 包里），方便你直接试输出效果。

维护者：发布前看[发布 checklist](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/docs/release-checklist.md)。发布在 CI 里通过 npm trusted publishing 完成，推 `v*` tag 即触发，`prepublishOnly` 会先跑测试，坏包发不出去。

## 后续计划

- 未知参数给出明确报错，而不是当成目录名。
- 根据真实用户反馈改进噪音规则。
- 可选的 `--fix`：写出建议的忽略条目，但要你先看过 diff 再决定。

## 许可证

Apache-2.0 —— 见 [LICENSE](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/LICENSE)
与 [NOTICE](https://github.com/WJDdidi-1/ai-context-doctor/blob/main/NOTICE)。
早先的版本是 MIT，从 0.22.0 起改为 Apache-2.0。
