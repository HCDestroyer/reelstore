#!/usr/bin/env python3
"""Mouse and keyboard on an X display through XTest (what xdotool does), for machines without xdotool.
   xtest.py click X Y | key NAME | type TEXT | focus TITLE      (DISPLAY must be set; "\\n" in TEXT is Enter)"""
import os
import sys
import time
from Xlib import X, XK, display
from Xlib.ext import xtest

d = display.Display(os.environ["DISPLAY"])


def tap(keysym_name):
    code = d.keysym_to_keycode(XK.string_to_keysym(keysym_name))
    xtest.fake_input(d, X.KeyPress, code)
    xtest.fake_input(d, X.KeyRelease, code)
    d.sync()


def find(win, name):
    """The window whose title is `name` (there is no window manager here to give the program the keyboard focus)."""
    try:
        title = win.get_wm_name() or ""
    except Exception:
        title = ""
    if title == name:
        return win
    for child in win.query_tree().children:
        found = find(child, name)
        if found:
            return found
    return None


def main():
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == "click":
        xtest.fake_input(d, X.MotionNotify, x=int(args[0]), y=int(args[1]))
        d.sync()
        time.sleep(0.03)
        xtest.fake_input(d, X.ButtonPress, 1)
        xtest.fake_input(d, X.ButtonRelease, 1)
        d.sync()
    elif cmd == "focus":
        win = find(d.screen().root, args[0])
        if win is None:
            sys.exit("no window called " + args[0])
        win.set_input_focus(X.RevertToParent, X.CurrentTime)
        d.sync()
    elif cmd == "key":
        # "ctrl+q": modifiers are held while the last key is tapped
        parts = args[0].split("+")
        mods = [{"ctrl": "Control_L", "shift": "Shift_L", "alt": "Alt_L"}[m] for m in parts[:-1]]
        codes = [d.keysym_to_keycode(XK.string_to_keysym(m)) for m in mods]
        for c in codes:
            xtest.fake_input(d, X.KeyPress, c)
        tap(parts[-1])
        for c in reversed(codes):
            xtest.fake_input(d, X.KeyRelease, c)
        d.sync()
    elif cmd == "type":
        for ch in args[0].replace("\\n", "\n"):
            tap("Return" if ch == "\n" else ch)
            time.sleep(0.06)
    else:
        sys.exit("unknown command")


main()
