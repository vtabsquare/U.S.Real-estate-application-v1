"""Stable, machine-readable API exceptions without internal stack trace leakage."""

from fastapi import status


class AppError(Exception):
    """Base application error mapped to a safe HTTP JSON response."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = status.HTTP_400_BAD_REQUEST,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code


class AuthenticationError(AppError):
    """Raised when credentials or JWT tokens are missing, invalid, or expired."""

    def __init__(self, message: str = "Authentication required.") -> None:
        super().__init__(
            code="AUTHENTICATION_FAILED",
            message=message,
            status_code=status.HTTP_401_UNAUTHORIZED,
        )


class AuthorizationError(AppError):
    """Raised when an authenticated actor lacks permission or ownership."""

    def __init__(self, message: str = "Access denied.") -> None:
        super().__init__(
            code="FORBIDDEN",
            message=message,
            status_code=status.HTTP_403_FORBIDDEN,
        )


class NotFoundError(AppError):
    """Raised when a resource does not exist or is hidden from the caller."""

    def __init__(self, message: str = "Resource not found.") -> None:
        super().__init__(
            code="NOT_FOUND",
            message=message,
            status_code=status.HTTP_404_NOT_FOUND,
        )


class FeatureDisabledError(AppError):
    """Raised when a blocked or unapproved feature flag is accessed."""

    def __init__(self, feature_name: str) -> None:
        super().__init__(
            code="FEATURE_DISABLED",
            message=f"Feature '{feature_name}' is disabled pending approval.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
