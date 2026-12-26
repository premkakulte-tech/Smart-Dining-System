import json
import hashlib
import hmac
import secrets
import time
import threading
from pathlib import Path

CREDENTIAL = (
    Path.home() /
    ".config/cafe88/kitchen-staff-login.json"
)

SESSION_DURATION = 8 * 60 * 60
IDLE_DURATION = 30 * 60
MAX_ATTEMPTS = 5
ATTEMPT_WINDOW = 60
MAX_SESSIONS = 20


class StaffAuth:

    def __init__(self):
        self.config = json.loads(CREDENTIAL.read_text())

        if self.config.get("algorithm") != "pbkdf2-sha256":
            raise ValueError("Unsupported credential format")

        self.sessions = {}
        self.failures = []
        self.lock = threading.Lock()

    def login(self, username, password):
        with self.lock:
            now = time.monotonic()

            self.failures = [
                t for t in self.failures
                if now - t < ATTEMPT_WINDOW
            ]

            if len(self.failures) >= MAX_ATTEMPTS:
                return 429, None

            if (
                not isinstance(username, str)
                or not isinstance(password, str)
                or len(username) > 64
                or len(password) > 1024
            ):
                self.failures.append(now)
                return 401, None

            digest = hashlib.pbkdf2_hmac(
                "sha256",
                password.encode(),
                bytes.fromhex(self.config["salt"]),
                self.config["iterations"],
                dklen=32
            )

            if (
                username != self.config["username"]
                or not hmac.compare_digest(
                    digest.hex(),
                    self.config["password_hash"]
                )
            ):
                self.failures.append(now)
                return 401, None

            self.failures.clear()
            self.prune(now)

            if len(self.sessions) >= MAX_SESSIONS:
                return 429, None

            token = secrets.token_urlsafe(32)

            self.sessions[token] = {
                "created": now,
                "last_seen": now
            }

            return 200, token

    def prune(self, now):
        self.sessions = {
            token: session
            for token, session in self.sessions.items()
            if now - session["created"] < SESSION_DURATION
            and now - session["last_seen"] < IDLE_DURATION
        }

    def verify(self, token):
        if not isinstance(token, str):
            return False

        with self.lock:
            now = time.monotonic()
            self.prune(now)

            session = self.sessions.get(token)

            if session is None:
                return False

            session["last_seen"] = now
            return True

    def logout(self, token):
        if isinstance(token, str):
            with self.lock:
                self.sessions.pop(token, None)
