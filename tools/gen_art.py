#!/usr/bin/env python3
"""按 art/manifest.json 批量生成美术资源（可断点续跑）。

接口：通过环境变量 IMAGE_API_BASE / IMAGE_API_KEY 指定 OpenAI 兼容的 /v1/images 接口
（可选 IMAGE_MODEL 指定生图模型名）。
原图存 art/raw/<id>.png，成品（缩放 + webp）存 apps/web/public/assets/<out>。

用法：
  .venv/bin/python tools/gen_art.py                 # 生成全部缺失的
  .venv/bin/python tools/gen_art.py --only bg/night,roles/seer --force
  .venv/bin/python tools/gen_art.py --convert-only  # 只从原图重新导出成品
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures as cf
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "art" / "raw"
OUT = ROOT / "apps" / "web" / "public" / "assets"
MODEL = os.environ.get("IMAGE_MODEL", "gpt-image-1")


def endpoint() -> tuple[str, str]:
    base, key = os.environ.get("IMAGE_API_BASE"), os.environ.get("IMAGE_API_KEY")
    if not base or not key:
        raise RuntimeError("请先设置环境变量 IMAGE_API_BASE 和 IMAGE_API_KEY（OpenAI 兼容的 /v1/images 接口）")
    return base.rstrip("/").removesuffix("/v1"), key


def curl(url: str, key: str, args: list[str], timeout: int = 900) -> dict:
    """用真正的 curl 发请求；密钥通过 stdin 的 curl 配置传入，不出现在进程参数里。"""
    with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as f:
        out = f.name
    try:
        cmd = ["curl", "-sS", "-m", str(timeout), "-K", "-", url, "-o", out, "-w", "%{http_code}", *args]
        p = subprocess.run(cmd, input=f'header = "Authorization: Bearer {key}"\n', capture_output=True, text=True)
        code = p.stdout.strip()[-3:]
        body = Path(out).read_text(errors="replace") if Path(out).exists() else ""
        if p.returncode != 0 or code != "200":
            raise RuntimeError(f"HTTP {code or '???'} {p.stderr.strip()[:120]} {body[:240]}")
        return json.loads(body)
    finally:
        Path(out).unlink(missing_ok=True)


def generate(item: dict, style: str) -> bytes:
    base, key = endpoint()
    prompt = item["prompt"] if item.get("nostyle") else f'{item["prompt"]}\n\nArt style: {style}'
    ref = item.get("ref")
    if ref:
        args = ["--form-string", f"model={MODEL}", "--form-string", f"prompt={prompt}",
                "--form-string", f'size={item["size"]}', "--form-string", f'quality={item["quality"]}',
                "--form-string", "n=1", "-F", f"image[]=@{RAW / (ref + '.png')};type=image/png"]
        data = curl(f"{base}/v1/images/edits", key, args)
    else:
        body = {"model": MODEL, "prompt": prompt, "size": item["size"], "quality": item["quality"], "n": 1}
        if item.get("transparent"):
            body |= {"background": "transparent", "output_format": "png"}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(body, f)
        try:
            data = curl(f"{base}/v1/images/generations", key,
                        ["-H", "Content-Type: application/json", "--data", f"@{f.name}"])
        finally:
            Path(f.name).unlink(missing_ok=True)
    d = data["data"][0]
    if "b64_json" in d:
        return base64.b64decode(d["b64_json"])
    return subprocess.run(["curl", "-sS", "-m", "300", d["url"]], capture_output=True, check=True).stdout


def export(item: dict) -> None:
    src = Image.open(RAW / f'{item["id"]}.png')
    w = item.get("w") or src.width
    if src.width != w:
        src = src.resize((w, round(src.height * w / src.width)), Image.LANCZOS)
    dst = OUT / item["out"]
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.suffix == ".png":
        src.save(dst, "PNG", optimize=True)
    else:
        src.convert("RGB").save(dst, "WEBP", quality=88, method=6)


def work(item: dict, style: str, force: bool) -> str:
    raw = RAW / f'{item["id"]}.png'
    if raw.exists() and not force:
        export(item)
        return f'= {item["id"]}（已有原图，仅重新导出）'
    raw.parent.mkdir(parents=True, exist_ok=True)
    t, last = time.time(), ""
    for attempt in range(1, 4):
        try:
            raw.write_bytes(generate(item, style))
            export(item)
            return f'✓ {item["id"]}  {time.time() - t:.0f}s'
        except Exception as e:  # noqa: BLE001
            last = str(e)[:300]
            if item.get("transparent") and "background" in last:
                item = {**item, "transparent": False}
            time.sleep(6 * attempt)
    return f'✗ {item["id"]}  失败：{last}'


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--convert-only", action="store_true")
    ap.add_argument("--jobs", type=int, default=3)
    a = ap.parse_args()
    m = json.loads((ROOT / "art" / "manifest.json").read_text(encoding="utf-8"))
    items = m["items"]
    if a.only:
        want = set(a.only.split(","))
        items = [i for i in items if i["id"] in want]
    if a.convert_only:
        for i in items:
            if (RAW / f'{i["id"]}.png').exists():
                export(i)
                print("=", i["id"])
        return
    first = [i for i in items if not i.get("ref")]
    second = [i for i in items if i.get("ref")]
    failed = 0
    for batch in (first, second):
        with cf.ThreadPoolExecutor(a.jobs) as ex:
            for line in ex.map(lambda i: work(i, m["style"], a.force), batch):
                print(line, flush=True)
                failed += line.startswith("✗")
    print(f"完成：{len(items) - failed}/{len(items)}", flush=True)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
