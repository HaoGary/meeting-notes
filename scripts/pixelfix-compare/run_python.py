"""以原專案 core.py（不修改）處理測試圖，記錄偵測結果、輸出、執行時間與記憶體峰值（tracemalloc）。

用法：python3 run_python.py <ruivo-true-pixel 原始碼資料夾> <輸出 JSON> <圖片...>
"""
import base64, contextlib, importlib.util, json, sys, time, tracemalloc
from pathlib import Path
import numpy as np
from PIL import Image

src, out, images = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
spec = importlib.util.spec_from_file_location('core', src / 'core.py')
core = importlib.util.module_from_spec(spec); spec.loader.exec_module(core)
_argsort = np.argsort
@contextlib.contextmanager
def stable_argsort():  # 原版 merge_similar 的 np.argsort 改用穩定排序（只用於對照）
    np.argsort = lambda a, *args, **kw: _argsort(a, kind='stable')
    try: yield
    finally: np.argsort = _argsort
to_u8 = lambda x: np.clip(np.floor(x * 255.0 + 0.5), 0, 255).astype(np.uint8)
PARAMS = [(r, m, p) for r in ('mode', 'median', 'mean', 'center') for m, p in ((3, 0), (0, 0), (3, 32))]
results = []
for path in images:
    arr = np.asarray(Image.open(path).convert('RGB'))
    rgb = arr.astype(np.float32) / 255.0
    tracemalloc.start(); t = time.perf_counter()
    det = core.detect_block_size(rgb)
    td = time.perf_counter() - t; peak = tracemalloc.get_traced_memory()[1]; tracemalloc.stop()
    entry = {'image': Path(path).name, 'width': arr.shape[1], 'height': arr.shape[0],
             'detect': {k: det[k] for k in ('block_size', 'offset_x', 'offset_y', 'confidence', 'detected')}, 'detectMs': td * 1000, 'detectPeakMB': peak / 1e6, 'snaps': []}
    if det['detected']:
        s, ox, oy = det['block_size'], det['offset_x'], det['offset_y']
        for reduce, merge, palette in PARAMS:
            tracemalloc.start(); t = time.perf_counter()
            small, nx, ny = core.snap(rgb, s, ox, oy, reduce=reduce, merge=merge, palette=palette)
            ts = time.perf_counter() - t; peak = tracemalloc.get_traced_memory()[1]; tracemalloc.stop()
            with stable_argsort():
                stable, _, _ = core.snap(rgb, s, ox, oy, reduce=reduce, merge=merge, palette=palette)
            entry['snaps'].append({'reduce': reduce, 'merge': merge, 'palette': palette, 'nx': nx, 'ny': ny, 'ms': ts * 1000, 'peakMB': peak / 1e6,
                                   'rgb': base64.b64encode(to_u8(small).tobytes()).decode(), 'rgbStable': base64.b64encode(to_u8(stable).tobytes()).decode()})
    results.append(entry)
    print(f"{entry['image']}: {det['block_size']} ({det['offset_x']},{det['offset_y']}) conf {det['confidence']:.2f} detect {td*1000:.0f} ms", file=sys.stderr)
out.write_text(json.dumps({'python': sys.version.split()[0], 'numpy': np.__version__, 'results': results}))
