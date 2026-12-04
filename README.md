# NativeAI · IELTS Lexis & Speaking Coach

雅思 Band 9.0 词库 + 跟读打卡 + **AI 智能批改**（BYOK · OpenRouter）。

> 纯静态前端，无需构建。AI 评分通过一个轻量 Cloudflare Worker 代理，
> **API Key 只存在服务端，前端和访客都拿不到。**

---

## 目录结构

```
.
├── index.html                    # 旧版页面（保留）
├── lexis-recorder.html           # 新版：修好图标 + AI 批改面板
├── fonts/
│   ├── material-symbols-outlined.woff2   # 自托管图标字体（不再依赖 Google Fonts）
│   └── outlined.css                      # @font-face + .material-symbols-outlined
├── worker/
│   ├── index.js                  # Cloudflare Worker：OpenRouter 代理 + 限流 + CORS
│   ├── package.json
│   └── wrangler.toml
├── mock_score_server.py          # 本地 mock API（无需真 key 即可调试前端）
└── DEPLOY-AI-SCORING.md          # 完整部署指南
```

---

## 快速开始

### 1. 本地预览（不需要 API Key）

```bash
python3 mock_score_server.py
# 打开 http://127.0.0.1:8900/lexis-recorder.html
```

点「示例」→「开始 AI 评分」，可以看到完整的评分卡渲染效果（假数据）。

### 2. 部署 AI 评分后端

```bash
cd worker
npm i -g wrangler
wrangler login
wrangler secret put OPENROUTER_KEY   # 粘贴 sk-or-v1-xxxx
wrangler deploy
```

得到一个地址：`https://nativeai-score.<你的子域>.workers.dev`

### 3. 配置页面

在 `lexis-recorder.html` 里改一行：

```js
window.NATIVEAI_SCORE_ENDPOINT = 'https://nativeai-score.<你的子域>.workers.dev/api/score';
```

### 4. 上传静态文件

把 `lexis-recorder.html` 和 `fonts/` 一起传到站点根目录，**保持相对路径不变**。

---

## 关于 BYOK

`BYOK`（Bring Your Own Key）不是一种评分能力，而是「**谁的 key 付钱**」的开关：

```
不用 BYOK：  你的网页 → 代理 → 平台自己的账号 → 平台收费
用了 BYOK：  你的网页 → 代理 → YOUR provider key → 你自己付费
```

本项目把 key 放在 Worker 的 Secret 里，因此：

- 浏览器里没有任何 key
- 别人即使扒源码也拿不到
- 随时可以换 provider / 换模型，前端零改动

支持的 provider 见 [OpenRouter 模型列表](https://openrouter.ai/models)。

---

## 评分维度

按雅思口语官方四项标准独立打分（0.5 分步进，0.0–9.0）：

| 维度 | 说明 |
|---|---|
| **Fluency & Coherence** | 流利度与连贯性 |
| **Lexical Resource** | 词汇资源 |
| **Grammatical Range & Accuracy** | 语法多样性与准确性 |
| **Pronunciation** | 发音（⚠️ 无音频，仅从文本估计） |

输出内容：

- 综合分 + 四项分数与评语
- 做得好的地方 / 需要提升
- **逐句升级**：引用你的原句 → Band 8-9 改写 + 中文理由
- Band 9 参考答法（英文范文）
- 下一步训练建议

### ⚠️ 发音评分的限制

当前没有语音识别（ASR），`Pronunciation` 只能从**文本**推断（易错音节、是否能产出该词）。
模型被强制要求标注这一点。要真正准确，建议接浏览器 `SpeechRecognition` 把录音转成文本，
再走同一条评分链路 —— 免费、零后端。

---

## 安全措施

| 措施 | 说明 |
|---|---|
| Key 存 Worker Secret | 不进前端、不进 git、不进任何静态文件 |
| 限流 10 次/分钟/IP | 防止刷爆额度 |
| CORS 白名单 | 设 `ALLOWED_ORIGIN` 后他人无法调用 |
| 文本长度上限 4000 | 防止超长输入烧 token |
| 仅允许 POST | 其他方法直接 405 |
| 错误脱敏 | 上游错误不含 key |

---

## 图标为什么是自托管的

Material Symbols 通过 **ligature（连字）** 工作：元素里写的是图标名字（`mic`、`play_arrow`），
字体把它渲染成图形。如果字体没加载成功，就会**原样显示英文单词**。

Google Fonts 在中国大陆网络经常不可达，导致图标全部退化成文本。
所以本项目把 `woff2` 放在 `fonts/` 自托管，并额外加了 inline SVG 兜底
（字体万一失败也不会露出英文单词）。

---

## License

个人项目，仅供学习使用。
