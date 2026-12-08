// Cursor positions count Unicode scalar values, matching Python string indexing.
export type Rule = readonly [string, number];
export class BaseStemmer {
  word: string[];
  cursor = 0;
  limit_backward = 0;
  limit: number;
  bra = 0;
  ket: number;
  constructor(input: string) {
    this.word = Array.from(input);
    this.limit = this.ket = this.word.length;
  }
  private group(
    chars: Set<string>,
    back: boolean,
    member: boolean,
    scan: boolean,
  ) {
    while (
      back ? this.cursor > this.limit_backward : this.cursor < this.limit
    ) {
      const char = this.word[this.cursor - Number(back)];
      if (chars.has(char) !== member) return scan;
      this.cursor += back ? -1 : 1;
      if (!scan) return true;
    }
    return false;
  }
  in_grouping(g: Set<string>) {
    return this.group(g, false, true, false);
  }
  in_grouping_b(g: Set<string>) {
    return this.group(g, true, true, false);
  }
  out_grouping_b(g: Set<string>) {
    return this.group(g, true, false, false);
  }
  go_in_grouping(g: Set<string>) {
    return this.group(g, false, true, true);
  }
  go_in_grouping_b(g: Set<string>) {
    return this.group(g, true, true, true);
  }
  go_out_grouping(g: Set<string>) {
    return this.group(g, false, false, true);
  }
  go_out_grouping_b(g: Set<string>) {
    return this.group(g, true, false, true);
  }
  private match(text: string, back: boolean) {
    const chars = Array.from(text);
    const start = this.cursor - (back ? chars.length : 0);
    if (start < this.limit_backward || start + chars.length > this.limit)
      return false;
    if (!chars.every((c, i) => this.word[start + i] === c)) return false;
    this.cursor += (back ? -1 : 1) * chars.length;
    return true;
  }
  eq_s(s: string) {
    return this.match(s, false);
  }
  eq_s_b(s: string) {
    return this.match(s, true);
  }
  private among(rules: Rule[], back: boolean) {
    for (const [text, result] of rules)
      if (this.match(text, back)) return result;
    return 0;
  }
  find_among(r: Rule[]) {
    return this.among(r, false);
  }
  find_among_b(r: Rule[]) {
    return this.among(r, true);
  }
  slice_from(text: string) {
    if (this.bra < 0 || this.ket < this.bra || this.ket > this.limit)
      return false;
    const inserted = Array.from(text);
    this.word.splice(this.bra, this.ket - this.bra, ...inserted);
    const delta = this.word.length - this.limit;
    this.limit = this.word.length;
    if (this.cursor >= this.ket) this.cursor += delta;
    else if (this.cursor > this.bra) this.cursor = this.bra;
    return true;
  }
  slice_del() {
    return this.slice_from('');
  }
}
