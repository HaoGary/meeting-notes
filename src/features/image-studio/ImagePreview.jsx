// 圖片放大預覽（react-photo-view 的 PhotoSlider）：滾輪／雙指縮放、拖曳平移、左右切換（鍵盤 ← →、手機滑動）、Esc 或點背景關閉
// 工具列：縮小、放大、符合畫面、旋轉、下載（依需要）；圖片下方顯示說明；提示用原生 title（MUI Tooltip 會被預覽遮罩蓋住）
import { PhotoSlider } from 'react-photo-view';
import 'react-photo-view/dist/react-photo-view.css';
import { Box, IconButton } from '@mui/material';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import ZoomOutIcon from '@mui/icons-material/ZoomOut';
import RotateRightIcon from '@mui/icons-material/RotateRight';
import FitScreenOutlined from '@mui/icons-material/FitScreenOutlined';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';

const btn = { color: 'rgba(255,255,255,.78)', width: 40, height: 40, '&:hover': { color: '#fff', bgcolor: 'rgba(255,255,255,.12)' }, '&.Mui-disabled': { color: 'rgba(255,255,255,.3)' } };
const MIN = 1, MAX = 6, STEP = 0.5;

// images：[{ key, src, caption? }]；index：開啟哪一張
export default function ImagePreview({ images, index, open, onClose, onIndexChange, onDownload }) {
  return (
    <PhotoSlider
      images={images.map(({ key, src, caption }) => ({ key, src, overlay: caption ? <Box data-testid="is-preview-caption" sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, px: 2, py: 1.5, textAlign: 'center', color: 'rgba(255,255,255,.85)', fontSize: 13, background: 'linear-gradient(transparent, rgba(0,0,0,.55))', pointerEvents: 'none' }}>{caption}</Box> : undefined }))}
      visible={open}
      index={index}
      onIndexChange={onIndexChange}
      onClose={onClose}
      maskOpacity={0.92}
      className="is-photo-preview"
      overlayRender={({ overlay }) => overlay} // 每張圖的說明（點一下圖片可隱藏工具列與說明）
      toolbarRender={({ scale, onScale, rotate, onRotate, index: i }) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, mr: 0.5 }} role="toolbar" aria-label="圖片預覽工具">
          <span><IconButton title="縮小" aria-label="縮小" sx={btn} disabled={scale <= MIN} onClick={() => onScale(Math.max(MIN, scale - STEP))}><ZoomOutIcon /></IconButton></span>
          <Box component="span" data-testid="is-preview-scale" aria-live="polite" sx={{ color: 'rgba(255,255,255,.78)', fontSize: 13, minWidth: 44, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{Math.round(scale * 100)}%</Box>
          <span><IconButton title="放大" aria-label="放大" sx={btn} disabled={scale >= MAX} onClick={() => onScale(Math.min(MAX, scale + STEP))}><ZoomInIcon /></IconButton></span>
          <span><IconButton title="符合畫面" aria-label="符合畫面" sx={btn} disabled={scale === 1 && rotate % 360 === 0} onClick={() => { onScale(1); onRotate(0); }}><FitScreenOutlined /></IconButton></span>
          <IconButton title="旋轉" aria-label="旋轉" sx={btn} onClick={() => onRotate(rotate + 90)}><RotateRightIcon /></IconButton>
          {onDownload && <IconButton title="下載" aria-label="下載" sx={btn} onClick={() => onDownload(i)}><FileDownloadOutlined /></IconButton>}
        </Box>
      )}
    />
  );
}
