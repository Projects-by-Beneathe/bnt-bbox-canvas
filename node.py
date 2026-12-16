"""BBox Canvas and Prompt by Beneathe"""
import base64
import io
import json
import math
import re

import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFont

BBOX_FORMAT = "yxyx"
COORD_SPACES = ["abs_centralized", "normalized_1000", "normalized_0_1", "pixel"]
COLORLESS_RGB = (158, 158, 158)

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def _r(v):
    """Round half up (avoids Python's banker's rounding)."""
    return int(math.floor(v + 0.5))


def _clamp01(v):
    try:
        return min(1.0, max(0.0, float(v)))
    except (TypeError, ValueError):
        return 0.0


def _load(raw):
    try:
        data = json.loads(raw) if raw else {}
    except (json.JSONDecodeError, TypeError):
        data = {}
    return data if isinstance(data, (dict, list)) else {}


def _parse_boxes(data):
    """Boxes are stored normalised (0..1) in z-order: first = bottom, last =
    top. Colourless boxes have an empty palette. Hidden boxes are dropped, so
    they never reach the elements output, bboxes or preview."""
    boxes = data.get("boxes", []) if isinstance(data, dict) else data
    out = []
    for b in boxes if isinstance(boxes, list) else []:
        if not isinstance(b, dict) or b.get("hidden"):
            continue
        x1, y1 = _clamp01(b.get("x")), _clamp01(b.get("y"))
        x2 = _clamp01(float(b.get("x", 0) or 0) + float(b.get("w", 0) or 0))
        y2 = _clamp01(float(b.get("y", 0) or 0) + float(b.get("h", 0) or 0))
        if x2 - x1 <= 0 or y2 - y1 <= 0:
            continue
        palette = [c.upper() for c in (b.get("palette") or []) if isinstance(c, str) and _HEX.match(c)]
        out.append({
            "kind": "text" if b.get("kind") == "text" else "object",
            "caption": str(b.get("caption", "")).strip(),
            "text": str(b.get("text", "")),
            "palette": palette,
            "x1": x1, "y1": y1, "x2": x2, "y2": y2,
        })
    return out


def _convert(b, w, h, space):
    """Return the box as [ymin, xmin, ymax, xmax] in the requested space."""
    if space == "abs_centralized":
        fy = lambda v: _r((v - 0.5) * h)
        fx = lambda v: _r((v - 0.5) * w)
        return [fy(b["y1"]), fx(b["x1"]), fy(b["y2"]), fx(b["x2"])]
    if space == "normalized_1000":
        f = lambda v: _r(v * 1000)
        return [f(b["y1"]), f(b["x1"]), f(b["y2"]), f(b["x2"])]
    if space == "normalized_0_1":
        f = lambda v: round(v, 4)
        return [f(b["y1"]), f(b["x1"]), f(b["y2"]), f(b["x2"])]
    return [_r(b["y1"] * h), _r(b["x1"] * w), _r(b["y2"] * h), _r(b["x2"] * w)]


def _rgb(hexstr):
    return tuple(int(hexstr[i:i + 2], 16) for i in (1, 3, 5))


def _background(image, w, h):
    if image is not None:
        arr = (image[0].detach().cpu().numpy() * 255.0).clip(0, 255).astype(np.uint8)
        if arr.shape[-1] == 1:
            arr = np.repeat(arr, 3, axis=-1)
        return Image.fromarray(arr[..., :3]).convert("RGB").resize((w, h), Image.LANCZOS)
    return Image.new("RGB", (w, h), (38, 38, 38))


