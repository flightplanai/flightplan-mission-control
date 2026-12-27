"""Follow-up regressions for credential formats and passphrase-shaped keys."""

from __future__ import annotations

import json

from tests.helpers import auth, create_member, setup_admin


MARKERS = {
    "passphrase": "followup-passphrase-marker-41a7",
    "vault_passphrase": "followup-vault-passphrase-marker-52b8",
    "private_key_pem": "followup-private-key-pem-marker-63c9",
    "password_hash": "followup-password-hash-marker-74da",
    "encryption_key": "followup-encryption-key-marker-85eb",
    "signing_key": "followup-signing-key-marker-96fc",
    "master_key": "followup-master-key-marker-a70d",
    "session_key": "followup-session-key-marker-b81e",
    "secret_access_key": "followup-secret-access-key-marker-c92f",
    "secret_access_key_snake": "followup-secret-access-key-snake-marker-da30",
    "database_pass_phrase": "followup-database-pass-phrase-marker-eb41",
    "compact_passphrase": "followup-compact-passphrase-marker-fc52",
}

FEATURES = {
    "mcp": True,
    "passphrase": MARKERS["passphrase"],
    "nested": {
        "vaultPassphrase": MARKERS["vault_passphrase"],
        "privateKeyPem": MARKERS["private_key_pem"],
        "passwordHash": MARKERS["password_hash"],
        "encryptionKey": MARKERS["encryption_key"],
        "signing_key": MARKERS["signing_key"],
        "masterKey": MARKERS["master_key"],
        "sessionKey": MARKERS["session_key"],
        "secretAccessKey": MARKERS["secret_access_key"],
        "secret_access_key": MARKERS["secret_access_key_snake"],
        "database_pass_phrase": MARKERS["database_pass_phrase"],
        "DATABASEPASSPHRASE": MARKERS["compact_passphrase"],
        "safe": "nested non-secret value",
    },
    "metadata": {
        "contentHash": "sha256:harmless-content-digest",
        "token_count": 11,
        "publicKey": "public-key-identifier",
        "algorithm": "Ed25519",
    },
    "passphrase_policy": "minimum 16 characters",
    "encoded": json.dumps(
        {
            "passphrase": MARKERS["passphrase"],
            "safe": "encoded non-secret value",
            "metadata": {"contentHash": "sha256:encoded-content-digest"},
        }
    ),
}


def _seed_admin_settings(client):
    admin_token = setup_admin(client)["token"]
    response = client.patch(
        "/api/mc/settings",
        json={"instance_name": "Follow-up redaction", "features": FEATURES},
        headers=auth(admin_token),
    )
    assert response.status_code == 200
    assert response.json()["features"] == FEATURES
    return admin_token


def _filtered_features():
    return {
        "mcp": True,
        "nested": {"safe": "nested non-secret value"},
        "metadata": FEATURES["metadata"],
        "passphrase_policy": "minimum 16 characters",
        "encoded": json.dumps(
            {
                "safe": "encoded non-secret value",
                "metadata": {"contentHash": "sha256:encoded-content-digest"},
            },
            separators=(",", ":"),
        ),
    }


def test_member_settings_filter_passphrases_key_formats_and_sensitive_keys(client):
    admin_token = _seed_admin_settings(client)
    member_token = create_member(client)["token"]

    admin_response = client.get("/api/mc/settings", headers=auth(admin_token))
    assert admin_response.status_code == 200
    assert admin_response.json()["features"] == FEATURES

    response = client.get("/api/mc/settings", headers=auth(member_token))
    assert response.status_code == 200
    assert response.json() == {
        "instance_name": "Follow-up redaction",
        "default_model_provider": None,
        "default_model_id": None,
        "timezone": "UTC",
        "features": _filtered_features(),
    }
    for marker in MARKERS.values():
        assert marker not in response.text


def test_export_filters_passphrases_key_formats_and_sensitive_keys(client):
    admin_token = _seed_admin_settings(client)

    response = client.get("/api/mc/export", headers=auth(admin_token))
    assert response.status_code == 200
    assert response.json()["settings"] == {
        "instance_name": "Follow-up redaction",
        "default_model_provider": None,
        "default_model_id": None,
        "timezone": "UTC",
        "features": _filtered_features(),
    }
    for marker in MARKERS.values():
        assert marker not in response.text
