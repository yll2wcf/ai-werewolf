#!/usr/bin/env python3
"""用 REST 开一局全 AI 对局（已启用的模型轮流分配到各座位）。
用法：python3 tools/start_game.py [--board quick6] [--speed 1] [--chars 150] [--seed xxx] [--only 模型id前缀]
                                  [--commentary 解说模型id] [--perspective god|public]"""
import argparse, json, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("--board", default="quick6")
ap.add_argument("--speed", type=float, default=1)
ap.add_argument("--chars", type=int, default=150)
ap.add_argument("--seed", default=None)
ap.add_argument("--only", default="")
ap.add_argument("--host", default="http://127.0.0.1:8787")
ap.add_argument("--commentary", default="", help="打开 AI 解说，值是解说员用的模型档案 id")
ap.add_argument("--perspective", default="god", choices=["god", "public"])
a = ap.parse_args()

def call(path, body=None):
    req = urllib.request.Request(a.host + path, json.dumps(body).encode() if body is not None else None,
                                 {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"HTTP {e.code}: {e.read().decode()[:400]}")

meta = call("/api/meta")
provs = [p for p in call("/api/providers") if p["enabled"] and p["id"].startswith(a.only)]
if not provs:
    raise SystemExit("没有已启用的模型档案")
board = next(b for b in meta["boards"] if b["id"] == a.board)
seats = []
for i in range(board["playerCount"]):
    ps, pv = meta["personas"][i], provs[i % len(provs)]
    seats.append({"seat": i + 1, "name": ps["name"], "personaId": ps["id"], "avatar": ps["avatar"], "voice": ps["voice"],
                  "brain": {"kind": "llm", "providerId": pv["id"]}, "modelLabel": pv["label"], "modelColor": pv.get("color")})
body = {"boardId": a.board, "seats": seats, "presentation": {"speed": a.speed, "speechMaxChars": a.chars}}
if a.commentary:
    body["presentation"]["commentary"] = {
        "enabled": True, "providerId": a.commentary, "perspective": a.perspective, "maxChars": 70,
        "voice": {"engine": "edge", "voiceId": "zh-CN-YunjianNeural", "rate": "+12%", "pitch": "+0Hz"}}
if a.seed:
    body["seed"] = a.seed
print(call("/api/games", body), [f'{s["seat"]}:{s["modelLabel"]}' for s in seats])
