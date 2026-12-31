// 第三方號碼信譽 API（預留）：只接受合法授權的服務；未設定 FRAUD_PROVIDER_URL／FRAUD_PROVIDER_KEY 時不啟用
// 回傳格式固定為 { name, risk: 'high'|'medium'|'low'|'unknown', reports: number|null, checkedAt }，計分時歸類為「第三方紀錄」
export type ProviderResult = { name: string; risk: 'high' | 'medium' | 'low' | 'unknown'; reports: number | null; checkedAt: string };
export function providerConfigured() { return !!(Deno.env.get('FRAUD_PROVIDER_URL') && Deno.env.get('FRAUD_PROVIDER_KEY')); }
export function queryProvider(_e164: string): Promise<ProviderResult | null> {
  if (!providerConfigured()) return Promise.resolve(null);
  // 串接授權服務時在這裡實作（依該服務的官方文件），逾時與錯誤一律回傳 null，不影響其他資料來源
  return Promise.resolve(null);
}
