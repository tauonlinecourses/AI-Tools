"""Extract image-generator styles from the PowerPoint "image styles" deck.

Reads the .pptx (never writes to it) and writes, into
src/imageGen/generated/:

- mask-<id>.json   one per mask: the picture-placeholder shape from a slide
                   layout, converted to an SVG path in a box of
                   `width` x `height` units (width is always 10000).
- overlay-<id>.png one per overlay picture (for example the laurel frame).
- overlays.json    where each overlay sits, as fractions of its mask box.

Usage (from the repo root, Python 3, standard library only):

    python apps/drupal-tool/scripts/extract_image_styles.py "path/to/deck.pptx"

Re-run it after adding or changing a style in the deck, then wire any new
style into src/imageGen/styles.ts.
"""

from __future__ import annotations

import argparse
import json
import posixpath
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}

# Masks: output id -> slide layout name (as shown in PowerPoint's layout list).
MASK_LAYOUTS = {
    "circle": "mask1",
    "circles3": "mask2",
}

# Overlays: output id -> (label text on the slide, mask id the overlay sits on).
# The script finds the slide with that label, takes its first masked picture
# and the first plain picture that overlaps it.
OVERLAY_SLIDES = {
    "laurel": ("מסכה של עיגול עם מסגרת מצטיינים בכנס", "circle"),
}

BOX_WIDTH = 10000  # mask box width in output units; height keeps the aspect.
EMU_PER_DEGREE = 60000  # DrawingML rotation unit.

DEFAULT_OUT = Path(__file__).resolve().parent.parent / "src" / "imageGen" / "generated"


def local(tag: str) -> str:
    return tag.split("}", 1)[-1]


def read_xml(z: zipfile.ZipFile, name: str) -> ET.Element:
    return ET.fromstring(z.read(name))


def rels_for(z: zipfile.ZipFile, part: str) -> dict[str, str]:
    """Relationship id -> target part path, for one part of the package."""
    folder, file = posixpath.split(part)
    rels_name = posixpath.join(folder, "_rels", file + ".rels")
    out: dict[str, str] = {}
    for rel in read_xml(z, rels_name).findall("rel:Relationship", NS):
        target = posixpath.normpath(posixpath.join(folder, rel.get("Target", "")))
        out[rel.get("Id", "")] = target
    return out


def xfrm_box(shape: ET.Element) -> tuple[int, int, int, int, float]:
    """(x, y, width, height, rotation in degrees) of a shape, in EMU."""
    xfrm = shape.find("./*/a:xfrm", NS)
    if xfrm is None:
        raise ValueError(f"shape {shape_name(shape)!r} has no position")
    off = xfrm.find("a:off", NS)
    ext = xfrm.find("a:ext", NS)
    rot = int(xfrm.get("rot", "0")) / EMU_PER_DEGREE
    return int(off.get("x")), int(off.get("y")), int(ext.get("cx")), int(ext.get("cy")), rot


def shape_name(shape: ET.Element) -> str:
    nv = shape.find(".//p:cNvPr", NS)
    return nv.get("name", "") if nv is not None else ""


def custgeom_to_svg(geom: ET.Element, box_w: int, box_h: int) -> str:
    """Convert DrawingML custom geometry to one SVG path string.

    Each <a:path> has its own coordinate space (w x h) that PowerPoint
    stretches to the shape box, so x and y are scaled separately.
    """
    parts: list[str] = []
    for path in geom.findall("./a:pathLst/a:path", NS):
        sx = box_w / int(path.get("w"))
        sy = box_h / int(path.get("h"))

        def pt(el: ET.Element) -> str:
            return f"{round(int(el.get('x')) * sx)} {round(int(el.get('y')) * sy)}"

        for cmd in path:
            kind = local(cmd.tag)
            pts = cmd.findall("a:pt", NS)
            if kind == "moveTo":
                parts.append("M" + pt(pts[0]))
            elif kind == "lnTo":
                parts.append("L" + pt(pts[0]))
            elif kind == "cubicBezTo":
                parts.append("C" + " ".join(pt(p) for p in pts))
            elif kind == "quadBezTo":
                parts.append("Q" + " ".join(pt(p) for p in pts))
            elif kind == "close":
                parts.append("Z")
            else:
                # arcTo needs the shape-guide engine; none of the masks use it.
                raise ValueError(f"unsupported path command: {kind}")
    return "".join(parts)


