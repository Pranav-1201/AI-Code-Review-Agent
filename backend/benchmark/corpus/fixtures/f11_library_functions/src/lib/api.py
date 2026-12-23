"""An installable library: its callers live in other people's repositories."""
import io
import textwrap


def public_helper():
    """Nothing here calls it. Its users do."""
    return 1


def _really_dead():
    return 2


class Base:
    def run(self):
        return self._parse()

    def _parse(self):
        raise NotImplementedError


class Command(Base):
    def _parse(self):
        """Reached through Base.run, never by name on this class."""
        return self._label

    @property
    def _label(self):
        """Read as an attribute, not called."""
        return "x"

    def _also_dead(self):
        return 3


class _RawBase(io.RawIOBase):
    pass


class _Reader(_RawBase):
    def _checkReadable(self):
        """Overrides a method two levels up, in the standard library."""
        return True


class TextWrapper(textwrap.TextWrapper):
    def _wrap_chunks(self, chunks):
        """The base shares this class's name but is not this class."""
        return chunks


registry = {}


class Group:
    def result_hook(self):
        def register(fn):
            registry[fn.__name__] = fn
            return fn
        return register


group = Group()


@group.result_hook()
def _on_result():
    """Handed to the registry by the decorator."""
    return None
