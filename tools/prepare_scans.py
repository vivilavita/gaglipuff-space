"""Turn textured GLB scans into web assets.

For each scan it writes:
  assets/scans/<name>.pts  - a coloured point cloud (sampled on the surface), small and fast to load
  assets/scans/<name>.glb  - the mesh with its texture shrunk to 2048px (loaded later, for the "solid" phase)
and adds an entry to assets/scans/scans.json.

.pts format (little endian): uint32 count, then count*3 int16 positions (normalised to -1..1 * 32767,
centred, longest side = 2), then count*3 uint8 colours.
Usage: python3 tools/prepare_scans.py file1.glb file2.glb ...
"""
import io, json, os, struct, sys
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets/scans")
N_POINTS = 160_000
TEX_SIZE = 2048
CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def read_glb(path):
    data = open(path, "rb").read()
    jlen = struct.unpack("<I", data[12:16])[0]
    j = json.loads(data[20:20 + jlen])
    off = 20 + jlen
    blen = struct.unpack("<I", data[off:off + 4])[0]
    binc = data[off + 8:off + 8 + blen]
    return j, binc


def accessor(j, binc, i):
    a = j["accessors"][i]
    bv = j["bufferViews"][a["bufferView"]]
    dt, n = CT[a["componentType"]], NC[a["type"]]
    start = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = bv.get("byteStride")
    item = np.dtype(dt).itemsize * n
    if stride and stride != item:
        raw = np.frombuffer(binc, np.uint8, count=stride * a["count"], offset=start).reshape(a["count"], stride)[:, :item]
        arr = np.ascontiguousarray(raw).view(dt).reshape(a["count"], n)
    else:
        arr = np.frombuffer(binc, dt, count=a["count"] * n, offset=start).reshape(a["count"], n)
    if a.get("normalized"):
        arr = arr.astype(np.float32) / np.iinfo(dt).max
    return arr


def write_glb(j, binc, path):
    jb = json.dumps(j, separators=(",", ":")).encode()
    jb += b" " * (-len(jb) % 4)
    binc += b"\0" * (-len(binc) % 4)
    total = 12 + 8 + len(jb) + 8 + len(binc)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(jb), 0x4E4F534A)); f.write(jb)
        f.write(struct.pack("<II", len(binc), 0x004E4942)); f.write(binc)


def shrink_texture(j, binc):
    """Rebuild the binary chunk with every image re-encoded at TEX_SIZE."""
    img_views = {im["bufferView"]: im for im in j.get("images", []) if "bufferView" in im}
    out, new_views = bytearray(), []
    for vi, bv in enumerate(j["bufferViews"]):
        chunk = binc[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
        if vi in img_views:
            im = Image.open(io.BytesIO(chunk)).convert("RGB")
            im.thumbnail((TEX_SIZE, TEX_SIZE), Image.LANCZOS)
            b = io.BytesIO(); im.save(b, "JPEG", quality=82, optimize=True); chunk = b.getvalue()
            img_views[vi]["mimeType"] = "image/jpeg"
        out += b"\0" * (-len(out) % 4)
        nbv = dict(bv); nbv["byteOffset"] = len(out); nbv["byteLength"] = len(chunk)
        new_views.append(nbv); out += chunk
    j["bufferViews"] = new_views
    j["buffers"] = [{"byteLength": len(out)}]
    return j, bytes(out)


def process(path):
    name = os.path.splitext(os.path.basename(path))[0]
    slug = name.encode("ascii", "ignore").decode().lower().replace(" ", "-") or "scan"
    slug = {"kadkoy": "kadikoy"}.get(slug, slug)
    j, binc = read_glb(path)
    prim = j["meshes"][0]["primitives"][0]
    pos = accessor(j, binc, prim["attributes"]["POSITION"]).astype(np.float64)
    uv = accessor(j, binc, prim["attributes"]["TEXCOORD_0"]).astype(np.float64)
    idx = accessor(j, binc, prim["indices"]).reshape(-1, 3).astype(np.int64)
    node = next((n for n in j.get("nodes", []) if n.get("mesh") == 0), {})
    if "matrix" in node:
        M = np.array(node["matrix"]).reshape(4, 4).T
        pos = (np.c_[pos, np.ones(len(pos))] @ M.T)[:, :3]
    tex_i = j["materials"][prim["material"]]["pbrMetallicRoughness"]["baseColorTexture"]["index"]
    im_meta = j["images"][j["textures"][tex_i]["source"]]
    bv = j["bufferViews"][im_meta["bufferView"]]
    tex = Image.open(io.BytesIO(binc[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]])).convert("RGB")
    tex.thumbnail((4096, 4096))
    T = np.asarray(tex)

    # area-weighted surface sampling
    a, b, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    rng = np.random.default_rng(7)
    tri = rng.choice(len(idx), N_POINTS, p=area / area.sum())
    r1, r2 = rng.random(N_POINTS), rng.random(N_POINTS)
    s = np.sqrt(r1)
    w0, w1, w2 = 1 - s, s * (1 - r2), s * r2
    P = a[tri] * w0[:, None] + b[tri] * w1[:, None] + c[tri] * w2[:, None]
    U = uv[idx[tri, 0]] * w0[:, None] + uv[idx[tri, 1]] * w1[:, None] + uv[idx[tri, 2]] * w2[:, None]
    px = np.clip((U[:, 0] % 1) * (T.shape[1] - 1), 0, T.shape[1] - 1).astype(int)
    py = np.clip((U[:, 1] % 1) * (T.shape[0] - 1), 0, T.shape[0] - 1).astype(int)
    C = T[py, px]

    lo, hi = P.min(0), P.max(0)
    centre, scale = (lo + hi) / 2, (hi - lo).max() / 2
    Q = np.round((P - centre) / scale * 32767).astype(np.int16)
    order = rng.permutation(N_POINTS)  # random order lets the page show a partial cloud from any prefix
    with open(os.path.join(OUT, slug + ".pts"), "wb") as f:
        f.write(struct.pack("<I", N_POINTS)); f.write(Q[order].tobytes()); f.write(C[order].astype(np.uint8).tobytes())

    j2, bin2 = shrink_texture(json.loads(json.dumps(j)), binc)
    write_glb(j2, bin2, os.path.join(OUT, slug + ".glb"))
    ext = ((hi - lo) / scale).round(3).tolist()
    print(slug, "verts", len(pos), "tris", len(idx), "extent", ext,
          "pts KB", os.path.getsize(os.path.join(OUT, slug + ".pts")) // 1024,
          "glb KB", os.path.getsize(os.path.join(OUT, slug + ".glb")) // 1024)
    return {"id": slug, "name": name, "centre": centre.round(4).tolist(), "scale": round(float(scale), 5),
            "extent": ext, "points": N_POINTS, "tris": int(len(idx))}


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    meta = [process(p) for p in sys.argv[1:]]
    json.dump(meta, open(os.path.join(OUT, "scans.json"), "w"), indent=1, ensure_ascii=False)
