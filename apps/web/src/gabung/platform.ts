/** Jenis HP dari user agent. iPadOS mengaku "Macintosh", jadi dibedakan lewat layar sentuhnya. */
import type { PLATFORM } from "@iot/shared";

export function platformDari(userAgent: string, titikSentuh = 0): (typeof PLATFORM)[number] {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  if (/macintosh/i.test(userAgent) && titikSentuh > 1) return "ios";
  return "lainnya";
}
