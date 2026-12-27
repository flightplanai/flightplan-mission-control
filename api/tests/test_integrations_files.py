"""Artifact file API tests: local driver, remote S3 driver (mocked), errors."""

import io
import json
import os
import stat
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

import pytest  # noqa: E402

from test_integrations_common import *  # noqa: F401,F403,E402
from test_integrations_common import make_s3_config, patch_json  # noqa: E402
from api.app.integrations.router import _parse_multipart_fallback  # noqa: E402


def test_stdlib_multipart_fallback_parses_file_and_filename_field():
    boundary = "----fmcTestBoundary"
    body = (
        "--%s\r\n"
        'Content-Disposition: form-data; name="file"; filename="fallback.txt"\r\n'
        "Content-Type: text/plain\r\n\r\n"
        "fallback body\r\n"
        "--%s--\r\n"
    ) % (boundary, boundary)
    filename, content_type, data = _parse_multipart_fallback(
        body.encode("utf-8"), "multipart/form-data; boundary=%s" % boundary
    )
    assert filename == "fallback.txt"
    assert content_type == "text/plain"
    assert data == b"fallback body"

    unnamed = (
        "--%s\r\n"
        'Content-Disposition: form-data; name="file"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
        "abc\r\n"
        "--%s\r\n"
        'Content-Disposition: form-data; name="filename"\r\n\r\n'
        "from-field.bin\r\n"
        "--%s--\r\n"
    ) % (boundary, boundary, boundary)
    filename, content_type, data = _parse_multipart_fallback(
        unnamed.encode("utf-8"), "multipart/form-data; boundary=%s" % boundary
    )
    assert filename == "from-field.bin"
    assert content_type == "application/octet-stream"
    assert data == b"abc"

    with pytest.raises(errors.ConfigValidationError):
        _parse_multipart_fallback(
            ("--%s--\r\n" % boundary).encode("utf-8"),
            "multipart/form-data; boundary=%s" % boundary,
        )


def test_upload_list_download_delete_multipart(client, data_dir):
    upload = client.post(
        "/api/mc/files",
        files={"file": ("hello.txt", b"hello world", "text/plain")},
    )
    assert upload.status_code == 201, upload.text
    meta = upload.json()
    assert meta["filename"] == "hello.txt"
    assert meta["name"] == "hello.txt"
    assert meta["content_type"] == "text/plain"
    assert meta["size"] == 11
    assert meta["driver"] == "local"
    assert meta["uploaded_by"] == "user-1"
    assert "storage_key" not in meta
    assert "path" not in meta
    file_id = meta["id"]

    blob = data_dir / "files" / file_id
    assert blob.exists()
    assert blob.read_bytes() == b"hello world"
    assert stat.S_IMODE(blob.stat().st_mode) == 0o600

    index_path = data_dir / "files_index.json"
    assert index_path.exists()
    assert stat.S_IMODE(index_path.stat().st_mode) == 0o600
    index = json.loads(index_path.read_text(encoding="utf-8"))
    assert index["files"][file_id]["storage_key"] == file_id

    listing = client.get("/api/mc/files")
    assert listing.status_code == 200
    body = listing.json()
    assert body["total"] == 1
    assert len(body["items"]) == 1
    assert body["items"][0]["id"] == file_id
    assert "storage_key" not in body["items"][0]
    assert "path" not in body["items"][0]

    download = client.get("/api/mc/files/%s/download" % file_id)
    assert download.status_code == 200
    assert download.content == b"hello world"
    assert download.headers["content-type"].startswith("text/plain")
    assert "hello.txt" in download.headers["content-disposition"]
    assert "attachment" in download.headers["content-disposition"]
    assert download.headers["x-content-type-options"] == "nosniff"

    metadata = client.get("/api/mc/files/%s" % file_id)
    assert metadata.status_code == 200
    assert metadata.json()["id"] == file_id
    assert metadata.json()["size"] == 11

    deleted = client.delete("/api/mc/files/%s" % file_id)
    assert deleted.status_code == 204
    assert not blob.exists()
    assert client.get("/api/mc/files/%s/download" % file_id).status_code == 404
    assert client.delete("/api/mc/files/%s" % file_id).status_code == 404
    assert client.get("/api/mc/files").json()["total"] == 0


