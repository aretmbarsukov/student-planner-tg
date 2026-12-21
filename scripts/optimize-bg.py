"""Optimizes the car blueprint backgrounds for the widgets (one-off, not run on deploy).

Usage: python -I scripts/optimize-bg.py <source.png> <preset_id> [<source.png> <preset_id> ...]

Writes shared/bg/<preset_id>.jpg: 1344x756 (16:9) baseline JPEG, quality 88 with 4:4:4
chroma so the thin outline strokes stay sharp, metadata stripped. Prints the size and the
bounding box of the front view (bright strokes in the lower right) to help set "focus" in
shared/widget-themes.json.
"""
import os
import sys

from PIL import Image

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "shared", "bg")
SIZE = (1344, 756)


def front_box(image):
    gray = image.convert("L").point(lambda v: 255 if v > 110 else 0)
    w, h = gray.size
    x0, y0 = int(w * 0.56), int(h * 0.5)
    box = gray.crop((x0, y0, w, h)).getbbox()
    return None if not box else (box[0] + x0, box[1] + y0, box[2] + x0, box[3] + y0)


def main(argv):
    if len(argv) < 2 or len(argv) % 2:
        print(__doc__)
        return 2
    os.makedirs(OUT_DIR, exist_ok=True)
    for source, preset in zip(argv[0::2], argv[1::2]):
        if not preset.replace("_", "").isalnum():
            raise SystemExit(f"bad preset id: {preset}")
        image = Image.open(source).convert("RGB")
        if image.size != SIZE:
            # Cover-crop to 16:9 first so nothing is stretched, then resize.
            scale = max(SIZE[0] / image.width, SIZE[1] / image.height)
            resized = image.resize((round(image.width * scale), round(image.height * scale)), Image.LANCZOS)
            left = (resized.width - SIZE[0]) // 2
            top = (resized.height - SIZE[1]) // 2
            image = resized.crop((left, top, left + SIZE[0], top + SIZE[1]))
        target = os.path.join(OUT_DIR, f"{preset}.jpg")
        image.save(target, "JPEG", quality=88, subsampling=0, optimize=True, progressive=False)
        print(preset, os.path.getsize(target), "bytes, front view", front_box(image))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
