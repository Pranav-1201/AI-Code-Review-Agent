"""Sign in, sign out, and delete the account.

The checks on every request, the cookies and the public address are in
api_guard.py. What is stored is in services/accounts.py.
"""

import hmac
from typing import Optional
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from backend.app import api_guard, github_oauth
from backend.app.services import accounts

router = APIRouter()

# As the browser sees it. The proxy, Caddy or Vite, removes /api.
CALLBACK_PATH = "/api/auth/callback"


class SignInRequest(BaseModel):
    # The page to come back to.
    return_to: str = Field(default="/", max_length=2000)


@router.get("/auth/session")
def session(request: Request):
    """Who is signed in. Always 200, because every page asks."""
    current = request.state.session
    response = JSONResponse({
        "sign_in": github_oauth.configured(),
        "user": {"login": current.login} if current and current.login else None,
    })
    if current is None and api_guard.session_token(request):
        api_guard.clear_cookie(response, api_guard.SESSION_COOKIE)
    return response


@router.post("/auth/sign-in")
def start_sign_in(body: SignInRequest, request: Request):
    api_guard.limit_rate("auth", request)
    if not github_oauth.configured():
        raise HTTPException(status_code=404, detail="Sign-in is not set up on this server.")
    # The guard has checked this header against the site's own addresses.
    origin = request.headers["origin"]
    browser, state, verifier = accounts.begin_sign_in(origin, _local_path(body.return_to))
    response = JSONResponse(
        {"url": github_oauth.authorize_url(state, verifier, origin + CALLBACK_PATH)})
    api_guard.set_cookie(response, api_guard.SIGN_IN_COOKIE, browser, accounts.SIGN_IN_SECONDS)
    return response


@router.get("/auth/callback")
def finish_sign_in(request: Request, code: str = "", state: str = "", error: str = ""):
    """GitHub sends the browser here. The answer is always a page of the site."""
    api_guard.limit_rate("auth", request)
    # One use only: this also deletes it.
    started = accounts.take_sign_in(api_guard.cookie(request, api_guard.SIGN_IN_COOKIE))
    if started is None or not hmac.compare_digest(started["state"].encode(), state.encode()):
        api_guard.log_event("sign_in_failed", request, reason="state")
        return _back("/", "expired")
    if error:
        api_guard.log_event("sign_in_failed", request, reason="refused")
        return _back(started["return_to"], None if error == "access_denied" else "failed")
    try:
        github_id, login = github_oauth.fetch_user(
            code, started["verifier"], started["origin"] + CALLBACK_PATH)
    except github_oauth.SignInError as problem:
        api_guard.log_event("sign_in_failed", request, reason=str(problem))
        return _back(started["return_to"], "failed")

    token = accounts.sign_in(github_id, login, api_guard.session_token(request))
    api_guard.log_event("sign_in", request, user=github_id)
    response = _back(started["return_to"])
    api_guard.set_cookie(response, api_guard.SESSION_COOKIE, token, accounts.USER_SECONDS)
    return response


@router.post("/auth/sign-out")
def sign_out(request: Request):
    current = request.state.session
    if current:
        accounts.end_session(api_guard.session_token(request))
        api_guard.log_event("sign_out", request, user=current.user_id)
    response = JSONResponse({"status": "signed out"})
    api_guard.clear_cookie(response, api_guard.SESSION_COOKIE)
    return response


@router.delete("/account")
def delete_account(request: Request):
    # The guard lets only a signed-in person get here.
    user_id = request.state.session.user_id
    accounts.delete_account(user_id)
    api_guard.log_event("account_deleted", request, user=user_id)
    response = JSONResponse({"status": "deleted"})
    api_guard.clear_cookie(response, api_guard.SESSION_COOKIE)
    return response


def _local_path(target: str) -> str:
    """The path if it is one on this site, or "/".

    A browser reads "//host" and "/\\host" as another site, and drops tabs and
    line breaks before it looks.
    """
    if (not target.startswith("/") or target.startswith("//")
            or "\\" in target or not target.isprintable()):
        return "/"
    return target


def _back(path: str, problem: Optional[str] = None) -> RedirectResponse:
    if problem:
        parts = urlsplit(path)
        query = urlencode([*parse_qsl(parts.query), ("sign-in", problem)])
        path = urlunsplit(("", "", parts.path, query, parts.fragment))
    response = RedirectResponse(path, status_code=303)
    api_guard.clear_cookie(response, api_guard.SIGN_IN_COOKIE)
    return response
