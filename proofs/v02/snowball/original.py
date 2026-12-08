from snowballstemmer.english_stemmer import EnglishStemmer
from snowballstemmer.serbian_stemmer import SerbianStemmer

def english(word):
    return EnglishStemmer().stemWord(word)

def serbian(word):
    return SerbianStemmer().stemWord(word)
