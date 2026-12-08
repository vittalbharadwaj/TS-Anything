# Large port proof runs

Use Python 3.12+, Node 22 and Go with the repository dependencies installed. Run `pnpm build` once, then `python3 proofs/v02/run.py NAME`. Each run verifies the archive before extraction, creates its own checkout and removes it on exit. Pass `--keep` to inspect the generated TypeScript, original, cases and gate receipt after the run. The optional cache holds only upstream archives and vocabulary files. These proof dependencies are independent of the installed CLI.

The runner counts physical lines in the named original implementation files, including comments, blanks and generated rule tables. It reports distinct input graphs separately from recorded call count. A passing gate covers the tested inputs and exact revisions. The library benchmarks time whole batches, including process startup, serialization, and the Go recorder’s build step. These times measure the migration tool’s batch paths. Measurements were collected on a shared Linux runner.

| Name        | Tested surface                                                                                                                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| snowball    | Snowball 3.0.1 English and Serbian stemming. The proof translates both Python state machines, builds their affix tables from the pinned source, and supplies a TypeScript implementation of cursor movement and matching.                                                                                           |
| pako        | DEFLATE, gzip and zlib one-shot compression of UTF-8 strings at levels 0–9 and decompression of valid streams. The port translates the classic compressor and Huffman trees to strict TypeScript. Decompression uses Node zlib. Streaming and custom dictionaries are outside this proof.                           |
| go-stemmers | French, Portuguese and Spanish stemmers from blevesearch/snowballstem v0.9.0. The proof translates the Go functions and control flow, preserves the published rule tables, and implements character grouping in TypeScript.                                                                                         |
| brotli      | Additional API-replacement proof for the Go Brotli reader. The TypeScript port uses Node's native decoder. The adapter exposes decoded bytes as base64 and distinguishes invalid base64 from invalid compressed data. The line count describes the Go decoder, not a manual translation of its internals.           |
| base58      | Published Python CLI, stdin encoding, decoding, checksums and failure exits. The port implements the codec with BigInt. Help, argparse diagnostics and file operand errors are outside the recorded deployment contract.                                                                                            |
| range       | Published RangeHTTPServer in a static, single-binary-file deployment. GET, HEAD, exact byte ranges, missing files, bad ranges and unsatisfiable ranges. Directory listings, writable content and deployment options are outside the recorded contract. The host supplies the original server identification string. |

## Failures and corrections

- Node zlib's encoder produced different compressed bytes on 2,007 recorded pako inputs. Using an independent decompression check alone would have missed this difference. The port now builds typed modules for pako's DEFLATE algorithm. [Original failing run](a-pako-01.log)
- Translating the compressor exposed standalone zeroing calls inside a class body and missing types for a high-water mark and the optional gzip header. Typed arrays already initialize to zero. The generator now models the state fields. [Syntax diagnostics](a-pako-types-01.log) · [Type diagnostics](a-pako-types-02.log)
- Replay then agreed on all 10,064 pako calls, but the gate classified two TypeScript parameter-property constructors as empty implementations. The checker now recognizes constructor parameter properties. A regression test still rejects an empty ordinary method. [Gate failure](a-pako-02.log)
- ESLint rejected stale disable directives inherited from the upstream JavaScript. The migration now removes those directives during generation. [ESLint output](a-pako-final.log)
- Go rejected trailing compressed bytes that Node accepted. The port checks how many bytes Node consumed. Its first revision passed replay but failed strict typing because the installed Node declarations omit the Brotli info overload. The port types that option explicitly. [Replay failure](a-brotli-01.log) · [Compiler failure](a-brotli-02.log)
- The Go stemmer translation initially left a fixed-count Go loop in the generated TypeScript. The translator emits a counted loop for that construct. [Parser diagnostics](a-go-stemmers-01.log)
- The CLI proof hit the app recorder's 1,000-exchange cap before executing the original. The cap is now 10,000 and the proof runs the complete 5,000-input corpus. [Recorder rejection](a-base58-01.log)
- The HTTP proof rejected a mistyped SHA-256 before extraction. The pin was corrected against the source distribution metadata. A subsequent replay lost its worker during a concurrent CLI rebuild. The replay was restarted after the build finished. [Hash rejection](a-range-01.log) · [Missing worker](a-range-02.log)

- At 5,000 HTTP exchanges, five combinations of a malformed range and missing file returned 404 instead of the original 400. Validation now precedes file lookup. A regression test covers that precedence on HEAD. [First complete HTTP mismatch report](a-range-03.log)

Upstream URLs and SHA-256 pins are in proofs/v02/archives.json. Stemmer vocabulary pins are in proofs/v02/vocabulary.json. Generated ports retain upstream license notices. Generated cases accompany the vocabulary samples, and compression inputs and HTTP ranges are constructed workloads.

## Linux unit results

| Fixture and full log                         | Upstream lines | Recorded matches | Fresh matches | Median original / port batch (ms) |
| -------------------------------------------- | -------------: | ---------------: | ------------: | --------------------------------: |
| [Snowball Python](a-snowball-vocabulary.log) |           4560 |      12176/12176 |         64/64 |      8839.422 / 4665.262 (faster) |
| [pako JavaScript](a-pako-release.log)        |           6819 |      10064/10064 |         32/32 |      6190.759 / 4725.589 (faster) |
| [Snowball Go](a-go-stemmers-vocabulary.log)  |           4225 |      18264/18264 |         96/96 |      3251.209 / 2583.344 (faster) |
| [Brotli Go reader](a-brotli-release.log)     |           4573 |        5064/5064 |         32/32 |      3370.110 / 2180.065 (faster) |

## Port size and implementation

| Port                   | Upstream lines | Authored TS | Generated TS | Recorded matches | Node built-in use                                          | Status   |
| ---------------------- | -------------: | ----------: | -----------: | ---------------: | ---------------------------------------------------------- | -------- |
| Python Snowball        |          4,560 |         103 |        3,363 |    12,176/12,176 | No algorithm delegation                                    | Verified |
| JavaScript pako        |          6,819 |          28 |        3,480 |    10,064/10,064 | Translated compression, Node zlib decompression            | Tested   |
| Go Snowball            |          4,225 |         135 |        3,326 |    18,264/18,264 | No algorithm delegation                                    | Verified |
| Go Brotli              |          4,573 |          24 |            0 |      5,064/5,064 | Node zlib Brotli decoder                                   | Tested   |
| Python base58 CLI      |            209 |          82 |            0 |      5,000/5,000 | Authored base58 codec, Node crypto SHA-256 and file I/O    | Tested   |
| Python RangeHTTPServer |            147 |          86 |            0 |      5,000/5,000 | Authored range handling, Node file I/O and path resolution | Tested   |

Run `python3 proofs/v02/measure.py` to regenerate the counts. Physical lines include comments and blanks. Authored counts cover the port implementation, excluding tests, proof drivers and framework scaffolding. Both stemmers include the same 91-line TypeScript runtime. Generated counts cover additional TypeScript files emitted from pinned upstream sources. Application upstream counts cover the two production Python modules shipped by each package and exclude the standard library. [Measurement output](a-lines.log)

Both applications fell from 5,000/5,000 fallback exchanges to 0/5,000 and served a lifted call after removal of their original entry points. The fresh Go Brotli confirmation matched 5,064 recorded and 32 fresh calls and passed the gate. [CLI run](a-base58-02.log) · [HTTP run](a-range-04.log) · [Brotli confirmation](a-brotli-confirm.log)
