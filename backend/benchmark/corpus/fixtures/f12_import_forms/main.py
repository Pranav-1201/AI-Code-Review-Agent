"""Uses translate() only through its alias, and md5 only through its name."""
from hashlib import md5

from pkg.text import translate as _


def main():
    print(_("hello"), md5(b"x").hexdigest())


if __name__ == "__main__":
    main()
