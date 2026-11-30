# noto-sans-tc-subset.ttf

多媒體轉檔中心產生 PDF（TXT／CSV／XLSX／DOCX → PDF）時嵌入的中文字型，只有用到時才下載。

- 來源：Noto Sans CJK TC Regular（Google / Adobe），授權 SIL Open Font License 1.1
- 處理：只保留 Big5、GB2312 收錄的漢字與常用符號、日文假名、注音（約 18,000 字），並轉為 TrueType 外框，方便 pdf-lib 依文件內容再次子集化
- 產生 PDF 時只會嵌入文件實際用到的字，PDF 檔案不會因此變大
