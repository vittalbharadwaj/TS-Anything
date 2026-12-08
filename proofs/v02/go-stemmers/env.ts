import { BaseStemmer } from './runtime.js';
export class Env extends BaseStemmer {
  groupBits(
    bits: number[],
    min: number,
    max: number,
    back: boolean,
    inside: boolean,
  ) {
    if (back ? this.cursor <= this.limit_backward : this.cursor >= this.limit)
      return false;
    const rune = this.word[this.cursor - Number(back)].codePointAt(0)!;
    if (rune === 0xfffd) {
      if (back) this.cursor--;
      return false;
    }
    const offset = rune - min;
    const member =
      rune >= min &&
      rune <= max &&
      (bits[offset >> 3] & (1 << (offset % 8))) !== 0;
    if (member !== inside) return false;
    this.cursor += back ? -1 : 1;
    return true;
  }
}
