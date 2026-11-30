// upng-js 以全域 window.pako 取得壓縮函式（打包後 require 不存在），在 Worker 中補上 window 與 pako
import pako from 'pako';

self.window = self.window || self;
self.window.pako = pako;
