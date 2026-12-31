"""Runs the cells of a notebook, one after another, in one Python.

Started by Vektora with `python -c`, in the folder of the notebook. It reads a JSON
object per line from its input, and writes one per line to its output, after a mark that
tells its lines from what a program started by a cell prints there by itself.
"""

import sys

# the folder of the notebook goes back at the end: a file there called `json.py` is of
# the notebook, and not of this program
sys.path[:] = [place for place in sys.path if place]

import ast
import asyncio
import base64
import builtins
import inspect
import io
import json
import linecache
import os
import queue
import shlex
import signal
import subprocess
import threading
import traceback
import types

MARK = sys.argv[1].encode()
OWN = sys._getframe().f_code.co_filename

commands = os.fdopen(os.dup(0), "rb")
answers = os.fdopen(os.dup(1), "wb")
nothing = os.open(os.devnull, os.O_RDONLY)
os.dup2(nothing, 0)
os.close(nothing)

lock = threading.RLock()
cells = queue.Queue()
is_running = threading.Event()


def send(kind, **fields):
    text = json.dumps({"type": kind, **fields}, ensure_ascii=False, default=str)

    with lock:
        answers.write(MARK + text.encode("utf-8", "replace") + b"\n")
        answers.flush()


class Printed(io.RawIOBase):
    """What is printed, sent as it comes."""

    def __init__(self, name, number):
        self.label = name
        self.number = number

    def writable(self):
        return True

    def fileno(self):
        return self.number

    def write(self, data):
        data = bytes(data)

        if data:
            send("stream", name=self.label, text=data.decode("utf-8", "replace"))

        return len(data)


def printer(name, number):
    return io.TextIOWrapper(
        Printed(name, number),
        encoding="utf-8",
        errors="replace",
        line_buffering=True,
        newline="",
    )


# --- what a value looks like ---

WAYS = (
    ("_repr_html_", "text/html"),
    ("_repr_markdown_", "text/markdown"),
    ("_repr_latex_", "text/latex"),
    ("_repr_svg_", "image/svg+xml"),
    ("_repr_png_", "image/png"),
    ("_repr_jpeg_", "image/jpeg"),
    ("_repr_json_", "application/json"),
)


def way_of(value, name):
    # a class has the way of its objects, and is none of them
    if inspect.isclass(value):
        return None

    try:
        way = getattr(value, name, None)

        return way() if callable(way) else None
    except Exception:
        return None


def bundle(value):
    data = {}
    whole = way_of(value, "_repr_mimebundle_")

    if isinstance(whole, tuple):
        whole = whole[0]
    if isinstance(whole, dict):
        data.update(whole)

    for name, kind in WAYS:
        if kind in data:
            continue

        said = way_of(value, name)

        if isinstance(said, tuple):
            said = said[0]
        if said is not None:
            data[kind] = said

    data.setdefault("text/plain", repr(value))

    return {
        kind: base64.b64encode(said).decode() if isinstance(said, bytes) else said
        for kind, said in data.items()
        if said is not None
    }


def display(*values, raw=False, **_):
    """Shows values the best way each one has."""
    for value in values:
        send("display", data=value if raw else bundle(value))


def clear_output(wait=False):
    """Takes away what the cell has shown so far."""
    send("clear", wait=bool(wait))


def shown_as(name, way, kind):
    """A class of `IPython.display`: a text, or some bytes, of a kind."""

    def init(self, data=None, url=None, filename=None, **_):
        if data is None and filename:
            with open(filename, "rb") as file:
                data = file.read()
        if isinstance(data, bytes) and way not in ("_repr_png_", "_repr_jpeg_"):
            data = data.decode("utf-8")

        self.data = data
        self.url = url

    return type(
        name,
        (),
        {
            "__init__": init,
            "__repr__": lambda self: f"<{name}>",
            way: lambda self: self.data,
        },
    )


def give_display():
    """`IPython.display` works with IPython installed, and without it."""
    try:
        import IPython.display as module
    except ImportError:
        package = types.ModuleType("IPython")
        module = types.ModuleType("IPython.display")
        package.display = module
        package.get_ipython = lambda: None

        for name, way, kind in (
            ("HTML", "_repr_html_", "text/html"),
            ("Markdown", "_repr_markdown_", "text/markdown"),
            ("Latex", "_repr_latex_", "text/latex"),
            ("SVG", "_repr_svg_", "image/svg+xml"),
            ("Image", "_repr_png_", "image/png"),
            ("JSON", "_repr_json_", "application/json"),
        ):
            setattr(module, name, shown_as(name, way, kind))

        sys.modules["IPython"] = package
        sys.modules["IPython.display"] = module

    module.display = display
    module.clear_output = clear_output


# --- figures ---

BACKEND = "vektora_figures"


def show_figures(*_, **__):
    """Shows the figures of matplotlib that are open, and closes them."""
    pyplot = sys.modules.get("matplotlib.pyplot")

    if pyplot is None:
        return

    for number in pyplot.get_fignums():
        figure = pyplot.figure(number)
        picture = io.BytesIO()
        figure.savefig(picture, format="png", bbox_inches="tight")
        send(
            "display",
            data={
                "image/png": base64.b64encode(picture.getvalue()).decode(),
                "text/plain": repr(figure),
            },
        )

    pyplot.close("all")


class Figures:
    """The backend of matplotlib: it draws in memory, and is made when it is asked for."""

    @staticmethod
    def find_spec(name, path=None, target=None):
        if name != BACKEND:
            return None

        from importlib.machinery import ModuleSpec

        return ModuleSpec(name, Figures)

    @staticmethod
    def create_module(spec):
        return None

    @staticmethod
    def exec_module(module):
        from matplotlib.backends.backend_agg import FigureCanvasAgg

        module.FigureCanvas = FigureCanvasAgg
        module.show = show_figures