def test_upload_raw_body_with_sanitized_filename(client, data_dir):
    response = client.post(
        "/api/mc/files?filename=../../etc/passwd",
        content=b"raw bytes",
        headers={"content-type": "application/octet-stream"},
    )
    assert response.status_code == 201
    meta = response.json()
    assert meta["filename"] == "passwd"
    assert meta["size"] == 9
    assert meta["content_type"] == "application/octet-stream"
    assert meta["driver"] == "local"
    stored_blob = data_dir / "files" / meta["id"]
    assert stored_blob.exists()
    assert stored_blob.parent == data_dir / "files"


def test_upload_raw_body_with_header_filename_and_default(client):
    first = client.post(
        "/api/mc/files",
        content=b"a,b,c",
        headers={"content-type": "text/csv; charset=utf-8", "x-filename": "data.csv"},
    )
    assert first.status_code == 201
    assert first.json()["filename"] == "data.csv"
    assert first.json()["content_type"] == "text/csv"

    second = client.post("/api/mc/files", content=b"nameless")
    assert second.status_code == 201
    assert second.json()["filename"] == "file"
    assert second.json()["content_type"] == "application/octet-stream"

    empty = client.post("/api/mc/files", content=b"", headers={"x-filename": "empty.bin"})
    assert empty.status_code == 201
    assert empty.json()["size"] == 0
    empty_download = client.get("/api/mc/files/%s/download" % empty.json()["id"])
    assert empty_download.status_code == 200
    assert empty_download.content == b""


def test_list_pagination(client):
    ids = []
    for index in range(3):
        response = client.post(
            "/api/mc/files",
            content=("data-%d" % index).encode(),
            headers={"x-filename": "f%d.txt" % index},
        )
        assert response.status_code == 201
        ids.append(response.json()["id"])

    everything = client.get("/api/mc/files").json()
    assert everything["total"] == 3
    assert len(everything["items"]) == 3
    assert {item["id"] for item in everything["items"]} == set(ids)

    page = client.get("/api/mc/files?limit=1&offset=1").json()
    assert page["total"] == 3
    assert len(page["items"]) == 1

    beyond = client.get("/api/mc/files?limit=10&offset=10").json()
    assert beyond["total"] == 3
    assert beyond["items"] == []

    assert client.get("/api/mc/files?limit=0").status_code == 422
    assert client.get("/api/mc/files?offset=-1").status_code == 422


def test_upload_size_limit_raw_and_multipart(client, monkeypatch):
    monkeypatch.setenv("FMC_MAX_UPLOAD_BYTES", "4")

    raw = client.post(
        "/api/mc/files", content=b"12345", headers={"x-filename": "big.txt"}
    )
    assert raw.status_code == 413
    assert "maximum" in raw.json()["detail"].lower()

    multipart = client.post(
        "/api/mc/files", files={"file": ("big.txt", b"12345", "text/plain")}
    )
    assert multipart.status_code == 413

    ok = client.post(
        "/api/mc/files", content=b"1234", headers={"x-filename": "ok.txt"}
    )
    assert ok.status_code == 201
    assert ok.json()["size"] == 4
    assert client.get("/api/mc/files").json()["total"] == 1


def test_missing_file_errors(client):
    assert client.get("/api/mc/files/does-not-exist/download").status_code == 404
    assert client.get("/api/mc/files/does-not-exist").status_code == 404
    assert client.delete("/api/mc/files/does-not-exist").status_code == 404


def test_local_blob_missing_on_disk_returns_404(client, data_dir):
    upload = client.post(
        "/api/mc/files", content=b"gone", headers={"x-filename": "gone.bin"}
    )
    file_id = upload.json()["id"]
    (data_dir / "files" / file_id).unlink()
    response = client.get("/api/mc/files/%s/download" % file_id)
    assert response.status_code == 404
    assert "missing" in response.json()["detail"].lower()
    # Metadata cleanup still works.
    assert client.delete("/api/mc/files/%s" % file_id).status_code == 204