def _render_preview(bg, boxes, w, h, rounded=False):
    base = bg.convert("RGBA")
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    font = ImageFont.load_default()
    lw = max(2, round(min(w, h) / 256))
    for i, b in enumerate(boxes):
        col = _rgb(b["palette"][0]) if b["palette"] else COLORLESS_RGB
        rect = [b["x1"] * w, b["y1"] * h, b["x2"] * w, b["y2"] * h]
        if rounded:
            r = max(0, min(0.025 * min(w, h), (rect[2] - rect[0]) / 2, (rect[3] - rect[1]) / 2))
            d.rounded_rectangle(rect, radius=r, fill=col + (46,), outline=col + (255,), width=lw)
        else:
            d.rectangle(rect, fill=col + (46,), outline=col + (255,), width=lw)
        tag = f"{i + 1:02d}"
        tb = d.textbbox((0, 0), tag, font=font)
        tw, th = tb[2] - tb[0] + 6, tb[3] - tb[1] + 6
        ty = rect[1] - th if rect[1] - th >= 0 else rect[1]
        d.rectangle([rect[0], ty, rect[0] + tw, ty + th], fill=col + (255,))
        lum = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2]
        d.text((rect[0] + 3, ty + 2), tag, fill=(0, 0, 0) if lum > 140 else (255, 255, 255), font=font)
    img = Image.alpha_composite(base, overlay).convert("RGB")
    return torch.from_numpy(np.asarray(img).astype(np.float32) / 255.0)[None, ...]


def _bg_data_url(image):
    arr = (image[0].detach().cpu().numpy() * 255.0).clip(0, 255).astype(np.uint8)
    if arr.shape[-1] == 1:
        arr = np.repeat(arr, 3, axis=-1)
    im = Image.fromarray(arr[..., :3]).convert("RGB")
    im.thumbnail((768, 768))
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=80)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


class BNTBoundingBoxCanvas:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "width": ("INT", {"default": 1024, "min": 64, "max": 8192, "step": 8}),
                "height": ("INT", {"default": 1024, "min": 64, "max": 8192, "step": 8}),
                "summary_caption": ("STRING", {"multiline": True, "default": ""}),
                "bbox_coord_space": (COORD_SPACES, {"default": "abs_centralized"}),
                # Managed by the JS canvas; hidden in the UI.
                "bbox_data": ("STRING", {"multiline": True, "default": "{}"}),
            },
            "optional": {
                "image": ("IMAGE",),
            },
        }

    RETURN_TYPES = ("BBOX", "STRING", "IMAGE", "INT", "INT")
    RETURN_NAMES = ("bboxes", "elements", "preview", "width", "height")
    FUNCTION = "run"
    CATEGORY = "BNT"

    def run(self, width, height, summary_caption, bbox_coord_space, bbox_data, image=None):
        data = _load(bbox_data)
        rounded = bool(isinstance(data, dict) and data.get("round"))
        boxes = _parse_boxes(data)

        items, bbox_out = [], []
        for b in boxes:
            coords = _convert(b, width, height, bbox_coord_space)

            # Key order mirrors the reference: label, caption, [text], [palette], bbox
            item = {"label": b["kind"], "caption": b["caption"]}
            if b["kind"] == "text":
                item["text"] = b["text"]
            if b["palette"]:            # colourless boxes carry no palette key
                item["palette"] = b["palette"]
            item["bbox"] = coords
            items.append(item)

            bbox_out.append({
                **item,
                "bbox_coord_space": bbox_coord_space,
                "bbox_format": BBOX_FORMAT,
                "pixel_xyxy": [_r(b["x1"] * width), _r(b["y1"] * height),
                               _r(b["x2"] * width), _r(b["y2"] * height)],
            })

        payload = {
            "summary": {"caption": summary_caption.strip()},
            "items": items,  # bottom layer first, top layer last
            "bbox_coord_space": bbox_coord_space,
            "bbox_format": BBOX_FORMAT,
        }
        elements = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))

        bg = _background(image, width, height)
        preview = _render_preview(bg, boxes, width, height, rounded)

        ui = {
            "bbox_canvas_bg": [_bg_data_url(image)] if image is not None else [],
            # actual resolution used this run (lets the canvas follow linked width/height)
            "bbox_canvas_size": [int(width), int(height)],
        }
        return {"ui": ui, "result": (bbox_out, elements, preview, int(width), int(height))}


NODE_CLASS_MAPPINGS = {"BNTBoundingBoxCanvas": BNTBoundingBoxCanvas}
NODE_DISPLAY_NAME_MAPPINGS = {"BNTBoundingBoxCanvas": "BNT BBox Canvas"}