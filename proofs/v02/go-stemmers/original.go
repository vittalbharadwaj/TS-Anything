package proof

import (
	sb "github.com/blevesearch/snowballstem"
	"github.com/blevesearch/snowballstem/french"
	"github.com/blevesearch/snowballstem/portuguese"
	"github.com/blevesearch/snowballstem/spanish"
)

func French(word string) string { env := sb.NewEnv(word); french.Stem(env); return env.Current() }
func Portuguese(word string) string {
	env := sb.NewEnv(word)
	portuguese.Stem(env)
	return env.Current()
}
func Spanish(word string) string { env := sb.NewEnv(word); spanish.Stem(env); return env.Current() }