def test_s3_disabled_falls_back_to_local_even_with_remote_driver(client):
    response = patch_json(
        client,
        "s3",
        {
            "enabled": False,
            "driver": "minio",
            "endpoint": "https://s3.example.test",
            "bucket": "fmc-bucket",
            "access_key": "AKIA-TEST-ACCESS",
            "secret_key": "TEST-SECRET-KEY",
        },
    )
    assert response.status_code == 200
    upload = client.post(
        "/api/mc/files", content=b"local fallback", headers={"x-filename": "f.txt"}
    )
    assert upload.status_code == 201
    assert upload.json()["driver"] == "local"
    assert client.get("/api/mc/files/%s/download" % upload.json()["id"]).content == b"local fallback"


def test_s3_remote_upload_unavailable_graceful(client, monkeypatch):
    make_s3_config(client)

    def unavailable(_full):
        raise errors.StorageError(
            "S3 storage is unavailable: boto3 is not installed. "
            "Install the optional boto3 dependency to use S3-compatible storage."
        )

    monkeypatch.setattr(storage, "make_s3_client", unavailable)
    upload = client.post(
        "/api/mc/files", content=b"remote", headers={"x-filename": "r.txt"}
    )
    assert upload.status_code == 503
    assert "S3" in upload.json()["detail"]
    assert "TEST-SECRET-KEY" not in upload.text
    assert "AKIA-TEST-ACCESS" not in upload.text
    # Listing still works (local metadata index) and nothing was recorded.
    listing = client.get("/api/mc/files")
    assert listing.status_code == 200
    assert listing.json()["total"] == 0


def test_s3_remote_missing_boto3_reports_clearly(client, monkeypatch):
    make_s3_config(client)
    monkeypatch.setattr(storage, "_load_boto3", lambda: (None, None))
    upload = client.post(
        "/api/mc/files", content=b"remote", headers={"x-filename": "r.txt"}
    )
    assert upload.status_code == 503
    assert "boto3" in upload.json()["detail"]
    assert "TEST-SECRET-KEY" not in upload.text


class FakeS3Client:
    def __init__(self):
        self.objects = {}
        self.put_calls = []
        self.get_calls = []
        self.delete_calls = []

    def put_object(self, Bucket, Key, Body, ContentType=None):
        self.objects[(Bucket, Key)] = (bytes(Body), ContentType)
        self.put_calls.append((Bucket, Key, ContentType))
        return {"ETag": '"fake"'}

    def get_object(self, Bucket, Key):
        self.get_calls.append((Bucket, Key))
        if (Bucket, Key) not in self.objects:
            raise KeyError("NoSuchKey")
        return {"Body": io.BytesIO(self.objects[(Bucket, Key)][0])}

    def delete_object(self, Bucket, Key):
        self.delete_calls.append((Bucket, Key))
        self.objects.pop((Bucket, Key), None)
        return {}


