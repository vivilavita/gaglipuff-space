"""Copy artworks into the site as web-sized WebP files and write assets/works.json.

Usage: python3 tools/prepare_works.py ~/Documents/Artworks
Skips exact duplicates (same file contents) and files listed in SKIP.
Existing titles in assets/works.json are kept, so you can edit titles there and re-run.
"""
import hashlib, json, os, re, sys
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SKIP = {"rio-syhputra-1364229-unsplash_20190411193905900.jpg"}  # stock photo, not an artwork
SRC = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else "~/Documents/Artworks")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_FULL = os.path.join(ROOT, "assets/works")
OUT_THUMB = os.path.join(ROOT, "assets/thumbs")
MANIFEST = os.path.join(ROOT, "assets/works.json")

old = {}
if os.path.exists(MANIFEST):
    for w in json.load(open(MANIFEST)):
        old[w["hash"]] = w

files = sorted(f for f in os.listdir(SRC) if f.lower().endswith((".png", ".jpg", ".jpeg", ".webp")) and f not in SKIP)
# Prefer named files (Untitled_Artwork N / titled jpgs) over UUID-named copies of the same image.
files.sort(key=lambda f: (bool(re.match(r"^[0-9A-F]{8}-", f)), f))

seen, works = set(), []
for f in files:
    path = os.path.join(SRC, f)
    h = hashlib.md5(open(path, "rb").read()).hexdigest()[:12]
    if h in seen:
        continue
    seen.add(h)
    title, year = "Untitled", ""
    m = re.match(r"Deniz ?cagli-(.+?)[-_](\d{4})", f, re.I)
    if m:
        title, year = m.group(1).strip(), m.group(2)
    prev = old.get(h, {})
    wid = f"w{len(works) + 1:02d}"
    img = Image.open(path).convert("RGB")
    full = img.copy(); full.thumbnail((1600, 1600), Image.LANCZOS)
    full.save(os.path.join(OUT_FULL, wid + ".webp"), "WEBP", quality=84, method=6)
    th = img.copy(); th.thumbnail((420, 420), Image.LANCZOS)
    th.save(os.path.join(OUT_THUMB, wid + ".webp"), "WEBP", quality=78, method=6)
    # dominant colour, used for the hex-code labels
    c = img.resize((1, 1), Image.BOX).getpixel((0, 0))
    works.append({
        "id": wid, "hash": h, "source": f,
        "title": prev.get("title", title), "year": prev.get("year", year),
        "medium": prev.get("medium", "digital"),
        "series": prev.get("series", "untitled"),
        "tags": prev.get("tags", []),
        "description": prev.get("description", ""),
        "key": prev.get("key", False),
        "effect": prev.get("effect", ""),
        "hex": "#%02X%02X%02X" % c,
        "w": full.width, "h": full.height,
    })
    print(wid, f, works[-1]["hex"])

# keep the order set on the tagging page; new works go to the end
order = {h: i for i, h in enumerate(old)}
works.sort(key=lambda w: order.get(w["hash"], len(order)))
json.dump(works, open(MANIFEST, "w"), indent=1, ensure_ascii=False)
print(len(works), "works written")
