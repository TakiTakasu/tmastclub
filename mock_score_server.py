#!/usr/bin/env python3
"""本地 mock 评分服务 —— 用于在没有 OpenRouter key 的情况下验证前端链路。

用法:
    python3 mock_score_server.py           # 起在 127.0.0.1:8900
    然后浏览器打开 http://127.0.0.1:8900/lexis-recorder.html

它同时提供静态文件 + /api/score 接口，返回结构化的假评分，
用来验证：请求发出 → 渲染评分卡 → 各字段显示 是否都正确。
"""
import json
import os
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))

MOCK_RESULT = {
    "overall": 6.0,
    "criteria": {
        "fluency_coherence": {
            "band": 6.0,
            "note": "能围绕观点展开并给出例子，但句子之间多用 because/so 直接连接，缺少让步与对比等衔接手段，整体呈线性推进。"
        },
        "lexical_resource": {
            "band": 5.5,
            "note": "词汇以高频基础词为主（simple work / creative work / very fast），重复度较高，缺少主题相关的学术搭配，如 displacement、cognitive capital。"
        },
        "grammatical_range": {
            "band": 6.0,
            "note": "能使用 because 引导的原因状语从句，但时态与主谓一致有明显失误（AI help doctors / doctor still talk），复杂句式尝试有限。"
        },
        "pronunciation": {
            "band": 6.0,
            "note": "仅从文本推断：creative、hospital 等词的中重度音节易错；无音频，实际发音可能与此估计存在偏差，建议录音后人工复核。"
        }
    },
    "strengths": [
        "观点明确，第一句就给出了立场（AI 不会让人失业），没有跑题。",
        "使用了 For example 引出具体场景（医院看 CT），举例意识是 Band 6 的关键得分点。",
        "结尾有总结句（AI is a tool, not replace people），结构完整。"
    ],
    "weaknesses": [
        "论述单向：只讲 AI 的好处，没有承认对方论点（如低技能岗位确实受冲击），缺少辩证纵深。",
        "语法准确性不足：主谓一致与冠词错误在短文本中出现了 3 处，会直接压低 GRA。",
        "词汇停留在 Band 5-6 水平，缺少能体现学术思辨的搭配。"
    ],
    "upgrades": [
        {
            "original": "AI will not make people lose their jobs",
            "better": "AI is unlikely to cause universal unemployment",
            "why": "unlikely to 比 will not 更符合学术论述的谨慎语气，universal 限定范围避免绝对化。"
        },
        {
            "original": "robots can do simple work, so people can do more creative work",
            "better": "routine tasks are being automated, which shifts human capital toward creative and interpersonal domains",
            "why": "用 which 引导的非限制性定语从句替代 so 的口语化连接，同时 routine tasks 是高分主题词。"
        },
        {
            "original": "AI help doctors read CT pictures very fast",
            "better": "automated imaging systems expedite routine diagnostics",
            "why": "expedite 比 do...very fast 更精准；routine diagnostics 是医疗 AI 的标准学术表达。"
        }
    ],
    "band9_sample": "It is improbable that AI will cause universal unemployment; rather, it will trigger a polarization of professional skills. Because neural networks excel at iterative algorithmic tasks, human capital shifts toward empathy, ethical judgment, and complex synthesis. In radiological diagnostics, automated imaging expedites routine detection, allowing practitioners to pivot toward personalized counseling. Hence employment is not annihilated, but fundamentally reconstituted.",
    "next_step": "下次练习时，强制自己加入一句让步（Admittedly, ...）再反驳，这是从 Band 6 到 Band 7 最省力的一步。"
}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_POST(self):
        if self.path.rstrip("/") not in ("/api/score", ""):
            self.send_response(404)
            self._cors()
            self.end_headers()
            return

        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw or b"{}")
        except json.JSONDecodeError:
            body = {}

        transcript = (body.get("transcript") or "").strip()
        if not transcript:
            payload = {"ok": False, "error": "transcript 不能为空"}
            code = 400
        elif len(transcript) < 15:
            payload = {"ok": False, "error": "文本太短，至少 15 个字符"}
            code = 400
        else:
            payload = {
                "ok": True,
                "model": "mock/ielts-examiner",
                "usage": {"prompt_tokens": 512, "completion_tokens": 688, "total_tokens": 1200},
                "result": MOCK_RESULT,
            }
            code = 200

        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._cors()
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        # 只打 API 请求，静态文件太吵
        if "/api/" in (args[0] if args else ""):
            print("[mock] " + fmt % args)


if __name__ == "__main__":
    port = 8900
    print(f"Mock scoring server → http://127.0.0.1:{port}/lexis-recorder.html")
    print(f"API endpoint         → http://127.0.0.1:{port}/api/score")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
