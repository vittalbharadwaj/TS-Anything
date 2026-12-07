// CPython executes this adapter in its own process. The wire protocol stays in core.
export const pythonHarness = String.raw`
import asyncio
import base64
import contextlib
import datetime
import functools
import importlib
import inspect
import io
import json
import math
import os
import random
import runpy
import sys
import tempfile
import time

request = json.load(sys.stdin)
sys.stdin = io.StringIO("")
options = request["capture"]
wire = os.fdopen(os.dup(1), "w", encoding="utf-8")
if options["sandbox"]:
    import resource
    resource.setrlimit(resource.RLIMIT_CPU, (15, 15))

def emit(value):
    json.dump(value, wire, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
    wire.flush()

def to_graph(value):
    nodes = []
    seen = {}
    keep_alive = []

    def visit(item):
        if item is None or isinstance(item, (bool, str)):
            return item
        if isinstance(item, int):
            return item if abs(item) <= 9007199254740991 else {"t": "bigint", "v": str(item)}
        if isinstance(item, float):
            if math.isnan(item):
                return {"t": "special", "v": "NaN"}
            if not math.isfinite(item):
                return {"t": "special", "v": "Infinity" if item > 0 else "-Infinity"}
            if item == 0 and math.copysign(1, item) < 0:
                return {"t": "special", "v": "-0"}
            return item
        marker = id(item)
        if marker in seen:
            return {"t": "ref", "id": seen[marker]}
        identifier = len(nodes)
        seen[marker] = identifier
        keep_alive.append(item)
        nodes.append(None)
        if isinstance(item, (tuple, list)):
            entry = {"t": "array", "v": [visit(child) for child in item]}
        elif isinstance(item, dict):
            if all(isinstance(key, str) for key in item):
                def index(key):
                    if key.isascii() and key.isdecimal() and len(key) <= 10 and str(int(key)) == key and int(key) < 4294967295:
                        return int(key)
                    return 4294967295
                entry = {"t": "object", "v": [[key, visit(item[key])] for key in sorted(item, key=index)]}
            else:
                entry = {"t": "map", "v": [[visit(key), visit(val)] for key, val in item.items()]}
        elif isinstance(item, (set, frozenset)):
            entry = {"t": "set", "v": [visit(child) for child in item]}
        elif isinstance(item, datetime_type):
            if item.utcoffset() is None or item.microsecond % 1000:
                raise ValueError("Date values require a timezone and millisecond precision")
            iso = item.astimezone(datetime.timezone.utc).isoformat(timespec="milliseconds")
            entry = {"t": "date", "v": iso.replace("+00:00", "Z")}
        elif isinstance(item, (bytes, bytearray)):
            entry = {"t": "bytes", "v": base64.b64encode(item).decode("ascii")}
        else:
            raise TypeError("Unsupported Python capture value: " + type(item).__qualname__)
        nodes[identifier] = entry
        return {"t": "ref", "id": identifier}

    return {"root": visit(value), "nodes": nodes}

def from_graph(graph):
    values = []
    undefined = object()
    special = {"undefined": undefined, "-0": -0.0, "NaN": float("nan"),
               "Infinity": float("inf"), "-Infinity": float("-inf")}
    for node in graph["nodes"]:
        tag = node["t"]
        if tag == "array":
            values.append([])
        elif tag in ("object", "map"):
            values.append({})
        elif tag == "set":
            values.append(set())
        elif tag == "date":
            values.append(datetime_type.fromisoformat(node["v"].replace("Z", "+00:00")))
        elif tag == "bytes":
            values.append(base64.b64decode(node["v"]))

    def visit(atom):
        if not isinstance(atom, dict):
            return atom
        if atom["t"] == "ref":
            return values[atom["id"]]
        if atom["t"] == "bigint":
            return int(atom["v"])
        value = special[atom["v"]]
        if value is undefined:
            raise ValueError("Python has no undefined value")
        return value

    for target, node in zip(values, graph["nodes"]):
        if node["t"] == "array":
            target.extend(visit(item) for item in node["v"])
        elif node["t"] == "object":
            target.update((key, visit(value)) for key, value in node["v"])
        elif node["t"] == "map":
            for key, value in node["v"]:
                decoded_key = visit(key)
                if decoded_key in target:
                    raise ValueError("Map keys collide under Python equality")
                target[decoded_key] = visit(value)
        elif node["t"] == "set":
            target.update(visit(item) for item in node["v"])
            if len(target) != len(node["v"]):
                raise ValueError("Set values collide under Python equality")
    return visit(graph["root"])

datetime_type = datetime.datetime
date_type = datetime.date
state = options["seed"]
pinned_seconds = 946684800

def shared_random():
    global state
    state = (1664525 * state + 1013904223) & 0xffffffff
    return state / 4294967296

def reset_random():
    global state
    if options["pinClock"]:
        state = options["seed"]
        random.seed(state)

if options["pinClock"]:
    class PinnedDatetime(datetime_type):
        @classmethod
        def now(cls, tz=None):
            return cls.fromtimestamp(pinned_seconds, tz)
        @classmethod
        def utcnow(cls):
            return cls.fromtimestamp(pinned_seconds, datetime.timezone.utc).replace(tzinfo=None)

    class PinnedDate(date_type):
        @classmethod
        def today(cls):
            return cls.fromtimestamp(pinned_seconds)

    datetime.datetime = PinnedDatetime
    datetime.date = PinnedDate
    time.time = lambda: pinned_seconds
    time.time_ns = lambda: pinned_seconds * 1000000000
    random.random = shared_random
    random._inst.random = shared_random
    reset_random()

@contextlib.contextmanager
def capture_fds():
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        streams = [sys.stdout, sys.stderr]
        saved = [os.dup(fd) for fd in (1, 2)]
        try:
            for stream in streams:
                stream.flush()
            os.dup2(out.fileno(), 1)
            os.dup2(err.fileno(), 2)
            yield out, err
        finally:
            for stream in streams:
                stream.flush()
            for fd, old in zip((1, 2), saved):
                os.dup2(old, fd)
                os.close(old)

def exported(module, name):
    func = getattr(module, name)
    if not callable(func):
        raise TypeError(name + " is not callable")
    return func

def observe(invoke, resolve_awaitable):
    reset_random()
    with capture_fds() as (out, err):
        thrown = None
        try:
            value = invoke()
            if resolve_awaitable and inspect.isawaitable(value):
                async def await_result():
                    return await value
                value = asyncio.run(await_result())
        except Exception as error:
            thrown = error
        if thrown is None:
            result = {"kind": "return", "value": to_graph(value)}
        else:
            result = {"kind": "throw", "type": type(thrown).__qualname__}
            if options["messages"]:
                result["message"] = str(thrown)
        if out.tell() + err.tell() > 8 * 1024 * 1024:
            raise ValueError("Captured stdout and stderr exceeded 8 MiB in one call")
        out.seek(0)
        err.seek(0)
        outcome = {"result": result, "stdout": base64.b64encode(out.read()).decode("ascii"),
                   "stderr": base64.b64encode(err.read()).decode("ascii")}
    return outcome, (thrown, value if thrown is None else None)

def run_tests(module, targets, args):
    entries = []
    active = False
    capture_failure = None

    def wrap(name, func):
        if inspect.iscoroutinefunction(func):
            raise ValueError("Test-suite capture currently requires synchronous exports")
        signature = inspect.signature(func)

        @functools.wraps(func)
        def wrapper(*args, **kwargs):
            nonlocal active, capture_failure
            if active:
                return func(*args, **kwargs)
            active = True
            try:
                bound = signature.bind(*args, **kwargs)
                if bound.kwargs:
                    raise ValueError("Keyword-only arguments cannot be replayed as positional arguments")
                ordered_args = to_graph(bound.args)
                outcome, (error, value) = observe(lambda: func(*args, **kwargs), False)
                entries.append({"input": {"target": name, "args": ordered_args}, "outcome": outcome})
            except Exception as error:
                capture_failure = error
                raise
            finally:
                active = False
            if error is not None:
                raise error
            return value
        return wrapper

    for target in targets:
        setattr(module, target, wrap(target, exported(module, target)))

    sys.argv = args[1:] if args[0] == "-m" else args
    try:
        if args[0] == "-m":
            runpy.run_module(args[1], run_name="__main__", alter_sys=True)
        else:
            runpy.run_path(args[0], run_name="__main__")
    except SystemExit as exit:
        if exit.code not in (None, 0):
            raise RuntimeError("Original test suite failed: " + str(exit.code)) from exit
    if capture_failure is not None:
        raise RuntimeError("Original test suite contained an unsupported captured call") from capture_failure
    if not entries:
        raise RuntimeError("The original test suite did not call the configured exports")
    return entries

sys.path.insert(0, os.getcwd())
with capture_fds() as (boot_out, boot_err):
    diagnostics = os.fdopen(os.dup(2), "w", encoding="utf-8")
    try:
        module = importlib.import_module(request["module"])
        entries = []
        for item in request["inputs"]:
            args = from_graph(item["args"])
            func = exported(module, item["target"])
            outcome, _ = observe(lambda: func(*args), True)
            entries.append({"input": item, "outcome": outcome})
        if "tests" in request:
            entries.extend(run_tests(module, request["targets"], request["tests"]))
    except BaseException:
        import traceback
        traceback.print_exc(file=diagnostics)
        diagnostics.flush()
        boot_err.seek(0)
        boot_out.seek(0)
        failure_output = boot_err.read(4000) + boot_out.read(4000)
    else:
        failure_output = None
    finally:
        diagnostics.close()
if failure_output is not None:
    sys.stderr.write(failure_output.decode("utf-8", "replace"))
    sys.exit(1)
emit(entries)
`;
