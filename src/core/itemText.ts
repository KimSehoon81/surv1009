// 보급품 문구 나누기(알림 두 줄용). Phaser 없음

/** '구급 상자(체력 30% 회복)' → ['구급 상자', '체력 30% 회복'] */
export function splitItem(text: string): [string, string] {
  const m = /^(.*?)\s*[(（](.*)[)）]\s*$/.exec(text);
  return m ? [m[1] ?? text, m[2] ?? ''] : [text, ''];
}
