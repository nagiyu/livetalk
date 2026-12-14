import { LIVE_CALL_PRICE_USD_PER_MINUTE } from './constants.js';

const MS_PER_MINUTE = 60_000;
/** 料金はドルの小数第 6 位で丸める (1 秒あたり約 0.0008 ドルを見分けられる) */
const COST_DECIMALS = 1_000_000;

/**
 * active と standby の時間 (ミリ秒) から、料金の見積もり (ドル) を返す。
 * セッション作成時に先に課金される 15 秒分は、usageSeconds に含まれるかが確かでないため足さない。
 */
export function estimateLiveCallCostUsd(
  activeMs: number,
  standbyMs: number
): { activeUsd: number; standbyUsd: number; totalUsd: number } {
  const round = (v: number) => Math.round(v * COST_DECIMALS) / COST_DECIMALS;
  const activeUsd = round((activeMs / MS_PER_MINUTE) * LIVE_CALL_PRICE_USD_PER_MINUTE.active);
  const standbyUsd = round((standbyMs / MS_PER_MINUTE) * LIVE_CALL_PRICE_USD_PER_MINUTE.standby);
  return { activeUsd, standbyUsd, totalUsd: round(activeUsd + standbyUsd) };
}
