"""Imports that look unused and are not, beside two that really are."""
from __future__ import annotations

import collections.abc
import os.path
import xml.dom.minidom
from decimal import Decimal
from fractions import Fraction
from json import dumps as dumps
from textwrap import dedent

__all__ = ["Engine", "dedent", "start"]


class Engine:
    def __init__(self, ratio: "Fraction"):
        self.ratio = ratio

    def handlers(self) -> collections.abc.Iterable:
        return ()


def start():
    return Engine(1)
