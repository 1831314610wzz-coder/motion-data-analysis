"""Render a submitted, immutable research-figure snapshot without recomputing data."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import re
import textwrap
import threading
import zipfile
from datetime import datetime, timezone

MAX_POINTS = 500_000
MAX_REQUEST_BYTES = 32 * 1024 * 1024
_RENDER_LOCK = threading.Lock()
FORMATS = {"png": "image/png", "svg": "image/svg+xml", "pdf": "application/pdf"}


def _text(value, limit=240):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError("invalid figure text")
    return value


def _number(value):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError("figure numbers must be finite numbers or null")
    return value


def validate_figure(payload):
    if not isinstance(payload, dict) or type(payload.get("schemaVersion")) is not int or payload.get("schemaVersion") != 1:
        raise ValueError("unsupported figure schema")
    if payload.get("format") not in FORMATS:
        raise ValueError("unsupported figure format")
    _text(payload.get("title"), 180)
    provenance = payload.get("provenance")
    if not isinstance(provenance, dict) or not isinstance(provenance.get("records"), list) or not provenance["records"]:
        raise ValueError("figure provenance is required")
    if provenance.get("preview") is not False:
        raise ValueError("save the processing version before exporting")
    for field in ("project", "batch"):
        if not isinstance(provenance.get(field), dict) or not provenance[field].get("id"):
            raise ValueError("project and batch identifiers are required")
        _text(provenance[field]["id"], 180)
    for record in provenance["records"]:
        if not isinstance(record, dict) or not record.get("id") or not record.get("versionId"):
            raise ValueError("capture and processing version identifiers are required")
        _text(record["id"], 180)
        _text(record["versionId"], 180)
    charts = payload.get("charts")
    if not isinstance(charts, list) or not 1 <= len(charts) <= 4:
        raise ValueError("expected one to four figure panels")
    total = 0
    has_values = False
    for chart in charts:
        if not isinstance(chart, dict):
            raise ValueError("invalid figure panel")
        for key in ("key", "title", "unit", "xUnit"):
            _text(chart.get(key))
        if chart.get("interpolation", "linear") not in ("linear", "step"):
            raise ValueError("unsupported figure line interpolation")
        limits = chart.get("range")
        if limits is not None and (not isinstance(limits, list) or len(limits) != 2 or
                                  any(_number(v) is None for v in limits) or limits[0] >= limits[1]):
            raise ValueError("invalid displayed figure range")
        series = chart.get("series")
        if not isinstance(series, list) or not 1 <= len(series) <= 8:
            raise ValueError("expected one to eight data series")
        for item in series:
            if not isinstance(item, dict):
                raise ValueError("invalid data series")
            _text(item.get("label"))
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", item.get("color", "")):
                raise ValueError("invalid series color")
            x, y = item.get("x"), item.get("y")
            if not isinstance(x, list) or not isinstance(y, list) or len(x) != len(y):
                raise ValueError("series coordinates must have equal lengths")
            total += len(x)
            if total > MAX_POINTS:
                raise ValueError("figure exceeds 500000 observations; select a shorter interval")
            for a, b in zip(x, y):
                _number(a)
                _number(b)
                has_values |= a is not None and b is not None
            dash = item.get("dash", [])
            if not isinstance(dash, list) or len(dash) > 8 or any(_number(v) is None or v <= 0 or v > 40 for v in dash):
                raise ValueError("invalid series line pattern")
            for field in ("sourceTime", "sourceRows"):
                values = item.get(field)
                if not isinstance(values, list) or len(values) != len(x):
                    raise ValueError("source coordinates must match plotted observations")
                for value in values:
                    _number(value)
                    if field == "sourceRows" and value is not None and (value < 1 or int(value) != value):
                        raise ValueError("source rows must be positive integers")
    if not has_values:
        raise ValueError("当前区间没有可导出的数值，请切换曲线或检查字段映射。")
    return payload


def figure_csv(payload):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["chart", "series", "x", "xUnit", "value", "unit", "sourceTimeSeconds", "sourceRow"])
    for chart in payload["charts"]:
        for series in chart["series"]:
            for i, (x, y) in enumerate(zip(series["x"], series["y"])):
                writer.writerow([chart["key"], series["label"], x, chart["xUnit"], y, chart["unit"], series["sourceTime"][i], series["sourceRows"][i]])
    return output.getvalue().encode("utf-8-sig")


def _chinese_font(font_manager):
    for family in ("Microsoft YaHei", "SimHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei", "PingFang SC"):
        try:
            path = font_manager.findfont(font_manager.FontProperties(family=family), fallback_to_default=False)
            return font_manager.FontProperties(fname=path)
        except ValueError:
            continue
    raise RuntimeError("未找到中文字体，请安装思源黑体或 Noto Sans CJK 后重启本地服务。")


def render_figure(payload):
    snapshot = validate_figure(payload)
    try:
        import matplotlib
        from matplotlib import font_manager
        from matplotlib.figure import Figure
        from matplotlib.backends.backend_agg import FigureCanvasAgg
    except ImportError as error:
        raise RuntimeError("论文出图组件未安装，请使用已安装 requirements-figures.txt 的 Python 启动服务。") from error
    with _RENDER_LOCK, matplotlib.rc_context({"text.usetex": False, "text.parse_math": False,
                                             "svg.fonttype": "path", "pdf.fonttype": 42,
                                             "axes.unicode_minus": False, "path.simplify": False}):
        font = _chinese_font(font_manager)
        panels = snapshot["charts"]
        height = 3.7 * len(panels) + 1.65
        figure = Figure(figsize=(7.2, height), dpi=300, facecolor="white")
        FigureCanvasAgg(figure)
        grid = figure.add_gridspec(len(panels), 1, left=.13, right=.97, bottom=1.5 / height,
                                   top=1 - 1.2 / height, hspace=.85)
        for index, chart in enumerate(panels):
            ax = figure.add_subplot(grid[index])
            for series in chart["series"]:
                # None becomes NaN, leaving missing observations as actual path breaks.
                x = [math.nan if v is None else v for v in series["x"]]
                y = [math.nan if v is None else v for v in series["y"]]
                label = textwrap.fill(series["label"], width=28, max_lines=2, placeholder="...")
                line, = ax.plot(x, y, color=series["color"], linewidth=1.1, label=label,
                                drawstyle="steps-post" if chart.get("interpolation") == "step" else "default")
                if series.get("dash"):
                    line.set_dashes(series["dash"])
            if chart.get("range"):
                ax.set_xlim(*chart["range"])
            ax.set_title(chart["title"], fontproperties=font, fontsize=11, loc="left", pad=55)
            xlabel = "动作进度 / %" if chart["xUnit"] == "%" else "时间 / s" if chart["xUnit"] == "s" else f"水平坐标 / {chart['xUnit']}"
            ax.set_xlabel(xlabel, fontproperties=font, fontsize=10)
            ax.set_ylabel(chart["unit"], fontproperties=font, fontsize=10)
            ax.tick_params(labelsize=9, colors="#404040")
            ax.grid(axis="y", color="#e5e5e5", linewidth=.5)
            ax.spines[["top", "right"]].set_visible(False)
            for tick in ax.get_xticklabels() + ax.get_yticklabels():
                tick.set_fontproperties(font)
                tick.set_fontsize(9)
            legend = ax.legend(loc="lower left", bbox_to_anchor=(0, 1.01), ncol=2, frameon=False,
                               prop=font.copy(), borderaxespad=0, columnspacing=1.2)
            for text in legend.get_texts():
                text.set_fontsize(9)
            if chart["xUnit"] == "mm":
                ax.set_aspect("equal", adjustable="datalim")
        provenance = snapshot["provenance"]
        project, batch = provenance["project"], provenance["batch"]
        records = provenance["records"]
        states = {"parsed": "原始解析", "derived": "派生数据"}
        versions = " / ".join(f"{r.get('versionLabel', r['versionId'])} · {states.get(r.get('dataState'), '状态待核对')}" for r in records)
        gate = provenance.get("comparison", {}).get("label", "单条数据")
        footer = [f"项目 {project['id']} · 批次 {batch['id']}",
                  f"处理 {versions} · {gate}",
                  "采集 " + " / ".join(str(r.get("name", r["id"])) for r in records),
                  "来源、文件指纹、完整参数与复核事项见同包 manifest.json；数值见 chart-data.csv。",
                  "图表用于研究复核，不单独证明测量准确度或表演真实性。"]
        figure.text(.08, .025, "\n".join(textwrap.fill(line, width=82) for line in footer), fontproperties=font, fontsize=8, va="bottom", color="#4a4a4a")
        png_buffer = io.BytesIO()
        embedded = json.dumps(provenance, ensure_ascii=False, allow_nan=False)
        figure.savefig(png_buffer, format="png", dpi=300, metadata={"Description": embedded, "Software": "Jingju Motion Research / Matplotlib"})
        png = png_buffer.getvalue()
        kind = snapshot["format"]
        formats = {'png': png}
        for output_kind in ('svg','pdf'):
            output = io.BytesIO()
            metadata = {"Title": snapshot["title"], "Creator": "Jingju Motion Research / Matplotlib"}
            metadata["Description" if output_kind == "svg" else "Subject"] = embedded
            figure.savefig(output, format=output_kind, metadata=metadata)
            formats[output_kind] = output.getvalue()
        data = formats[kind]
        figure.clear()
    csv_data = figure_csv(snapshot)
    manifest = {**snapshot, "generatedAt": datetime.now(timezone.utc).isoformat(),
                "renderer": {"name": "Matplotlib", "version": matplotlib.__version__, "font": font.get_name(), "dpi": 300},
                "files": {**{f"figure.{extension}":hashlib.sha256(content).hexdigest() for extension,content in formats.items()}, "chart-data.csv": hashlib.sha256(csv_data).hexdigest()},
                "displayDownsampled": False}
    zipped = io.BytesIO()
    with zipfile.ZipFile(zipped, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for extension,content in formats.items(): archive.writestr(f"figure.{extension}", content)
        archive.writestr("chart-data.csv", csv_data)
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, allow_nan=False, indent=2))
    return {"data": data, "png": png, "bundle": zipped.getvalue(), "format": kind,
            "renderer": manifest["renderer"], "points": sum(len(s["x"]) for c in panels for s in c["series"])}
