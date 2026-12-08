import copy
import csv
import io
import json
import math
import unittest
import warnings
import zipfile
from unittest.mock import patch
from xml.etree import ElementTree

import figure_export


def fixture(kind="png"):
    return {"schemaVersion": 1, "format": kind, "title": "足部垂直位置",
            "provenance": {"project": {"id": "project", "title": "研究项目"}, "batch": {"id": "batch"},
                           "preview": False, "comparison": {"label": "仅可作探索性查看"},
                           "records": [{"id": "capture", "name": "采集数据", "versionId": "v1", "versionLabel": "R1",
                                        "sourceFingerprint": None, "parameters": {"unit": "mm", "smoothing": 1}}]},
            "charts": [{"key": "height", "title": "足部垂直位置", "unit": "mm", "xUnit": "s", "range": [.5, 2.5],
                        "series": [{"label": "A · 左脚", "color": "#2c625b", "x": [0, 1, 2, 3], "y": [0, None, 20, 40],
                                    "sourceTime": [0, 1, 2, 3], "sourceRows": [1, 2, 3, 4]}]}]}


class FigureValidationTests(unittest.TestCase):
    def test_valid_snapshot_and_csv_keep_missing_zero_source_rows_and_all_samples(self):
        payload = fixture()
        before = copy.deepcopy(payload)
        self.assertEqual(figure_export.validate_figure(payload), payload)
        rows = list(csv.DictReader(io.StringIO(figure_export.figure_csv(payload).decode("utf-8-sig"))))
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[0]["value"], "0")
        self.assertEqual(rows[1]["value"], "")
        self.assertEqual(rows[3]["sourceRow"], "4")
        self.assertEqual(payload, before)

    def test_rejects_bad_formats_schema_preview_provenance_and_ranges(self):
        for field, value in (("schemaVersion", True), ("format", "html"), ("provenance", {}), ("charts", [])):
            payload = fixture(); payload[field] = value
            with self.assertRaises(ValueError):
                figure_export.validate_figure(payload)
        payload = fixture(); payload["provenance"]["preview"] = True
        with self.assertRaises(ValueError):
            figure_export.validate_figure(payload)
        for value in ([3, 1], [None, 2], [1, 1], [1], "0,1"):
            payload = fixture(); payload["charts"][0]["range"] = value
            with self.assertRaises(ValueError):
                figure_export.validate_figure(payload)

    def test_rejects_nonfinite_strings_bools_unmatched_arrays_colors_and_source_rows(self):
        for value in (math.nan, math.inf, "1", True):
            payload = fixture(); payload["charts"][0]["series"][0]["y"][0] = value
            with self.assertRaises(ValueError):
                figure_export.validate_figure(payload)
        for field, value in (("x", [1]), ("sourceTime", []), ("sourceRows", [1, 2, 0, 4]), ("color", "url(file:///secret)"), ("dash", [-1])):
            payload = fixture(); payload["charts"][0]["series"][0][field] = value
            with self.assertRaises(ValueError):
                figure_export.validate_figure(payload)

    def test_enforces_point_limit_and_rejects_all_missing_values(self):
        with patch.object(figure_export, "MAX_POINTS", 3), self.assertRaises(ValueError):
            figure_export.validate_figure(fixture())
        payload = fixture(); payload["charts"][0]["series"][0]["y"] = [None] * 4
        with self.assertRaises(ValueError):
            figure_export.validate_figure(payload)


class FigureRenderTests(unittest.TestCase):
    def test_png_svg_pdf_render_full_data_and_embedded_provenance_without_mutation(self):
        from PIL import Image
        for kind in ("png", "svg", "pdf"):
            with self.subTest(format=kind), warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always")
                payload = fixture(kind); before = copy.deepcopy(payload)
                rendered = figure_export.render_figure(payload)
                self.assertEqual(payload, before)
                self.assertEqual(rendered["renderer"]["name"], "Matplotlib")
                self.assertEqual(rendered["points"], 4)
                image = Image.open(io.BytesIO(rendered["png"]))
                self.assertEqual(image.width, 2160)
                embedded = json.loads(image.info["Description"])
                self.assertEqual(embedded["records"][0]["versionId"], "v1")
                self.assertIsNone(embedded["records"][0]["sourceFingerprint"])
                with zipfile.ZipFile(io.BytesIO(rendered["bundle"])) as archive:
                    self.assertEqual(set(archive.namelist()), {"figure.png","figure.svg","figure.pdf", "manifest.json", "chart-data.csv"})
                    self.assertEqual(archive.read(f"figure.{kind}"), rendered["data"])
                    manifest = json.loads(archive.read("manifest.json"))
                    self.assertFalse(manifest["displayDownsampled"])
                    self.assertEqual(manifest["charts"][0]["series"][0]["y"], [0, None, 20, 40])
                if kind == "pdf":
                    self.assertTrue(rendered["data"].startswith(b"%PDF"))
                    self.assertIn(b"/FontFile2", rendered["data"])
                if kind == "svg":
                    root = ElementTree.fromstring(rendered["data"])
                    self.assertTrue(root.tag.endswith("svg"))
                    self.assertIn('"versionId": "v1"', rendered["data"].decode())
                self.assertFalse([w for w in caught if "Glyph" in str(w.message)], "Chinese glyphs must not be missing")


if __name__ == "__main__":
    unittest.main()
