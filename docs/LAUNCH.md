# Launch kit

Check the public repository in a signed-out browser before posting. Keep private details out of screenshots.

## GitHub description

Record Python, JavaScript or Go calls and replay them against TypeScript. You or an AI agent write the port. ts-anything shows where behavior changes.

## Topics

`typescript` `python` `javascript` `golang` `cli` `differential-testing` `regression-testing` `record-replay` `code-migration` `mcp`

## 45-second demo

Use a disposable checkout. Run the [quick start](../README.md#quick-start-from-source) before filming. Keep the terminal output, open `examples/pyhumps/ts-port/humps/src/port.ts` at `decamelize` and leave the recording unchanged. Cut idle time when editing the video. The timestamps are narration cues.

| Time    | Show                                                                             | Say                                                                                                              |
| ------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 0–6 s   | `v3Lus8B` beside `v3_lus8_b`                                                     | “Would your rewrite catch the difference between an underscore and a hyphen?”                                    |
| 6–14 s  | The two recording lines from `pnpm proof`                                        | “We recorded ten Python functions twice. You or an AI agent write the TypeScript. We’ll test the included port.” |
| 14–21 s | Change `caseWords(word, '_')` to `caseWords(word, '-')` and save                 | “One line changes the separator. Let’s run the same calls again.”                                                |
| 21–31 s | Run the two commands below separately. Zoom in on case 0078 and the failed gate. | “The port returned v3-lus8-b. Python used underscores. The gate rejected the change after 177 mismatches.”       |
| 31–39 s | Undo that edit, save and rerun the gate command                                  | “With the line restored, 1,150 recorded calls and 320 fresh calls match.”                                        |
| 39–45 s | Show the README status line                                                      | “That covers the inputs we tried. What edge case would you add?”                                                 |

```sh
pnpm ts-anything diff examples/pyhumps/ts-port/humps
pnpm ts-anything gate examples/pyhumps/ts-port/humps
```

Both commands should exit 1 with the edit. Keep the original cases and show the actual results. [Rehearsal and evidence](runs/launch.md)

## LinkedIn

A one-line TypeScript edit changed `v3_lus8_b` to `v3-lus8-b`. That tiny separator change broke 177 of 1,150 recorded calls in our pyhumps demo.

I’m sharing ts-anything, a local tool for checking a rewrite against a working original. You or an AI agent write the TypeScript. The tool records calls and shows the differences so you can decide what to fix.

Python, JavaScript and Go are Tested. None are Verified. A passing gate covers only the inputs exercised. The repository includes a demo you can break and repair yourself.

Which behavior would you check first in a migration? https://github.com/vittalbharadwaj/TS-Anything

## X

One line changed underscores to hyphens. 177 of 1,150 calls disagreed. ts-anything compares Python, JavaScript or Go with TypeScript you or an AI agent write. A pass covers tested inputs only. Try the demo from source. https://github.com/vittalbharadwaj/TS-Anything

## dev.to

### The one-line bug that broke 177 calls in a TypeScript port

When a port looks right, I want a concrete input that can prove me wrong. Here’s one from pyhumps, a Python library for converting names between cases.

Run the README quick start in a disposable checkout of https://github.com/vittalbharadwaj/TS-Anything. The last command, `pnpm proof`, checks the upstream archive hash, records ten Python exports twice and tests an included TypeScript port.

In `examples/pyhumps/ts-port/humps/src/port.ts`, change the separator in `decamelize` from `_` to `-`. Save it, keep the original recording and run `pnpm ts-anything diff examples/pyhumps/ts-port/humps`.

Look for case 0078. Python turns `v3Lus8B` into `v3_lus8_b`. The edited implementation returns `v3-lus8-b`. Run `pnpm ts-anything gate examples/pyhumps/ts-port/humps` and the mismatch blocks the port. Undo your edit and repeat the gate. In our Linux run all 1,150 recorded and 320 fresh calls matched after the fix.

You or an AI agent supply the implementation. Python, JavaScript and Go are Tested. None meet the project's Verified standard yet. A green gate still leaves a useful review question. Which inputs were missing from the recording?

Inspired by Rust Anything; not affiliated with it.

## Show HN

**Show HN: ts-anything – Replay Python, JavaScript and Go calls against TypeScript**

Submit https://github.com/vittalbharadwaj/TS-Anything as the URL. Suggested first comment follows.

I built this to answer a question during a rewrite. Can I give a reviewer the exact input where the new code behaves differently?

The quick start records pyhumps and checks an included port. Change one separator, keep the recording fixed and the gate rejects the port. The README shows how to reproduce it locally.

You or an AI agent write the TypeScript. Python, JavaScript and Go are Tested. None are Verified because the large proofs use generated translations or built-in codecs. Passing only establishes agreement on exercised inputs. The tool executes project code, so start with a trusted checkout.

I’d appreciate examples where replay missed an important difference, especially around errors or side effects.

## Reddit

**What edge cases would you test in a Python to TypeScript port?**

I built ts-anything to compare a rewrite with the original. In my pyhumps test I deliberately replaced an underscore with a hyphen. Both versions still returned strings, but 177 of the 1,150 recorded calls disagreed. One example was `v3Lus8B`, which became `v3-lus8-b` instead of `v3_lus8_b`.

You or an agent write the TypeScript. The tool replays calls locally. A pass only covers those inputs. Which cases have surprised you during a migration?

[Try the example](https://github.com/vittalbharadwaj/TS-Anything#quick-start-from-source)
