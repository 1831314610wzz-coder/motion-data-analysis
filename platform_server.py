from __future__ import annotations

import json
import base64
import hashlib
import mimetypes
import os
import re
import sys
import threading
import time
import tempfile
import uuid
import webbrowser
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse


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
TRIAL_ARCHIVE_DIR = runtime_root() / "trial_archives"
PROJECT_DIR = runtime_root() / "research_projects"
RESEARCH_MATERIAL_DIR = runtime_root() / "research_materials"
EXPORT_BUNDLE_DIR = runtime_root() / "export_bundles"
FIGURE_DIR = runtime_root() / "research_figures"
TRIAL_WORKSPACE_DIR = runtime_root() / "trial_workspaces"
MAX_EXPORT_BYTES = 150 * 1024 * 1024
ZIP_LOCAL_HEADER = b"PK\x03\x04"
MAX_RESEARCH_IMAGE_BYTES = 12 * 1024 * 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DATA_SOURCE_EXTENSIONS = {".fbx", ".csv", ".txt"}
ARCHIVE_FILE_EXTENSION = ".json"


def safe_filename(value: str) -> str:
    text = re.sub(r'[\\/:*?"<>|\s]+', "_", value or "未命名").strip("_")
    return text[:90] or "未命名"


def publish_exclusive(target: Path, data: bytes) -> None:
    """Publish complete bytes atomically; a pre-existing destination is never replaced."""
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".pending-", delete=False) as file:
            temporary = Path(file.name)
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.link(temporary, target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


class PlatformRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self) -> None:
        path = urlparse(self.path).path
        if path == '/' or (not path.startswith('/vendor/') and Path(path).suffix in {'.js', '.mjs', '.css', '.html'}):
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def write_json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json;charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def requested_path(self) -> Path:
        query = parse_qs(urlparse(self.path).query)
        raw = query.get("path", [""])[0].strip()
        if not raw:
            raise ValueError("missing path")
        return Path(raw).expanduser()

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/load-trial-workspace":
            self.load_archive(TRIAL_WORKSPACE_DIR)
            return
        if path == "/api/download-figure":
            self.download_figure()
            return
        if path == "/api/download-export":
            self.download_export()
            return
        if path == "/api/research-image":
            self.load_research_image()
            return
        if path == "/api/list-data-source":
            self.list_data_source()
            return
        if path == "/api/load-data-file":
            self.load_data_file()
            return
        if path == "/api/list-trial-archives":
            self.list_archives(TRIAL_ARCHIVE_DIR)
            return
        if path == "/api/list-comparison-archives":
            self.list_archives(ARCHIVE_DIR)
            return
        if path == "/api/load-trial-archive":
            self.load_archive(TRIAL_ARCHIVE_DIR)
            return
        if path == "/api/load-comparison-archive":
            self.load_archive(ARCHIVE_DIR)
            return
        if path == "/api/list-projects":
            self.list_projects()
            return
        if path == "/api/load-project":
            self.load_archive(PROJECT_DIR)
            return
        super().do_GET()

    def list_data_source(self) -> None:
        try:
            source_dir = self.requested_path()
            if not source_dir.exists():
                raise ValueError("path does not exist")
            if not source_dir.is_dir():
                raise ValueError("path is not a directory")

            files = []
            for item in sorted(source_dir.rglob("*")):
                if not item.is_file() or item.suffix.lower() not in DATA_SOURCE_EXTENSIONS:
                    continue
                sidecar = item.with_suffix(".json")
                stat = item.stat()
                files.append(
                    {
                        "name": item.name,
                        "path": str(item),
                        "group": str(item.parent.relative_to(source_dir)) if item.parent != source_dir else "",
                        "extension": item.suffix.lower().lstrip("."),
                        "size": stat.st_size,
                        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
                        "sidecarPath": str(sidecar) if sidecar.exists() else "",
                    }
                )

            self.write_json(
                200,
                {
                    "ok": True,
                    "path": str(source_dir),
                    "count": len(files),
                    "files": files,
                },
            )
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def load_data_file(self) -> None:
        headers_sent = False
        try:
            target = self.requested_path()
            if not target.exists():
                raise ValueError("file does not exist")
            if not target.is_file():
                raise ValueError("path is not a file")
            if target.suffix.lower() not in DATA_SOURCE_EXTENSIONS:
                raise ValueError("unsupported file type")

            content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            size = target.stat().st_size
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(size))
            self.end_headers()
            headers_sent = True
            with target.open("rb") as file:
                while True:
                    chunk = file.read(1024 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as error:
            if not headers_sent:
                self.write_json(400, {"ok": False, "error": str(error)})

    def archive_name(self) -> str:
        query = parse_qs(urlparse(self.path).query)
        raw = query.get("name", [""])[0].strip()
        if not raw:
            raise ValueError("missing archive name")
        name = Path(raw).name
        if name != raw:
            raise ValueError("invalid archive name")
        if not name.lower().endswith(ARCHIVE_FILE_EXTENSION):
            raise ValueError("unsupported archive type")
        return name

    def list_archives(self, archive_dir: Path) -> None:
        try:
            archive_dir.mkdir(exist_ok=True)
            files = []
            for item in sorted(
                archive_dir.glob(f"*{ARCHIVE_FILE_EXTENSION}"),
                key=lambda candidate: candidate.stat().st_mtime,
                reverse=True,
            ):
                stat = item.stat()
                files.append(
                    {
                        "name": item.name,
                        "path": str(item),
                        "size": stat.st_size,
                        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
                    }
                )

            self.write_json(
                200,
                {
                    "ok": True,
                    "count": len(files),
                    "files": files,
                },
            )
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def load_archive(self, archive_dir: Path) -> None:
        try:
            archive_dir.mkdir(exist_ok=True)
            name = self.archive_name()
            target = (archive_dir / name).resolve()
            if target.parent != archive_dir.resolve():
                raise ValueError("invalid archive path")
            if not target.exists():
                raise ValueError("archive does not exist")
            if archive_dir==TRIAL_WORKSPACE_DIR and target.stat().st_size>5*1024*1024:
                raise ValueError('workspace exceeds 5 MiB')
            payload = json.loads(target.read_text(encoding="utf-8-sig"))
            self.write_json(
                200,
                {
                    "ok": True,
                    "filename": name,
                    "path": str(target),
                    "payload": payload,
                },
            )
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/save-trial-workspace":
            self.save_trial_workspace()
            return
        if path == "/api/render-figure":
            self.render_figure()
            return
        if path == "/api/save-export":
            self.save_export()
            return
        if path == "/api/save-research-image":
            self.save_research_image()
            return
        if path == "/api/save-comparison-archive":
            self.save_json_archive(ARCHIVE_DIR, "对照档案", 20 * 1024 * 1024)
            return
        if path == "/api/save-trial-archive":
            self.save_json_archive(TRIAL_ARCHIVE_DIR, "当前数据档案", 100 * 1024 * 1024)
            return
        if path == "/api/save-project":
            self.save_project()
            return
        self.send_error(404, "Not Found")

    def render_figure(self) -> None:
        from figure_export import MAX_REQUEST_BYTES, render_figure
        try:
            if self.headers.get_content_type() != "application/json":
                raise ValueError("expected application/json")
            size = int(self.headers.get("Content-Length", "0"))
            if size <= 0 or size > MAX_REQUEST_BYTES:
                raise ValueError("figure request is empty or exceeds 32 MiB; select a shorter interval")
            payload = json.loads(self.rfile.read(size).decode("utf-8"))
            result = render_figure(payload)
            if len(result["bundle"]) > MAX_EXPORT_BYTES:
                raise ValueError("figure package exceeds 150 MiB; select a shorter interval")
            files = {}
            for key, directory, suffix in (("data", FIGURE_DIR, result["format"]),
                                           ("png", RESEARCH_MATERIAL_DIR, "png"),
                                           ("bundle", EXPORT_BUNDLE_DIR, "zip")):
                directory.mkdir(exist_ok=True)
                name = hashlib.sha256(result[key]).hexdigest() + "." + suffix
                try:
                    publish_exclusive(directory / name, result[key])
                except FileExistsError:
                    pass
                files[key] = name
            self.write_json(200, {"ok": True, "downloadUrl": f"/api/download-figure?name={files['data']}",
                                  "imageUrl": f"/api/research-image?name={files['png']}",
                                  "bundleUrl": f"/api/download-export?name={files['bundle']}",
                                  "renderer": result["renderer"], "points": result["points"]})
        except RuntimeError as error:
            self.write_json(503, {"ok": False, "error": str(error)})
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def download_figure(self) -> None:
        from figure_export import FORMATS
        try:
            name = parse_qs(urlparse(self.path).query).get("name", [""])[0]
            if not re.fullmatch(r"[0-9a-f]{64}\.(png|svg|pdf)", name):
                raise ValueError("invalid figure name")
            target = (FIGURE_DIR / name).resolve()
            if target.parent != FIGURE_DIR.resolve():
                raise ValueError("invalid figure path")
            file = target.open("rb")
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})
            return
        with file:
            try:
                self.send_response(200)
                self.send_header("Content-Type", FORMATS[target.suffix[1:]])
                self.send_header("Content-Disposition", f'attachment; filename="figure{target.suffix}"')
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Content-Length", str(os.fstat(file.fileno()).st_size))
                self.end_headers()
                while chunk := file.read(1024 * 1024):
                    self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError):
                return

    def list_projects(self) -> None:
        try:
            PROJECT_DIR.mkdir(exist_ok=True)
            projects = []
            for item in sorted(PROJECT_DIR.glob("*.json"), key=lambda candidate: candidate.stat().st_mtime, reverse=True):
                stat = item.stat()
                title = item.stem
                project_id = item.stem
                case_study = ""
                try:
                    payload = json.loads(item.read_text(encoding="utf-8-sig"))
                    title = payload.get("title", title)
                    project_id = payload.get("id", project_id)
                    case_study = payload.get("caseStudy", "")
                except (OSError, ValueError, TypeError):
                    pass
                projects.append(
                    {
                        "name": item.name,
                        "id": project_id,
                        "title": title,
                        "caseStudy": case_study,
                        "size": stat.st_size,
                        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
                    }
                )
            self.write_json(200, {"ok": True, "count": len(projects), "projects": projects})
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def save_project(self) -> None:
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size <= 0:
                raise ValueError("empty request body")
            if size > 5 * 1024 * 1024:
                raise ValueError("project manifest is too large")
            payload = json.loads(self.rfile.read(size).decode("utf-8-sig"))
            if payload.get("archiveType") != "jingju-motion-research-project":
                raise ValueError("unsupported project archive type")
            project_id = safe_filename(str(payload.get("id", "研究项目")))
            PROJECT_DIR.mkdir(exist_ok=True)
            version = payload.get("archiveVersion", 1)
            if type(version) is not int or version not in (1, 2, 3):
                raise ValueError("unsupported project archive version")
            target = (PROJECT_DIR / f"{project_id}.json").resolve()
            if version >= 2 or target.exists():
                target = PROJECT_DIR.resolve() / f"{project_id}_v{version}_{uuid.uuid4().hex}.json"
            if target.parent != PROJECT_DIR.resolve():
                raise ValueError("invalid project path")
            data = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
            try:
                publish_exclusive(target, data)
            except FileExistsError:
                target = PROJECT_DIR.resolve() / f"{project_id}_v{version}_{uuid.uuid4().hex}.json"
                publish_exclusive(target, data)
            self.write_json(
                200,
                {
                    "ok": True,
                    "filename": target.name,
                    "path": str(target),
                    "updatedAt": datetime.now().isoformat(timespec="seconds"),
                },
            )
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def save_trial_workspace(self) -> None:
        try:
            if self.headers.get_content_type() != 'application/json':
                raise ValueError('expected application/json')
            size=int(self.headers.get('Content-Length','0'))
            if size<=0 or size>5*1024*1024:
                raise ValueError('workspace must be between 1 byte and 5 MiB')
            payload=json.loads(self.rfile.read(size).decode('utf-8'))
            if payload.get('archiveType')!='jingju-trial-workspace' or type(payload.get('archiveVersion')) is not int or payload['archiveVersion']!=1:
                raise ValueError('unsupported trial workspace')
            name=payload.get('baseArchiveName','')
            if not isinstance(name,str) or '/' in name or '\\' in name or not name.endswith('.json'):
                raise ValueError('invalid base archive name')
            target=(TRIAL_ARCHIVE_DIR/name).resolve()
            if target.parent!=TRIAL_ARCHIVE_DIR.resolve() or not target.is_file():
                raise ValueError('base archive is missing')
            versions=payload.get('processingVersions')
            if not payload.get('trialId') or not isinstance(versions,list) or not any(isinstance(v,dict) and v.get('id')==payload.get('activeProcessingVersionId') for v in versions):
                raise ValueError('active processing version is missing')
            def check(value):
                if isinstance(value,dict):
                    if any(key in value for key in ('rows','timestamps','imageDataUrl')):
                        raise ValueError('workspace must not embed frame data or media')
                    for item in value.values(): check(item)
                elif isinstance(value,list):
                    for item in value: check(item)
            check(payload)
            TRIAL_WORKSPACE_DIR.mkdir(exist_ok=True)
            data=json.dumps(payload,ensure_ascii=False,allow_nan=False,indent=2).encode('utf-8')
            filename=hashlib.sha256(data).hexdigest()+'.json'
            try: publish_exclusive(TRIAL_WORKSPACE_DIR/filename,data)
            except FileExistsError: pass
            self.write_json(200,{'ok':True,'filename':filename})
        except Exception as error:
            self.write_json(400,{'ok':False,'error':str(error)})

    def save_json_archive(self, archive_dir: Path, default_title: str, max_size: int) -> None:
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size <= 0:
                raise ValueError("empty request body")
            if size > max_size:
                raise ValueError("archive is too large")

            raw = self.rfile.read(size).decode("utf-8-sig")
            payload = json.loads(raw)
            title = safe_filename(payload.get("title", default_title))
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            filename = f"{stamp}_{title}_{uuid.uuid4().hex}.json"
            archive_dir.mkdir(exist_ok=True)
            target = archive_dir / filename
            publish_exclusive(target, json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8"))

            self.write_json(
                200,
                {
                    "ok": True,
                    "filename": filename,
                    "path": str(target),
                },
            )
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def save_export(self) -> None:
        try:
            if self.headers.get_content_type() != "application/zip":
                raise ValueError("expected application/zip")
            size = int(self.headers.get("Content-Length", "0"))
            if size < len(ZIP_LOCAL_HEADER) or size > MAX_EXPORT_BYTES:
                raise ValueError("export is empty or exceeds 150 MiB")
            signature = self.rfile.read(len(ZIP_LOCAL_HEADER))
            if signature != ZIP_LOCAL_HEADER:
                raise ValueError("invalid ZIP local header")
            EXPORT_BUNDLE_DIR.mkdir(exist_ok=True)
            temporary = None
            try:
                digest = hashlib.sha256(signature)
                with tempfile.NamedTemporaryFile(dir=EXPORT_BUNDLE_DIR, prefix=".pending-", delete=False) as file:
                    temporary = Path(file.name)
                    file.write(signature)
                    remaining = size - len(signature)
                    while remaining:
                        chunk = self.rfile.read(min(1024 * 1024, remaining))
                        if not chunk:
                            raise ValueError("incomplete export upload")
                        file.write(chunk)
                        digest.update(chunk)
                        remaining -= len(chunk)
                    file.flush()
                    os.fsync(file.fileno())
                name = digest.hexdigest() + ".zip"
                try:
                    os.link(temporary, EXPORT_BUNDLE_DIR / name)
                except FileExistsError:
                    pass
            finally:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
            self.write_json(200, {"ok": True, "url": f"/api/download-export?name={name}", "name": name})
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def download_export(self) -> None:
        try:
            name = parse_qs(urlparse(self.path).query).get("name", [""])[0]
            if not re.fullmatch(r"[0-9a-f]{64}\.zip", name):
                raise ValueError("invalid export name")
            target = (EXPORT_BUNDLE_DIR / name).resolve()
            if target.parent != EXPORT_BUNDLE_DIR.resolve():
                raise ValueError("invalid export path")
            file = target.open("rb")
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})
            return
        with file:
            try:
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", f'attachment; filename="{name}"')
                self.send_header("Content-Length", str(os.fstat(file.fileno()).st_size))
                self.end_headers()
                while True:
                    chunk = file.read(1024 * 1024)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError):
                return

    def save_research_image(self) -> None:
        try:
            size = int(self.headers.get("Content-Length", "0"))
            max_encoded = 4 * ((MAX_RESEARCH_IMAGE_BYTES + 2) // 3)
            if size <= 0 or size > max_encoded + 1024:
                raise ValueError("image request is empty or too large")
            payload = json.loads(self.rfile.read(size).decode("utf-8"))
            data_url = payload.get("dataUrl", "")
            prefix = "data:image/png;base64,"
            if not isinstance(data_url, str) or not data_url.startswith(prefix):
                raise ValueError("expected PNG data URL")
            encoded = data_url[len(prefix):]
            if len(encoded) > max_encoded:
                raise ValueError("image exceeds 12 MB")
            data = base64.b64decode(encoded, validate=True)
            if len(data) > MAX_RESEARCH_IMAGE_BYTES:
                raise ValueError("image exceeds 12 MB")
            if not data.startswith(PNG_SIGNATURE):
                raise ValueError("invalid PNG signature")
            name = hashlib.sha256(data).hexdigest() + ".png"
            RESEARCH_MATERIAL_DIR.mkdir(exist_ok=True)
            try:
                publish_exclusive(RESEARCH_MATERIAL_DIR / name, data)
            except FileExistsError:
                pass
            self.write_json(200, {"ok": True, "name": name, "url": f"/api/research-image?name={name}"})
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})

    def load_research_image(self) -> None:
        try:
            name = parse_qs(urlparse(self.path).query).get("name", [""])[0]
            if not re.fullmatch(r"[0-9a-f]{64}\.png", name):
                raise ValueError("invalid image name")
            target = (RESEARCH_MATERIAL_DIR / name).resolve()
            if target.parent != RESEARCH_MATERIAL_DIR.resolve():
                raise ValueError("invalid image path")
            data = target.read_bytes()
        except Exception as error:
            self.write_json(400, {"ok": False, "error": str(error)})
            return
        self.send_response(200)
        self.send_header("Content-Type", "image/png")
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
    print(f"当前数据档案保存目录：{TRIAL_ARCHIVE_DIR}")
    print(f"研究项目保存目录：{PROJECT_DIR}")
    print("关闭此窗口即可停止平台服务。")
    server.serve_forever()


if __name__ == "__main__":
    main()
