import json
import base64
import hashlib
import io
import threading
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

import platform_server


class ProjectApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = TemporaryDirectory()
        self.original_project_dir = platform_server.PROJECT_DIR
        platform_server.PROJECT_DIR = Path(self.temp_dir.name) / "projects"
        self.original_material_dir = platform_server.RESEARCH_MATERIAL_DIR
        platform_server.RESEARCH_MATERIAL_DIR = Path(self.temp_dir.name) / "materials"
        self.original_export_dir = platform_server.EXPORT_BUNDLE_DIR
        platform_server.EXPORT_BUNDLE_DIR = Path(self.temp_dir.name) / "exports"
        self.original_figure_dir = platform_server.FIGURE_DIR
        platform_server.FIGURE_DIR = Path(self.temp_dir.name) / "figures"
        self.original_workspace_dir = platform_server.TRIAL_WORKSPACE_DIR
        platform_server.TRIAL_WORKSPACE_DIR = Path(self.temp_dir.name) / "workspaces"
        self.original_trial_dir = platform_server.TRIAL_ARCHIVE_DIR
        platform_server.TRIAL_ARCHIVE_DIR = Path(self.temp_dir.name) / "trials"
        platform_server.TRIAL_ARCHIVE_DIR.mkdir()
        self.server = platform_server.ThreadingHTTPServer(
            ("127.0.0.1", 0), platform_server.PlatformRequestHandler
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        platform_server.PROJECT_DIR = self.original_project_dir
        platform_server.RESEARCH_MATERIAL_DIR = self.original_material_dir
        platform_server.EXPORT_BUNDLE_DIR = self.original_export_dir
        platform_server.FIGURE_DIR = self.original_figure_dir
        platform_server.TRIAL_WORKSPACE_DIR = self.original_workspace_dir
        platform_server.TRIAL_ARCHIVE_DIR = self.original_trial_dir
        self.temp_dir.cleanup()

    def request_json(self, path, payload=None):
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        request = Request(
            self.base_url + path,
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST" if data is not None else "GET",
        )
        with urlopen(request, timeout=3) as response:
            return response.status, json.loads(response.read().decode("utf-8"))

    def test_app_modules_are_not_reused_from_old_browser_cache(self):
        for path in ('/', '/app.js', '/workspace-model.mjs', '/styles.css'):
            with urlopen(self.base_url + path, timeout=3) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers.get('Cache-Control'), 'no-store')

    def test_figure_api_publishes_immutable_plot_preview_and_source_bundle(self):
        plot = b"%PDF-test-figure"
        preview = platform_server.PNG_SIGNATURE + b"preview"
        package = self.zip_bytes()
        rendered = {"data": plot, "png": preview, "bundle": package, "format": "pdf", "renderer": {"name": "Matplotlib", "version": "test"}, "points": 4}
        with patch('figure_export.render_figure', return_value=rendered) as render:
            status, saved = self.request_json('/api/render-figure', {"example": "snapshot"})
            self.assertEqual(status, 200)
            render.assert_called_once_with({"example": "snapshot"})
        self.assertEqual((platform_server.FIGURE_DIR / (hashlib.sha256(plot).hexdigest()+'.pdf')).read_bytes(), plot)
        for key, expected in (("downloadUrl", plot), ("imageUrl", preview), ("bundleUrl", package)):
            with urlopen(self.base_url + saved[key], timeout=3) as response:
                self.assertEqual(response.read(), expected)
                if key == "downloadUrl":
                    self.assertEqual(response.headers['Content-Type'], 'application/pdf')
                    self.assertIn('attachment', response.headers['Content-Disposition'])
                    self.assertEqual(response.headers['X-Content-Type-Options'], 'nosniff')
        target = next(platform_server.FIGURE_DIR.iterdir()); before = target.stat().st_mtime_ns
        with patch('figure_export.render_figure', return_value=rendered):
            self.request_json('/api/render-figure', {})
        self.assertEqual(target.stat().st_mtime_ns, before)

    def test_figure_api_rejects_large_input_invalid_snapshots_and_traversal(self):
        with self.assertRaises(HTTPError) as caught:
            self.request_json('/api/render-figure', {})
        self.assertEqual(caught.exception.code, 400)
        self.assertFalse(platform_server.FIGURE_DIR.exists())
        with patch('figure_export.MAX_REQUEST_BYTES', 4), self.assertRaises(HTTPError):
            self.request_json('/api/render-figure', {"oversize": True})
        for name in ('../secret.pdf', 'a'*64+'.html', 'a'*64+'.pdf/anything'):
            with self.assertRaises(HTTPError):
                self.request_json('/api/download-figure?name='+name)

    def test_figure_api_reports_unavailable_renderer_with_recovery_message(self):
        with patch('figure_export.render_figure', side_effect=RuntimeError('Install requirements-figures.txt')), self.assertRaises(HTTPError) as caught:
            self.request_json('/api/render-figure', {})
        self.assertEqual(caught.exception.code, 503)
        self.assertIn('requirements-figures.txt', caught.exception.read().decode())

    def upload_export(self, data, headers=None):
        request = Request(
            self.base_url + "/api/save-export", data=data, method="POST",
            headers={"Content-Type": "application/zip", **(headers or {})},
        )
        with urlopen(request, timeout=3) as response:
            return response.status, json.loads(response.read().decode("utf-8"))

    def zip_bytes(self, content=b"export data"):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("manifest.json", '{"archiveVersion": 2}')
            archive.writestr("../must-not-extract.txt", content)
        return buffer.getvalue()

    def test_export_zip_roundtrip_streams_attachment_without_extraction(self):
        data = self.zip_bytes(b"x" * (2 * 1024 * 1024 + 17))
        status, saved = self.upload_export(data)
        name = hashlib.sha256(data).hexdigest() + ".zip"
        self.assertEqual(status, 200)
        self.assertEqual(saved, {"ok": True, "name": name, "url": f"/api/download-export?name={name}"})
        with urlopen(self.base_url + saved["url"], timeout=3) as response:
            self.assertEqual(response.headers["Content-Type"], "application/zip")
            self.assertEqual(response.headers["Content-Disposition"], f'attachment; filename="{name}"')
            self.assertEqual(int(response.headers["Content-Length"]), len(data))
            self.assertEqual(response.read(), data)
        self.assertEqual(list(platform_server.EXPORT_BUNDLE_DIR.iterdir()), [platform_server.EXPORT_BUNDLE_DIR / name])
        self.assertFalse((Path(self.temp_dir.name) / "must-not-extract.txt").exists())

    def test_export_zip_duplicate_preserves_existing_bytes_and_timestamp(self):
        data = self.zip_bytes()
        _, first = self.upload_export(data)
        target = platform_server.EXPORT_BUNDLE_DIR / first["name"]
        before = target.stat().st_mtime_ns
        _, second = self.upload_export(data)
        self.assertEqual(first, second)
        self.assertEqual(target.read_bytes(), data)
        self.assertEqual(target.stat().st_mtime_ns, before)
        self.assertEqual(list(target.parent.glob(".pending-*")), [])

    def test_export_zip_rejects_nonzip_and_wrong_content_type(self):
        for data in [b"", b"PK", b"not zip data", b"PK\x05\x06empty archive"]:
            with self.subTest(data=data), self.assertRaises(HTTPError) as context:
                self.upload_export(data)
            self.assertEqual(context.exception.code, 400)
        with self.assertRaises(HTTPError) as context:
            self.upload_export(self.zip_bytes(), {"Content-Type": "application/json"})
        self.assertEqual(context.exception.code, 400)
        self.assertFalse(platform_server.EXPORT_BUNDLE_DIR.exists())

    def test_export_zip_rejects_traversal_invalid_names_and_absent_files(self):
        for name in ["..%2Foutside.zip", "..%5Coutside.zip", "a.zip", "A" * 64 + ".zip", "a" * 64 + ".png", "a" * 64 + ".zip%00", "a" * 64 + ".zip"]:
            with self.subTest(name=name), self.assertRaises(HTTPError) as context:
                self.request_json("/api/download-export?name=" + name)
            self.assertEqual(context.exception.code, 400)

    def test_export_zip_size_limit(self):
        self.assertEqual(platform_server.MAX_EXPORT_BYTES, 150 * 1024 * 1024)
        data = self.zip_bytes()
        with patch.object(platform_server, "MAX_EXPORT_BYTES", len(data)):
            self.assertEqual(self.upload_export(data)[0], 200)
            with self.assertRaises(HTTPError) as context:
                self.upload_export(data + b"x")
            self.assertEqual(context.exception.code, 400)
        with self.assertRaises(HTTPError) as context:
            self.upload_export(b"PK\x03\x04", {"Content-Length": str(150 * 1024 * 1024 + 1)})
        self.assertEqual(context.exception.code, 400)

    def test_export_zip_failed_publication_leaves_no_partial_file(self):
        with patch.object(platform_server.os, "link", side_effect=OSError("failed publish")):
            with self.assertRaises(HTTPError) as context:
                self.upload_export(self.zip_bytes())
            self.assertEqual(context.exception.code, 400)
        self.assertEqual(list(platform_server.EXPORT_BUNDLE_DIR.iterdir()), [])

    def test_project_round_trip(self):
        project = {
            "archiveType": "jingju-motion-research-project",
            "archiveVersion": 1,
            "id": "project-test",
            "title": "测试研究项目",
            "caseStudy": "测试案例",
            "batches": [],
        }
        status, saved = self.request_json("/api/save-project", project)
        self.assertEqual(status, 200)
        self.assertEqual(saved["filename"], "project-test.json")

        _, listing = self.request_json("/api/list-projects")
        self.assertEqual(listing["projects"][0]["title"], "测试研究项目")

        _, loaded = self.request_json("/api/load-project?name=project-test.json")
        self.assertEqual(loaded["payload"]["id"], "project-test")

    def workspace_payload(self):
        (platform_server.TRIAL_ARCHIVE_DIR / 'base.json').write_text('{"trial":{"id":"t","rows":[]}}', encoding='utf-8')
        return {'archiveType':'jingju-trial-workspace','archiveVersion':1,'trialId':'t','baseArchiveName':'base.json','processingVersions':[{'id':'v','settings':{'algorithmVersion':'kinematics-v3'}}],'activeProcessingVersionId':'v'}

    def test_workspace_round_trip_is_immutable_and_keeps_base_untouched(self):
        payload=self.workspace_payload()
        base=(platform_server.TRIAL_ARCHIVE_DIR/'base.json').read_bytes()
        _,saved=self.request_json('/api/save-trial-workspace',payload)
        _,loaded=self.request_json('/api/load-trial-workspace?name='+saved['filename'])
        self.assertEqual(loaded['payload'],payload)
        before=(platform_server.TRIAL_WORKSPACE_DIR/saved['filename']).stat().st_mtime_ns
        _,again=self.request_json('/api/save-trial-workspace',payload)
        self.assertEqual(again['filename'],saved['filename'])
        self.assertEqual((platform_server.TRIAL_WORKSPACE_DIR/saved['filename']).stat().st_mtime_ns,before)
        self.assertEqual((platform_server.TRIAL_ARCHIVE_DIR/'base.json').read_bytes(),base)

    def test_workspace_rejects_paths_embedded_frames_bad_versions_and_missing_base(self):
        payload=self.workspace_payload()
        for change in [{'baseArchiveName':'../base.json'},{'baseArchiveName':'..\\base.json'},{'baseArchiveName':'missing.json'},{'archiveVersion':True},{'activeProcessingVersionId':'missing'},{'rows':[]},{'videoAssociation':{'imageDataUrl':'data:'}},{'metadata':{'rows':[]}}]:
            with self.assertRaises(HTTPError) as context:
                self.request_json('/api/save-trial-workspace',{**payload,**change})
            self.assertEqual(context.exception.code,400)
        with self.assertRaises(HTTPError): self.request_json('/api/load-trial-workspace?name=..%2Fbase.json')
        oversized=Request(self.base_url+'/api/save-trial-workspace',data=b'{}',headers={'Content-Type':'application/json','Content-Length':str(5*1024*1024+1)},method='POST')
        with self.assertRaises(HTTPError): urlopen(oversized,timeout=3)
        platform_server.TRIAL_WORKSPACE_DIR.mkdir(exist_ok=True)
        (platform_server.TRIAL_WORKSPACE_DIR/'large.json').write_text('x'*(5*1024*1024+1))
        with self.assertRaises(HTTPError): self.request_json('/api/load-trial-workspace?name=large.json')

    def test_workspace_failed_publication_leaves_base_and_previous_snapshot_intact(self):
        payload=self.workspace_payload()
        _,saved=self.request_json('/api/save-trial-workspace',payload)
        previous=(platform_server.TRIAL_WORKSPACE_DIR/saved['filename']).read_bytes()
        with patch.object(platform_server.os,'link',side_effect=OSError('disk unavailable')):
            with self.assertRaises(HTTPError): self.request_json('/api/save-trial-workspace',{**payload,'reason':'new'})
        self.assertEqual((platform_server.TRIAL_WORKSPACE_DIR/saved['filename']).read_bytes(),previous)
        self.assertEqual(len(list(platform_server.TRIAL_WORKSPACE_DIR.iterdir())),1)

    def test_project_v3_is_a_new_file_and_retains_v1_v2(self):
        payload={'archiveType':'jingju-motion-research-project','archiveVersion':1,'id':'legacy','title':'旧项目'}
        _,v1=self.request_json('/api/save-project',payload)
        _,v2=self.request_json('/api/save-project',{**payload,'archiveVersion':2})
        _,v3=self.request_json('/api/save-project',{**payload,'archiveVersion':3,'capturePlan':[{'id':'p','status':'planned'}]})
        self.assertEqual(len({v1['filename'],v2['filename'],v3['filename']}),3)
        _,old=self.request_json('/api/load-project?name='+v1['filename'])
        self.assertEqual(old['payload']['archiveVersion'],1)

    def test_rejects_unsupported_project_type(self):
        with self.assertRaises(HTTPError) as context:
            self.request_json("/api/save-project", {"archiveType": "unexpected", "id": "bad"})
        self.assertEqual(context.exception.code, 400)

    def test_rejects_archive_path_traversal(self):
        with self.assertRaises(HTTPError) as context:
            self.request_json("/api/load-project?name=..%2Foutside.json")
        self.assertEqual(context.exception.code, 400)

    def test_v2_save_versions_preserve_v1_and_all_existing_files(self):
        project_dir = platform_server.PROJECT_DIR
        project_dir.mkdir()
        legacy = {"archiveType": "jingju-motion-research-project", "archiveVersion": 1, "id": "same", "title": "legacy"}
        legacy_bytes = json.dumps(legacy).encode("utf-8")
        (project_dir / "same.json").write_bytes(legacy_bytes)
        project = {
            **legacy, "archiveVersion": 2, "title": "new", "future": {"keep": True},
            "trialReferences": [{"id": "unloaded", "sourceFingerprint": None}],
            "thesisAssets": [{"imageUrl": "/api/research-image?name=hash.png"}],
        }
        _, first = self.request_json("/api/save-project", project)
        first_bytes = Path(first["path"]).read_bytes()
        _, second = self.request_json("/api/save-project", {**project, "title": "newer"})
        self.assertNotEqual(first["filename"], second["filename"])
        self.assertNotEqual(first["filename"], "same.json")
        self.assertEqual((project_dir / "same.json").read_bytes(), legacy_bytes)
        self.assertEqual(Path(first["path"]).read_bytes(), first_bytes)
        _, listing = self.request_json("/api/list-projects")
        self.assertEqual(len(listing["projects"]), 3)
        for name, expected in [("same.json", legacy), (first["filename"], project)]:
            _, loaded = self.request_json("/api/load-project?name=" + name)
            self.assertEqual(loaded["payload"], expected)

    def test_repeated_v1_save_is_also_non_destructive(self):
        project = {"archiveType": "jingju-motion-research-project", "archiveVersion": 1, "id": "v1"}
        _, first = self.request_json("/api/save-project", project)
        before = Path(first["path"]).read_bytes()
        _, second = self.request_json("/api/save-project", {**project, "title": "updated"})
        self.assertNotEqual(first["filename"], second["filename"])
        self.assertEqual(Path(first["path"]).read_bytes(), before)

    def test_concurrent_v2_saves_publish_independent_complete_versions(self):
        project = {"archiveType": "jingju-motion-research-project", "archiveVersion": 2, "id": "concurrent"}
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.request_json("/api/save-project", project), range(4)))
        self.assertTrue(all(status == 200 for status, _ in results))
        self.assertEqual(len({saved["filename"] for _, saved in results}), 4)
        for _, saved in results:
            self.assertEqual(json.loads(Path(saved["path"]).read_text(encoding="utf-8")), project)
        self.assertEqual(list(platform_server.PROJECT_DIR.glob(".pending-*")), [])

    def test_trial_and_comparison_saves_preserve_existing_archives(self):
        for variable, endpoint in [("TRIAL_ARCHIVE_DIR", "trial"), ("ARCHIVE_DIR", "comparison")]:
            directory = Path(self.temp_dir.name) / endpoint
            directory.mkdir()
            existing = directory / "old.json"
            existing.write_bytes(b"original archive")
            with patch.object(platform_server, variable, directory):
                _, first = self.request_json(f"/api/save-{endpoint}-archive", {"title": "same", "value": 1})
                _, second = self.request_json(f"/api/save-{endpoint}-archive", {"title": "same", "value": 2})
                self.assertNotEqual(first["filename"], second["filename"])
                self.assertEqual(json.loads(Path(first["path"]).read_text(encoding="utf-8"))["value"], 1)
                self.assertEqual(existing.read_bytes(), b"original archive")

    def test_exclusive_publication_preserves_existing_file_and_cleans_temporary(self):
        target = Path(self.temp_dir.name) / "existing.json"
        target.write_bytes(b"original")
        with self.assertRaises(FileExistsError):
            platform_server.publish_exclusive(target, b"replacement")
        self.assertEqual(target.read_bytes(), b"original")
        self.assertEqual(list(target.parent.glob(".pending-*")), [])
        absent = target.with_name("absent.json")
        with patch.object(platform_server.os, "link", side_effect=OSError("failed publish")):
            with self.assertRaises(OSError):
                platform_server.publish_exclusive(absent, b"partial")
        self.assertFalse(absent.exists())
        self.assertEqual(list(target.parent.glob(".pending-*")), [])

    def png_bytes(self):
        return base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=")

    def image_payload(self, data):
        return {"dataUrl": "data:image/png;base64," + base64.b64encode(data).decode("ascii")}

    def test_research_image_roundtrip_content_address_and_no_overwrite(self):
        data = self.png_bytes()
        _, saved = self.request_json("/api/save-research-image", self.image_payload(data))
        self.assertEqual(saved["name"], hashlib.sha256(data).hexdigest() + ".png")
        with urlopen(self.base_url + saved["url"]) as response:
            self.assertEqual(response.headers["Content-Type"], "image/png")
            self.assertEqual(response.read(), data)
        target = platform_server.RESEARCH_MATERIAL_DIR / saved["name"]
        original_mtime = target.stat().st_mtime_ns
        _, repeated = self.request_json("/api/save-research-image", self.image_payload(data))
        self.assertEqual(repeated, saved)
        self.assertEqual(target.stat().st_mtime_ns, original_mtime)
        self.assertEqual(target.read_bytes(), data)
        self.assertEqual(list(target.parent.glob(".pending-*")), [])

    def test_concurrent_image_upload_is_exclusive(self):
        payload = self.image_payload(self.png_bytes())
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.request_json("/api/save-research-image", payload), range(4)))
        self.assertTrue(all(status == 200 for status, _ in results))
        self.assertEqual(len({saved["name"] for _, saved in results}), 1)
        self.assertEqual(len(list(platform_server.RESEARCH_MATERIAL_DIR.iterdir())), 1)

    def test_research_image_rejects_traversal_signature_and_bad_encoding(self):
        for name in ["..%2Foutside.png", "..%5Coutside.png", "a.png", "A" * 64 + ".png", "a" * 64 + ".jpg"]:
            with self.subTest(name=name), self.assertRaises(HTTPError) as context:
                self.request_json("/api/research-image?name=" + name)
            self.assertEqual(context.exception.code, 400)
        for payload in [self.image_payload(b"not png"), {"dataUrl": "data:image/jpeg;base64,AAAA"}, {"dataUrl": "data:image/png;base64,%%%%"}]:
            with self.subTest(payload=payload), self.assertRaises(HTTPError) as context:
                self.request_json("/api/save-research-image", payload)
            self.assertEqual(context.exception.code, 400)
        self.assertFalse(platform_server.RESEARCH_MATERIAL_DIR.exists())

    def test_research_image_decoded_limit(self):
        with patch.object(platform_server, "MAX_RESEARCH_IMAGE_BYTES", 69):
            at_limit = platform_server.PNG_SIGNATURE + b"x" * 61
            self.assertEqual(self.request_json("/api/save-research-image", self.image_payload(at_limit))[0], 200)
            for data in [at_limit + b"x", at_limit + b"xx", at_limit + b"xxx"]:
                with self.assertRaises(HTTPError) as context:
                    self.request_json("/api/save-research-image", self.image_payload(data))
                self.assertEqual(context.exception.code, 400)
        oversized = platform_server.PNG_SIGNATURE + b"x" * platform_server.MAX_RESEARCH_IMAGE_BYTES
        with self.assertRaises(HTTPError) as context:
            self.request_json("/api/save-research-image", self.image_payload(oversized))
        self.assertEqual(context.exception.code, 400)


if __name__ == "__main__":
    unittest.main()
