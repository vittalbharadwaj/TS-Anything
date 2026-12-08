package brotli

import (
	"bytes"
	"encoding/base64"
	"io"
)

// Decode exposes the reader's one-shot byte contract to the graph recorder.
func Decode(encoded string) string {
	input, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "invalid base64"
	}
	data, err := io.ReadAll(NewReader(bytes.NewReader(input)))
	if err != nil {
		return "invalid brotli"
	}
	return base64.StdEncoding.EncodeToString(data)
}
