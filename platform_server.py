from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
import webbrowser
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse


HOST = "127.0.0.1"
PORT = 8790


def asset_root() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent


def runtime_root() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


ROOT = asset_root()
ARCHIVE_DIR = runtime_root() / "comparison_archives"


def safe_filename(value: str) -> str:
    text = re.sub(r'[\\/:*?"<>|\s]+', "_", value or "未命名").strip("_")
    return text[:90] or "未命名"


class PlatformRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path != "/api/save-comparison-archive":
            self.send_error(404, "Not Found")
            return

        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size <= 0:
                raise ValueError("empty request body")
            if size > 20 * 1024 * 1024:
                raise ValueError("archive is too large")

            raw = self.rfile.read(size).decode("utf-8-sig")
            payload = json.loads(raw)
            title = safe_filename(payload.get("title", "对照档案"))
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            filename = f"{stamp}_{title}.json"
            ARCHIVE_DIR.mkdir(exist_ok=True)
            target = ARCHIVE_DIR / filename
            target.write_text(
                json.dumps(payload, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )

            response = {
                "ok": True,
                "filename": filename,
                "path": str(target),
            }
            data = json.dumps(response, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json;charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as error:
            data = json.dumps(
                {"ok": False, "error": str(error)},
                ensure_ascii=False,
            ).encode("utf-8")
            self.send_response(400)
            self.send_header("Content-Type", "application/json;charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)


def open_browser_later(url: str) -> None:
    time.sleep(0.8)
    webbrowser.open(url)


def main() -> None:
    url = f"http://{HOST}:{PORT}"
    try:
        server = ThreadingHTTPServer((HOST, PORT), PlatformRequestHandler)
    except OSError as error:
        if getattr(error, "winerror", None) == 10048:
            print(f"平台服务已经在运行，正在打开浏览器：{url}")
            webbrowser.open(url)
            return
        raise

    if os.environ.get("JINGJU_PLATFORM_NO_BROWSER") != "1":
        threading.Thread(target=open_browser_later, args=(url,), daemon=True).start()

    print(f"京剧动作捕捉分析平台服务已启动：{url}")
    print(f"对照档案保存目录：{ARCHIVE_DIR}")
    print("关闭此窗口即可停止平台服务。")
    server.serve_forever()


if __name__ == "__main__":
    main()
