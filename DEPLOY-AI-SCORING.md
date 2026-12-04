# AI 智能批改接入指南

> 目标：给 `lexis-recorder.html` 的跟读区加上「AI 按雅思四项标准打分 + 逐句改写建议」的能力，
> **API Key 只存在服务端**，浏览器和访客都拿不到。

---

## 0. 先说清楚：BYOK skill 到底扮演什么角色

你截图里的 `deepread-byok` skill 是 DeepRead 的**企业版配置指引**，它解决的问题是：

```
不用 BYOK：  你的网页 → DeepRead API → LLM 调用走 DeepRead 的账号（DeepRead 收费）
用了 BYOK：  你的网页 → DeepRead API → LLM 调用走 YOUR provider key（你自己付费）
```

**关键点：BYOK 不是"评分能力"，它是"谁的 key 付钱"的一个开关。**
而且 BYOK 绑定的是 DeepRead 的**文档处理** API（OCR / PDF 表单 / PII 脱敏），
跟你的雅思评分场景不是同一条链路。

所以本方案的落地方式是**直接用同一套 BYOK 思路**：

| BYOK 的思想 | 本方案的落地 |
|---|---|
| key 存在服务端，不进前端 | key 存在 Cloudflare Worker 的 Secret 里 |
| 调用 LLM 走自己的 provider 账号 | OpenRouter（一个 key 通吃 GPT/Claude/Gemini） |
| 同一套 API，一个开关切换 | `ALLOWED_ORIGIN` / `MODEL` 环境变量随时切 |

> 如果你**确实**想用 DeepRead 那套（让评分走 DeepRead 的 key），需要 DeepRead 企业版账号，
> 而且要确认 DeepRead 是否提供"纯文本评分"端点 —— 从公开的 SKILL.md 看，它的端点是
> `/v1/process`（上传文档 → 结构化抽取），并不适合直接做口语评分。所以本方案选了更直接的 OpenRouter。

---

## 1. 架构

```
浏览器 (tmast.club/lexis-recorder.html)
   │  POST { transcript, question, part, topic }
   │  ⚠️ 这里没有任何 key
   ▼
Cloudflare Worker  (api.deepread-style proxy)
   │  注入 Authorization: Bearer $OPENROUTER_KEY
   │  限流 10 次/分钟/IP
   ▼
OpenRouter  →  openai/gpt-4o-mini （可换成 claude/gemini）
   │  返回严格 JSON
   ▼
浏览器渲染评分卡（四项分数 / 优点 / 短板 / 逐句升级 / Band9 范文 / 下一步）
```

**为什么用 Cloudflare Workers**：你的 `tmast.club` 是 `Server: Microsoft-IIS/8.5` + 腾讯云 CDN，
只能托管静态文件，跑不了 Node。而 Workers 免费、免服务器、国内可直连、5 分钟能部署完。

---

## 2. 部署 Worker（5 分钟）

```bash
# 1. 装 wrangler 并登录
npm i -g wrangler
wrangler login

# 2. 进目录建 Worker（TypeScript 选 No，框架选 None）
cd worker
wrangler init nativeai-score --type javascript

# 3. 用本目录的 index.js 覆盖生成的文件
#    （Windows: copy /Y index.js src\index.js）

# 4. 把 OpenRouter key 存进 secret（不会进 git，也不会暴露给前端）
wrangler secret put OPENROUTER_KEY
#    粘贴你的 sk-or-v1-xxxxxxx

# 5. 可选：限制只允许你的站点调用
#    在 wrangler.toml 里取消注释：
#    ALLOWED_ORIGIN = "https://tmast.club"

# 6. 部署
wrangler deploy
```

部署完会得到一个地址，例如：
```
https://nativeai-score.yourname.workers.dev
```

### 验证 Worker

```bash
curl -X POST https://nativeai-score.yourname.workers.dev/api/score \
  -H "Content-Type: application/json" \
  -d '{"transcript":"I think AI will not make people lose their jobs because robots do simple work.","question":"Will AI make people lose their jobs?","part":"3"}'
```

