"""產生像素圖修復的測試圖與「原始 Python 演算法」的預期結果（開發用，不進入正式版）。

用法：python3 make_fixtures.py <ruivo-true-pixel 原始碼資料夾> <輸出資料夾>
- 測試圖為合成圖（已知區塊大小與偏移，加模糊與雜訊模擬 AI 生成的偽像素圖），檔名標示 synth
- 預期結果由原專案 core.py 直接計算（不修改原始碼），輸出 JSON 供前端單元測試比對
- 浮點輸出轉 0–255 時一律四捨五入（floor(x*255+0.5)），與前端相同
- 原版 merge_similar 用 np.argsort(-counts)（預設不穩定排序，numpy 2 在支援 AVX 的 CPU 上用 SIMD 排序），
  出現次數相同的顏色處理順序會因 CPU 而不同。因此另外以「穩定排序」重算一份（*Stable），前端採用這個確定的順序；
  原版結果保留，供比較報告量化差異
"""
import contextlib
import base64, importlib.util, json, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

src, out = Path(sys.argv[1]), Path(sys.argv[2])
spec = importlib.util.spec_from_file_location('core', src / 'core.py')
core = importlib.util.module_from_spec(spec); spec.loader.exec_module(core)
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(20261225)

def pseudo_pixel(cells_x, cells_y, s, ox, oy, colors, blur, noise, extra=(0, 0)):
    pal = rng.integers(0, 256, (colors, 3))
    small = pal[rng.integers(0, colors, (cells_y, cells_x))].astype(np.uint8)
    big = np.asarray(Image.fromarray(small).resize((cells_x * s, cells_y * s), Image.NEAREST))
    h, w = cells_y * s + oy + extra[1], cells_x * s + ox + extra[0]
    canvas = np.zeros((h, w, 3), np.uint8)
    canvas[oy:oy + big.shape[0], ox:ox + big.shape[1]] = big
    # 偏移造成的空白邊用相鄰色補，避免出現純黑邊框
    canvas[:oy] = canvas[oy]; canvas[:, :ox] = canvas[:, ox:ox + 1]
    canvas[oy + big.shape[0]:] = canvas[oy + big.shape[0] - 1]; canvas[:, ox + big.shape[1]:] = canvas[:, ox + big.shape[1] - 1:ox + big.shape[1]]
    im = Image.fromarray(canvas)
    if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
    arr = np.asarray(im).astype(np.float32) + rng.normal(0, noise, (h, w, 3))
    return np.clip(arr, 0, 255).astype(np.uint8)

_argsort = np.argsort
@contextlib.contextmanager
def stable_argsort():
    np.argsort = lambda a, *args, **kw: _argsort(a, kind='stable')
    try: yield
    finally: np.argsort = _argsort

def b64(a): return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode()
def to_u8(x): return np.clip(np.floor(x * 255.0 + 0.5), 0, 255).astype(np.uint8)

images = {
    'synth_grid_s12': pseudo_pixel(40, 30, 12, 5, 3, 12, 0.8, 4, extra=(4, 7)),
    'synth_grid_s7': pseudo_pixel(48, 48, 7, 2, 6, 24, 0.6, 3),
    'synth_noise': rng.integers(0, 256, (200, 240, 3)).astype(np.uint8),
}
cases = []
for name, arr in images.items():
    Image.fromarray(arr).save(out / f'{name}.png')
    rgb = arr.astype(np.float32) / 255.0
    det = core.detect_block_size(rgb)
    entry = {'image': f'{name}.png', 'detect': {k: det[k] for k in ('block_size', 'offset_x', 'offset_y', 'confidence', 'detected')}, 'snaps': []}
    if det['detected']:
        s, ox, oy = det['block_size'], det['offset_x'], det['offset_y']
        for reduce in ('mode', 'median', 'mean', 'center'):
            for merge, palette in ((0, 0), (3, 0), (8, 0), (3, 16), (0, 8)):
                small, nx, ny = core.snap(rgb, s, ox, oy, reduce=reduce, merge=merge, palette=palette)
                with stable_argsort():
                    stable, _, _ = core.snap(rgb, s, ox, oy, reduce=reduce, merge=merge, palette=palette)
                entry['snaps'].append({'reduce': reduce, 'merge': merge, 'palette': palette, 'nx': nx, 'ny': ny, 'rgb': b64(to_u8(small)), 'rgbStable': b64(to_u8(stable))})
    cases.append(entry)

