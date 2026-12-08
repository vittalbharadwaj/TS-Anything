import { Env } from './env.js';
import { Stem as french } from './french.js';
import { Stem as spanish } from './spanish.js';
import { Stem as portuguese } from './portuguese.js';
function stem(word: string, algorithm: (env: Env) => boolean) {
  const env = new Env(word);
  algorithm(env);
  return env.word.join('');
}
export function French(word: string) {
  return stem(word, french);
}
export function Spanish(word: string) {
  return stem(word, spanish);
}
export function Portuguese(word: string) {
  return stem(word, portuguese);
}
