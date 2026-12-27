from app.security_middleware import SlidingWindowRateLimiter


def test_api_security_headers(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["cache-control"] == "no-store"
    assert "default-src 'none'" in response.headers["content-security-policy"]


def test_declared_oversize_auth_body_is_rejected_before_validation(client):
    response = client.post("/api/auth/login", content=b"x" * (33 * 1024), headers={"content-type": "application/json"})
    assert response.status_code == 413
    assert response.json() == {"detail": "Request body too large"}
    assert response.headers["x-content-type-options"] == "nosniff"


def test_setup_rate_limit_returns_retry_after(client):
    payload = {"email": "admin@example.test", "password": "correct-horse-battery", "name": "Admin"}
    statuses = [client.post("/api/auth/setup", json=payload).status_code for _ in range(5)]
    assert statuses[0] == 200
    blocked = client.post("/api/auth/setup", json=payload)
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) >= 1
    assert blocked.json()["detail"] == "Rate limit exceeded; retry later"


def test_sliding_window_limiter_expires_entries():
    limiter = SlidingWindowRateLimiter()
    assert limiter.allow("login:ip", 2, 60, now=100.0) == (True, 0)
    assert limiter.allow("login:ip", 2, 60, now=101.0) == (True, 0)
    allowed, retry = limiter.allow("login:ip", 2, 60, now=102.0)
    assert allowed is False
    assert retry == 58
    assert limiter.allow("login:ip", 2, 60, now=160.0) == (True, 0)
