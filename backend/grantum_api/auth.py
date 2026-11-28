from collections.abc import Callable
from dataclasses import dataclass

import firebase_admin
from firebase_admin import auth, credentials, exceptions
from flask import abort, request

from .config import Settings


@dataclass(frozen=True)
class Identity:
    subject: str
    name: str
    authenticated_at: int = 0


class EmulatorCredential(credentials.Base):
    def get_credential(self):
        from google.auth.credentials import AnonymousCredentials

        return AnonymousCredentials()


def firebase_app_for(settings: Settings):
    name = "grantum-" + settings.firebase_project
    try:
        return firebase_admin.get_app(name)
    except ValueError:
        return firebase_admin.initialize_app(
            EmulatorCredential() if settings.local else credentials.ApplicationDefault(),
            {"projectId": settings.firebase_project},
            name=name,
        )


def firebase_verifier(firebase_app) -> Callable[[str], Identity]:
    def verify(token: str) -> Identity:
        try:
            claims = auth.verify_id_token(token, app=firebase_app, check_revoked=True)
        except (
            auth.InvalidIdTokenError,
            auth.ExpiredIdTokenError,
            auth.RevokedIdTokenError,
            auth.UserDisabledError,
            auth.UserNotFoundError,
            ValueError,
        ):
            abort(401, "Sign in again to continue.")
        except exceptions.FirebaseError:
            abort(503, "The identity service is temporarily unavailable.")
        subject = claims.get("uid")
        if not isinstance(subject, str) or not 1 <= len(subject) <= 128:
            abort(401, "The session is invalid.")
        display_name = claims.get("name")
        authenticated_at = claims.get("auth_time")
        return Identity(
            subject,
            str(display_name or "Grantum member")[:120],
            authenticated_at if type(authenticated_at) is int else 0,
        )

    return verify


def request_identity(verifier: Callable[[str], Identity]) -> Identity:
    scheme, separator, token = request.headers.get("Authorization", "").partition(" ")
    if not separator or scheme.lower() != "bearer" or not 1 <= len(token) <= 8192:
        abort(401, "Sign in to continue.")
    return verifier(token)