正常会返回：
```json
{
  "ok": true,
  "model": "openai/gpt-4o-mini",
  "usage": { "total_tokens": 812 },
  "result": {
    "overall": 6.0,
    "criteria": { "fluency_coherence": {...}, "lexical_resource": {...},
                  "grammatical_range": {...}, "pronunciation": {...} },
    "strengths": [...], "weaknesses": [...], "upgrades": [...],
    "band9_sample": "...", "next_step": "..."
  }
}
```

---

## 3. 页面接入（已改好，只剩一行配置）

打开 `lexis-recorder.html`，找到这段：

```js
window.NATIVEAI_SCORE_ENDPOINT = window.NATIVEAI_SCORE_ENDPOINT || '/api/score';
```

改成你的 Worker 地址：

```js
window.NATIVEAI_SCORE_ENDPOINT = 'https://nativeai-score.yourname.workers.dev/api/score';
```

### 上传清单

```
tmast.club/
├── lexis-recorder.html          ← 新版（含 AI 面板 + 自托管字体）
└── fonts/
    ├── material-symbols-outlined.woff2
    └── outlined.css
```

> `fonts/` 目录和 html 的**相对路径必须保持**，否则图标会再次变回英文单词。

---

## 4. 换模型

改 `worker/wrangler.toml`：

```toml
[vars]
MODEL = "anthropic/claude-sonnet-4"     # 或
MODEL = "google/gemini-2.5-flash"       # 或
MODEL = "openai/gpt-4o"
```

然后 `wrangler deploy`。

OpenRouter 上的模型名格式是 `厂商/模型名`，去 openrouter.ai/models 查当前可用列表。

**成本参考**（gpt-4o-mini，约 1200 tokens/次）：单次评分约 ¥0.001–0.002。
换 claude-sonnet 会贵 10 倍以上，但打分细腻度更好。

---

## 5. 已做的安全措施

| 措施 | 说明 |
|---|---|
| Key 存 Worker Secret | 不进前端、不进 git、不进任何静态文件 |
| 限流 10 次/分钟/IP | 内存态，防止刷爆额度 |
| CORS 白名单 | `ALLOWED_ORIGIN` 设成 `https://tmast.club` 后别人无法调用你的 Worker |
| 文本长度上限 4000 | 防止超长输入烧 token |
| 方法限制 POST | 其他方法直接 405 |
| 错误信息脱敏 | 上游错误只回传状态和截断信息，不含 key |

---

## 6. 本地调试（不需要真 key）

`mock_score_server.py` 提供一个假评分 API，用来验证前端渲染：

```bash
python3 mock_score_server.py
# 浏览器打开 http://127.0.0.1:8900/lexis-recorder.html
```

它会返回结构完全一致的假数据，四项分数、优点/短板、逐句升级、Band 9 范文都是真实格式，
点「示例」按钮即可看到完整渲染效果。

---

## 7. 关于「发音」这一项的重要限制

现在没有做语音识别，所以 **Pronunciation 只能从文本推断**，prompt 里已明确要求模型标注这一点。
如果你希望发音评分真正准确，后续需要加 ASR（语音转文字）：

- **浏览器内 Web Speech API** —— 免费、零后端，但识别质量依浏览器而定，且 Chrome 需要联网
- **服务端 ASR**（Whisper / 阿里云 / 讯飞）—— 准确，但要把录音上传，多一次成本

推荐路径：先用浏览器 `SpeechRecognition` 把录音转成文本，再喂给现有的评分链路，
这样一次请求就同时解决"文本评分"和"发音评估"两个问题。

---

## 8. 下一步可以做的增强

1. **自动填充**：用 Web Speech API 把刚才录的音自动转成文字填进输入框
2. **Part 3 对话陪练**：让 AI 扮演考官追问，做多轮对话
3. **历史记录**：存 localStorage，看分数进步曲线
4. **词库联动**：把 `upgrades` 里的高分表达自动收进「Lexis Bank」词库
