"""Imports that exist for other modules, beside one that is really unused."""
try:
    from functools import cached_property
    from statistics import median
except ImportError:
    class cached_property:
        """Fallback for old interpreters."""