def test_s3_remote_upload_download_delete_with_fake_client(client, monkeypatch):
    make_s3_config(client)
    fake = FakeS3Client()
    captured = {}

    def factory(full_cfg):
        captured.update(full_cfg)
        return fake

    monkeypatch.setattr(storage, "make_s3_client", factory)

    upload = client.post(
        "/api/mc/files",
        content=b"remote payload",
        headers={"content-type": "text/plain", "x-filename": "remote.txt"},
    )
    assert upload.status_code == 201, upload.text
    meta = upload.json()
    assert meta["driver"] == "minio"
    assert meta["filename"] == "remote.txt"
    assert "TEST-SECRET-KEY" not in upload.text
    assert "AKIA-TEST-ACCESS" not in upload.text
    assert "storage_key" not in meta
    file_id = meta["id"]

    # Credentials reached the client factory, but never the API response.
    assert captured["secret_key"] == "TEST-SECRET-KEY"
    assert captured["access_key"] == "AKIA-TEST-ACCESS"
    assert captured["endpoint"] == "https://s3.example.test"
    expected_key = "artifacts/%s/remote.txt" % file_id
    assert fake.put_calls == [("fmc-bucket", expected_key, "text/plain")]
    assert fake.objects[("fmc-bucket", expected_key)][0] == b"remote payload"

    listing = client.get("/api/mc/files").json()
    assert listing["total"] == 1
    assert listing["items"][0]["driver"] == "minio"
    assert "TEST-SECRET-KEY" not in json.dumps(listing)

    download = client.get("/api/mc/files/%s/download" % file_id)
    assert download.status_code == 200
    assert download.content == b"remote payload"
    assert download.headers["content-type"].startswith("text/plain")
    assert fake.get_calls == [("fmc-bucket", expected_key)]

    deleted = client.delete("/api/mc/files/%s" % file_id)
    assert deleted.status_code == 204
    assert fake.delete_calls == [("fmc-bucket", expected_key)]
    assert client.get("/api/mc/files").json()["total"] == 0
    assert client.get("/api/mc/files/%s/download" % file_id).status_code == 404


def test_s3_remote_get_delete_errors_graceful(client, monkeypatch):
    make_s3_config(client)
    fake = FakeS3Client()
    monkeypatch.setattr(storage, "make_s3_client", lambda full_cfg: fake)
    upload = client.post(
        "/api/mc/files", content=b"payload", headers={"x-filename": "x.bin"}
    )
    file_id = upload.json()["id"]

    class BrokenClient:
        def get_object(self, **_kwargs):
            raise RuntimeError("connection failed with TEST-SECRET-KEY")

        def delete_object(self, **_kwargs):
            raise RuntimeError("connection failed with TEST-SECRET-KEY")

    monkeypatch.setattr(storage, "make_s3_client", lambda full_cfg: BrokenClient())
    download = client.get("/api/mc/files/%s/download" % file_id)
    assert download.status_code == 503
    assert "TEST-SECRET-KEY" not in download.text
    assert "RuntimeError" in download.json()["detail"]

    delete = client.delete("/api/mc/files/%s" % file_id)
    assert delete.status_code == 503
    assert "TEST-SECRET-KEY" not in delete.text
    # Record is kept when the remote delete fails.
    assert client.get("/api/mc/files").json()["total"] == 1


def test_s3_remote_credentials_cleared_returns_graceful_error(client, monkeypatch):
    make_s3_config(client)
    fake = FakeS3Client()
    monkeypatch.setattr(storage, "make_s3_client", lambda full_cfg: fake)
    upload = client.post(
        "/api/mc/files", content=b"payload", headers={"x-filename": "x.bin"}
    )
    file_id = upload.json()["id"]
    patch_json(client, "s3", {"clear_secret": ["secret_key"]})

    download = client.get("/api/mc/files/%s/download" % file_id)
    assert download.status_code == 503
    assert "secret_key" in download.json()["detail"]
    assert "TEST-SECRET-KEY" not in download.text
    delete = client.delete("/api/mc/files/%s" % file_id)
    assert delete.status_code == 503


def test_file_uploaded_by_from_override(app, client):
    app.dependency_overrides[get_current_user] = lambda: {"email": "other@example.com"}
    upload = client.post("/api/mc/files", content=b"x", headers={"x-filename": "x.txt"})
    assert upload.status_code == 201
    assert upload.json()["uploaded_by"] == "other@example.com"


def test_auth_required_for_files(anon_client, data_dir):
    assert anon_client.get("/api/mc/files").status_code == 401
    assert anon_client.post(
        "/api/mc/files", files={"file": ("a.txt", b"a", "text/plain")}
    ).status_code == 401
    assert anon_client.get("/api/mc/files/abc/download").status_code == 401
    assert anon_client.delete("/api/mc/files/abc").status_code == 401
    # Nothing was written by unauthenticated requests.
    assert not (data_dir / "files_index.json").exists()
