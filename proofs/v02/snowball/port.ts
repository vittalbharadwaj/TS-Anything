import { EnglishStemmer } from './english.js';
import { SerbianStemmer } from './serbian.js';
export function english(word: string) {
  const stemmer = new EnglishStemmer(word);
  stemmer._stem();
  return stemmer.word.join('');
}
export function serbian(word: string) {
  const stemmer = new SerbianStemmer(word);
  stemmer._stem();
  return stemmer.word.join('');
}
