"""Error types shared by the optional integrations backend.

All errors carry an HTTP status code and a message safe to return to clients
(they must never contain secret values, tokens or raw stack traces).
"""


class IntegrationError(Exception):
    """Base error mapped to ``{"detail": message}`` by the router."""

    status_code = 400

    def __init__(self, detail, status_code=None):
        super().__init__(detail)
        self.detail = detail
        if status_code is not None:
            self.status_code = status_code


class NotFoundError(IntegrationError):
    status_code = 404


class ConfigValidationError(IntegrationError):
    status_code = 400


class UnknownIntegrationType(NotFoundError):
    pass


class StorageError(IntegrationError):
    status_code = 503


class HostingError(IntegrationError):
    status_code = 502
