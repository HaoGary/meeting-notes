# 像素圖修復：與原始 Python 演算法比較（開發用，不進入正式版）

1. 取得原專案原始碼：`git clone https://github.com/revoltl/ruivo-true-pixel`（需要 Python 3、numpy、Pillow）
2. 產生單元測試用的測試圖與預期結果：
   `python3 make_fixtures.py <ruivo-true-pixel> ../../tests/fixtures/pixelfix`
3. 比較輸出差異、執行時間與記憶體：
   `python3 run_python.py <ruivo-true-pixel> /tmp/py.json <圖片…>`
   `node --expose-gc compare.mjs /tmp/py.json <圖片資料夾> report.md`

測試圖都是合成圖（已知區塊大小與偏移，加模糊與雜訊），檔名以 synth 開頭。