# 色盤限制（Pillow median cut）單獨比對：隨機小圖
pal_cases = []
for i, (w, h, n) in enumerate(((16, 12, 8), (40, 30, 16), (64, 64, 32))):
    a = rng.integers(0, 256, (h, w, 3)).astype(np.uint8)
    q = np.asarray(Image.fromarray(a).quantize(colors=n, method=Image.MEDIANCUT, dither=Image.NONE).convert('RGB'))
    pal_cases.append({'w': w, 'h': h, 'colors': n, 'input': b64(a), 'output': b64(q)})

# 色彩合併單獨比對
merge_cases = []
for w, h, t in ((20, 20, 3), (32, 24, 8)):
    base = rng.integers(0, 256, (6, 3))
    a = np.clip(base[rng.integers(0, 6, (h, w))] + rng.integers(-t, t + 1, (h, w, 3)), 0, 255).astype(np.uint8)
    m = core.merge_similar(a.astype(np.float32) / 255.0, t)
    with stable_argsort():
        ms = core.merge_similar(a.astype(np.float32) / 255.0, t)
    merge_cases.append({'w': w, 'h': h, 'threshold': t, 'input': b64(a), 'output': b64(to_u8(m)), 'outputStable': b64(to_u8(ms))})

# 透明背景測試圖（原版不處理透明，只供前端測試）：8 px 色塊的角色，邊緣半透明且 RGB 偏暗（模擬會產生黑邊的情況）
cells = np.zeros((20, 24), np.uint8); cells[4:16, 5:19] = 1; cells[7:10, 8:11] = 2; cells[7:10, 13:16] = 2
cols = np.array([[0, 0, 0, 0], [70, 160, 220, 255], [250, 240, 90, 255]], np.uint8)
sprite = cols[cells].repeat(8, 0).repeat(8, 1)
alpha = Image.fromarray(sprite[..., 3]).filter(ImageFilter.GaussianBlur(1.0))
rgb_dark = (sprite[..., :3].astype(np.float32) * (np.asarray(alpha, np.float32)[..., None] / 255.0)).astype(np.uint8)
Image.fromarray(np.dstack([rgb_dark, np.asarray(alpha)]), 'RGBA').save(out / 'synth_alpha_s8.png')

# 健檢延伸（原版不支援，只供前端測試）：非整數倍縮放、原生 1 px 像素圖、乾淨的整數倍放大
ext = {}
def save_pair(name, small, big):
    Image.fromarray(small).save(out / f'{name}_src.png'); Image.fromarray(big).save(out / f'{name}.png')
    ext[name] = core.detect_block_size(big.astype(np.float32) / 255.0)['detected']
pal = rng.integers(0, 256, (16, 3)).astype(np.uint8)
a = pal[rng.integers(0, 16, (30, 40))]
save_pair('synth_frac_7_5', a, np.asarray(Image.fromarray(a).resize((300, 225), Image.NEAREST)))
b = pal[rng.integers(0, 16, (36, 48))]
nb = np.asarray(Image.fromarray(b).resize((307, 230), Image.NEAREST).filter(ImageFilter.GaussianBlur(0.6))) if False else np.asarray(Image.fromarray(np.asarray(Image.fromarray(b).resize((307, 230), Image.NEAREST))).filter(ImageFilter.GaussianBlur(0.6)))
nb = np.clip(nb.astype(np.float32) + rng.normal(0, 3, nb.shape), 0, 255).astype(np.uint8)
save_pair('synth_frac_6_4_noisy', b, nb)
c = pal[rng.integers(0, 16, (40, 48))]
save_pair('synth_clean_x8', c, c.repeat(8, 0).repeat(8, 1))
d = pal[rng.integers(0, 16, (64, 64))]
Image.fromarray(d).save(out / 'synth_native_1x.png'); ext['synth_native_1x'] = core.detect_block_size(d.astype(np.float32) / 255.0)['detected']

(out / 'python-expected.json').write_text(json.dumps({'source': 'revoltl/ruivo-true-pixel core.py', 'cases': cases, 'palette': pal_cases, 'merge': merge_cases, 'extDetected': ext}))
print(json.dumps([{'image': c['image'], **c['detect'], 'snaps': len(c['snaps'])} for c in cases], ensure_ascii=False))
