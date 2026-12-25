"""Sign-in with GitHub: https://docs.github.com/apps/oauth-apps.

The browser only carries the short-lived code. The exchange for a token happens
here, and the token is used for one request, "who is this?", and then dropped.
No scope is asked for, so the token can read public data only.

ENV (read at call time):
  GITHUB_CLIENT_ID      Both are empty by default, and then sign-in is off.
  GITHUB_CLIENT_SECRET
  GITHUB_WEB_URL        Default https://github.com
  GITHUB_API_URL        Default https://api.github.com. Tests point both at a
                        stand-in.
"""

import base64
import hashlib
import json
import os
import urllib.request
from urllib.parse import urlencode

_TIMEOUT_SECONDS = 10
_MAX_ANSWER_BYTES = 64 * 1024


class SignInError(RuntimeError):
    """GitHub did not confirm who this is. The text never holds a secret."""


def _env(name: str, default: str = "") -> str:
    return os.getenv(name, "").strip() or default


def configured() -> bool:
    return bool(_env("GITHUB_CLIENT_ID") and _env("GITHUB_CLIENT_SECRET"))


def authorize_url(state: str, verifier: str, redirect_uri: str) -> str:
    """Where to send the browser."""
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    query = urlencode({
        "client_id": _env("GITHUB_CLIENT_ID"),
        "redirect_uri": redirect_uri,
        "state": state,
        "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii"),
        "code_challenge_method": "S256",
    })
    return f"{_env('GITHUB_WEB_URL', 'https://github.com')}/login/oauth/authorize?{query}"


def fetch_user(code: str, verifier: str, redirect_uri: str) -> tuple:
    """(id, login) of the person GitHub gave this code to."""
    answer = _ask(
        f"{_env('GITHUB_WEB_URL', 'https://github.com')}/login/oauth/access_token",
        body=urlencode({
            "client_id": _env("GITHUB_CLIENT_ID"),
            "client_secret": _env("GITHUB_CLIENT_SECRET"),
            "code": code,
            "code_verifier": verifier,
            "redirect_uri": redirect_uri,
        }).encode("ascii"))
    token = answer.get("access_token")
    if not isinstance(token, str) or not token:
        # A refused code is a 200 with an error in it.
        raise SignInError("GitHub refused the code")

    user = _ask(f"{_env('GITHUB_API_URL', 'https://api.github.com')}/user",
                headers={"Authorization": f"Bearer {token}"})
    github_id, login = user.get("id"), user.get("login")
    # bool is an int in Python.
    if type(github_id) is not int or not isinstance(login, str) or not login:
        raise SignInError("GitHub sent no usable profile")
    return github_id, login[:100]


def _ask(url: str, body: bytes = None, headers: dict = None) -> dict:
    request = urllib.request.Request(url, data=body, headers={
        "Accept": "application/json", "User-Agent": "code-review-app", **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=_TIMEOUT_SECONDS) as response:
            answer = json.loads(response.read(_MAX_ANSWER_BYTES))
    except (OSError, ValueError) as error:   # HTTPError and a timeout are OSErrors
        raise SignInError(f"GitHub request failed: {type(error).__name__}") from None
    if not isinstance(answer, dict):
        raise SignInError("GitHub sent an unexpected answer")
    return answer
