/**
 * 毎朝の自動集計を、いつ始めるかを決める。
 * GitHub の定時実行は数時間遅れるので、前の晩から起動をかけ、早く着いた回は朝05:00（日本時間）まで待ってから集計する。
 * 着いた時刻だけで決めるので、どの回が何時間遅れても同じ動きになる。
 */
import { pathToFileURL } from 'node:url';

export const START_HOUR = 5;
/** 1回の実行で待てる長さ（分）。GitHub の上限（6時間）に収める */
export const MAX_WAIT = 350;

/** 集計を始めるまでの秒数。23:10より前に着いた回は待たない（その日の分が済んでいれば、そのあとの処理がすぐ終わる） */
export function waitSeconds(now = new Date()) {
  const day = 86400, sec = Math.floor(now.getTime() / 1000 + 9 * 3600) % day, left = (START_HOUR * 3600 - sec + day) % day;
  return left <= MAX_WAIT * 60 ? left : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(waitSeconds());
