/**
 * Characters that show as nothing, or turn the ones around them about: all
 * that only format, tags among them, and the letters and marks drawn blank.
 */
export const UNSEEN =
  /[\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0\u{e0000}-\u{e0fff}]|\u034f|\u17b4|\u17b5/gu

/** Someone's words as they read on screen. */
export const withoutUnseen = (text: string) => text.replace(UNSEEN, '')