def find_layout(z: zipfile.ZipFile, layout_name: str) -> str:
    for name in z.namelist():
        if name.startswith("ppt/slideLayouts/slideLayout") and name.endswith(".xml"):
            csld = read_xml(z, name).find("p:cSld", NS)
            if csld is not None and csld.get("name") == layout_name:
                return name
    raise ValueError(f"no slide layout named {layout_name!r}")


def extract_mask(z: zipfile.ZipFile, layout_name: str) -> dict:
    layout = read_xml(z, find_layout(z, layout_name))
    for shape in layout.iter():
        if local(shape.tag) not in ("sp", "pic"):
            continue
        ph = shape.find(".//p:ph", NS)
        geom = shape.find("./p:spPr/a:custGeom", NS)
        if ph is not None and ph.get("type") == "pic" and geom is not None:
            _, _, cx, cy, _ = xfrm_box(shape)
            height = round(BOX_WIDTH * cy / cx)
            return {
                "width": BOX_WIDTH,
                "height": height,
                "d": custgeom_to_svg(geom, BOX_WIDTH, height),
            }
    raise ValueError(f"layout {layout_name!r} has no picture placeholder with a custom shape")


def slide_parts(z: zipfile.ZipFile) -> list[str]:
    names = [n for n in z.namelist() if n.startswith("ppt/slides/slide") and n.endswith(".xml")]
    return sorted(names, key=lambda n: int("".join(c for c in posixpath.basename(n) if c.isdigit())))


def slide_text(slide: ET.Element) -> str:
    return " ".join(t.text or "" for t in slide.iter(f"{{{NS['a']}}}t"))


def overlaps(a: tuple[int, int, int, int, float], b: tuple[int, int, int, int, float]) -> bool:
    ax, ay, aw, ah, _ = a
    bx, by, bw, bh, _ = b
    return ax < bx + bw and bx < ax + aw and ay < by + bh and by < ay + ah


def extract_overlay(z: zipfile.ZipFile, label: str) -> tuple[dict, bytes]:
    for part in slide_parts(z):
        slide = read_xml(z, part)
        if label not in slide_text(slide):
            continue
        pics = [s for s in slide.iter() if local(s.tag) == "pic"]
        masked = [p for p in pics if p.find("./p:spPr/a:custGeom", NS) is not None]
        plain = [p for p in pics if p.find("./p:spPr/a:prstGeom", NS) is not None]
        if not masked:
            continue
        mask_box = xfrm_box(masked[0])
        for pic in plain:
            box = xfrm_box(pic)
            if not overlaps(mask_box, box):
                continue
            blip = pic.find(".//a:blip", NS)
            target = rels_for(z, part)[blip.get(f"{{{NS['r']}}}embed")]
            mx, my, mw, mh, _ = mask_box
            x, y, w, h, rot = box
            placement = {
                # Fractions of the mask box; the overlay may reach outside it.
                "x": round((x - mx) / mw, 5),
                "y": round((y - my) / mh, 5),
                "width": round(w / mw, 5),
                "height": round(h / mh, 5),
                "rotation": round(rot, 4),
                "source": f"{part} / {shape_name(pic)} / {posixpath.basename(target)}",
            }
            return placement, z.read(target)
    raise ValueError(f"no slide with label {label!r} and an overlay picture on a mask")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("pptx", type=Path, help="the image styles deck (.pptx)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output folder")
    args = parser.parse_args()

    args.out.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.pptx) as z:
        for mask_id, layout_name in MASK_LAYOUTS.items():
            mask = extract_mask(z, layout_name)
            path = args.out / f"mask-{mask_id}.json"
            path.write_text(json.dumps(mask, separators=(",", ":")), encoding="utf-8")
            print(f"{path.name}: {mask['width']}x{mask['height']}, {len(mask['d']):,} chars")

        placements: dict[str, dict] = {}
        for overlay_id, (label, mask_id) in OVERLAY_SLIDES.items():
            placement, png = extract_overlay(z, label)
            placements[overlay_id] = {"mask": mask_id, **placement}
            (args.out / f"overlay-{overlay_id}.png").write_bytes(png)
            print(f"overlay-{overlay_id}.png: {len(png):,} bytes from {placement['source']}")

        overlays_path = args.out / "overlays.json"
        overlays_path.write_text(json.dumps(placements, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"{overlays_path.name}: {', '.join(placements)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
