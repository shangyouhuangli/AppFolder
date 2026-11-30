"""把文件夹窗口的带 alpha 截图合成到当前壁纸上，用于预览/回归截图。
用法: PROJ=<项目根> python scripts/preview.py [idle|hover|both]
需要先以 APPFOLDER_DEV=top,shot,hover 启动，等 16 秒生成 shot*.png。
"""
import os
import json
import sys

from PIL import Image

appdata = os.environ["APPDATA"]
proj = os.environ.get("PROJ") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
M = 14  # 与主进程 MARGIN 一致

cfg = json.load(open(os.path.join(appdata, "AppFolder", "appfolder.config.json"), encoding="utf-8"))
b = cfg["folders"][0]["bounds"]
wx, wy = b["x"] - M, b["y"] - M

wall = Image.open(os.path.join(appdata, "Microsoft", "Windows", "Themes", "TranscodedWallpaper")).convert("RGB")
W, H = 1920, 1080
s = max(W / wall.width, H / wall.height)
wall = wall.resize((int(wall.width * s), int(wall.height * s)), Image.LANCZOS)
l = (wall.width - W) // 2
t = (wall.height - H) // 2
base = wall.crop((l, t, l + W, t + H))

which = sys.argv[1] if len(sys.argv) > 1 else "both"
targets = []
if which in ("idle", "both"):
    targets.append(("shot.png", "15-glass-idle.png"))
if which in ("hover", "both"):
    targets.append(("shot-hover.png", "16-glass-hover.png"))

for name, out in targets:
    canvas = base.copy()
    shot = Image.open(os.path.join(appdata, "AppFolder", name)).convert("RGBA")
    canvas.paste(shot, (wx, wy), shot)
    crop = canvas.crop((wx - 60, wy - 60, wx + shot.width + 60, wy + shot.height + 60))
    crop = crop.resize((crop.width * 2, crop.height * 2), Image.LANCZOS)
    crop.save(os.path.join(proj, "shots", out))
    print(out, crop.size, shot.size)
