"""A stand-in for the three GitHub addresses that a sign-in uses.

It refuses what GitHub refuses: a wrong secret, a code used twice, another
redirect address, and a PKCE verifier that does not match.

    python backend/tests/fake_github.py 9100

runs it for the browser tests, where /login/oauth/authorize asks who you are.
"""

import base64
import hashlib
import json
import secrets
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

CLIENT_ID = "test-client"
CLIENT_SECRET = "test-secret"
PEOPLE = {"alice": 101, "bob": 202}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        query = {name: values[0] for name, values in parse_qs(url.query).items()}
        if url.path == "/login/oauth/authorize":
            if query.get("client_id") != CLIENT_ID or "scope" in query:
                return self._send(400, "text/plain", "bad request")
            links = "".join(
                f'<p><a href="{self._grant(login, query)}">Continue as {login}</a></p>'
                for login in PEOPLE)
            back = query["redirect_uri"] + "?" + urlencode(
                {"error": "access_denied", "state": query["state"]})
            return self._send(200, "text/html", f'{links}<p><a href="{back}">Cancel</a></p>')
        if url.path == "/user":
            login = self.server.tokens.get(self.headers.get("Authorization", "")[7:])
            if login:
                return self._json({"id": PEOPLE[login], "login": login})
        self._send(401, "text/plain", "no")

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        form = {name: values[0] for name, values in parse_qs(body).items()}
        grant = self.server.codes.pop(form.get("code"), None)
        digest = hashlib.sha256(form.get("code_verifier", "").encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
        if (not grant or form.get("client_secret") != CLIENT_SECRET
                or challenge != grant["challenge"] or form.get("redirect_uri") != grant["redirect_uri"]):
            return self._json({"error": "bad_verification_code"})
        token = "gho_" + secrets.token_hex(8)
        self.server.tokens[token] = grant["login"]
        self._json({"access_token": token, "scope": "", "token_type": "bearer"})

    def _grant(self, login, query):
        code = secrets.token_hex(8)
        self.server.codes[code] = {"login": login, "challenge": query["code_challenge"],
                                   "redirect_uri": query["redirect_uri"]}
        return query["redirect_uri"] + "?" + urlencode({"code": code, "state": query["state"]})

    def _json(self, value):
        self._send(200, "application/json", json.dumps(value))

    def _send(self, status, kind, text):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.end_headers()
        self.wfile.write(text.encode())

    def log_message(self, *args):
        pass


def make_server(port=0):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.codes, server.tokens = {}, {}
    return server


if __name__ == "__main__":
    make_server(int(sys.argv[1])).serve_forever()
