import json
import os

from PIL import Image

appdata = os.environ["APPDATA"]
icons_dir = os.path.join(appdata, "AppFolder", "icons")
cfg = json.load(open(os.path.join(appdata, "AppFolder", "appfolder.config.json"), encoding="utf-8"))

rows = []
for folder in cfg["folders"]:
    for it in folder["items"]:
        f = it.get("iconFile")
        if not f:
            rows.append((it["name"], "<no icon>", "", ""))
            continue
        p = os.path.join(icons_dir, f)
        if not os.path.exists(p):
            rows.append((it["name"], "<missing>", "", ""))
            continue
        im = Image.open(p).convert("RGBA")
        w, h = im.size
        a = im.split()[-1]
        bbox = a.getbbox()
        if not bbox:
            rows.append((it["name"], f"{w}x{h}", "empty", ""))
            continue
        bw, bh = bbox[2] - bbox[0], bbox[3] - bbox[1]
        rows.append((it["name"], f"{w}x{h}", f"{bw}x{bh}", f"{100.0 * max(bw, bh) / max(w, h):.0f}%"))

print(f"{'name':<26}{'canvas':<10}{'ink':<10}{'fill':<6}")
for r in rows:
    print(f"{r[0][:24]:<26}{r[1]:<10}{r[2]:<10}{r[3]:<6}")