# --- what is of Jupyter, and not of Python ---

SILENT = {"autoreload", "config", "load_ext", "matplotlib", "reload_ext"}


def shell(command):
    """Runs a command of the shell and prints what it says."""
    options = {} if os.name == "nt" else {"start_new_session": True}
    process = subprocess.Popen(
        command,
        shell=isinstance(command, str),
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        **options,
    )

    def read():
        for line in process.stdout:
            print(line.decode("utf-8", "replace").replace("\r\n", "\n"), end="")

    reader = threading.Thread(target=read, daemon=True)
    reader.start()

    try:
        while True:
            try:
                process.wait(0.1)
                break
            except subprocess.TimeoutExpired:
                pass
    except BaseException:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(process.pid)],
                capture_output=True,
            )
        else:
            os.killpg(process.pid, signal.SIGKILL)
        raise

    reader.join(2)


def magic(line):
    """Runs a line that starts with `%`."""
    name, _, rest = line.partition(" ")

    if name in SILENT:
        return
    if name == "pip":
        shell([sys.executable, "-m", "pip", *shlex.split(rest, posix=os.name != "nt")])
    elif name == "cd":
        os.chdir(os.path.expanduser(rest.strip().strip("\"'")))
        print(os.getcwd())
    elif name == "pwd":
        print(os.getcwd())
    else:
        raise NameError(f"%{name} is of Jupyter, and does not work here")


def without_jupyter(source):
    """Makes calls of the lines that start with `!` or `%`.

    It is only for a text that is not Python as it is: such a line may be a part of it.
    """
    lines = []

    for line in source.split("\n"):
        text = line.lstrip()
        blank = line[: len(line) - len(text)]

        if text.startswith("!"):
            line = f"{blank}__vektora__.shell({text[1:].strip()!r})"
        elif text.startswith("%") and not text.startswith("%%"):
            line = f"{blank}__vektora__.magic({text[1:].strip()!r})"

        lines.append(line)

    return "\n".join(lines)


def parse(source, name):
    try:
        return ast.parse(source, name)
    except SyntaxError:
        changed = without_jupyter(source)

        if changed == source:
            raise

        return ast.parse(changed, name)


# --- cells ---

page = types.ModuleType("__main__")
page.__builtins__ = builtins
page.__vektora__ = types.SimpleNamespace(magic=magic, shell=shell)
page.display = display
sys.modules["__main__"] = page

loop = None


def evaluate(code):
    global loop

    value = eval(code, page.__dict__)

    # a cell may wait for something with no function around it
    if code.co_flags & inspect.CO_COROUTINE:
        if loop is None:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)

        return loop.run_until_complete(value)

    return value


def run(source, name):
    linecache.cache[name] = (
        len(source),
        None,
        [f"{line}\n" for line in source.split("\n")],
        name,
    )

    if "IPython" in source:
        give_display()

    tree = parse(source, name)
    last = None
    flags = ast.PyCF_ALLOW_TOP_LEVEL_AWAIT

    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = ast.Expression(tree.body.pop().value)

    if tree.body:
        evaluate(compile(tree, name, "exec", flags))
    if last is not None:
        value = evaluate(compile(last, name, "eval", flags))

        # what ends in `;` is not shown
        if value is not None and not source.rstrip().endswith(";"):
            page._ = value
            send("result", data=bundle(value))


def explain(error):
    place = error.__traceback__

    # where this program calls the cell says nothing to who wrote it
    while place and place.tb_frame.f_code.co_filename == OWN:
        place = place.tb_next

    # a text that cannot be read failed before it was run
    if isinstance(error, SyntaxError) and place and place.tb_frame.f_code.co_filename == ast.__file__:
        place = None

    said = traceback.TracebackException(type(error), error, place)
    said.stack[:] = [
        frame
        for frame in said.stack
        if frame.filename != OWN or frame.name not in ("evaluate", "magic", "shell")
    ]
    lines = "".join(said.format()).rstrip("\n").split("\n")
    head = type(error).__name__

    for index in range(len(lines) - 1, -1, -1):
        if lines[index].startswith(head):
            lines[index] = f"\x1b[31m{head}\x1b[0m{lines[index][len(head):]}"
            break

    send("error", ename=head, evalue=str(error), traceback=lines)


def ask(*_):
    raise RuntimeError("a notebook cannot ask for a text here: input() does not work")


def listen():
    for line in commands:
        order = json.loads(line)

        if "run" in order:
            cells.put(order["run"])
        elif is_running.is_set():
            if os.name == "nt":
                # it wakes what waits, which `interrupt_main` does not
                signal.raise_signal(signal.SIGINT)
            else:
                signal.pthread_kill(threading.main_thread().ident, signal.SIGINT)

    # the app is gone
    os._exit(0)


def main():
    sys.stdout = printer("stdout", 1)
    sys.stderr = printer("stderr", 2)
    sys.argv[:] = [""]
    sys.path.insert(0, os.getcwd())
    sys.meta_path.insert(0, Figures)
    builtins.input = ask
    os.environ["MPLBACKEND"] = f"module://{BACKEND}"
    threading.Thread(target=listen, daemon=True).start()
    send("ready", version=".".join(map(str, sys.version_info[:3])))

    while True:
        cell = cells.get()
        ok = True

        try:
            try:
                is_running.set()
                run(cell["code"], cell["name"])
                show_figures()
            finally:
                is_running.clear()
        except BaseException as error:
            ok = False
            explain(error)

        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except BaseException:
            pass

        send("done", ok=ok)


main()
