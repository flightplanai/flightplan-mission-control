import io
import logging

from fmc_agent.log import clear_secrets, register_secret, scrub, setup_logging


def test_scrub_masks_registered_secrets_and_patterns():
    register_secret("sk-live-supersecret")
    text = (
        "key=sk-live-supersecret token=fmc_abc123xyz "
        "Authorization: Bearer abcdefgh12345 logger=fmc_agent.runtime pkg=fmc-agent"
    )
    cleaned = scrub(text)
    assert "sk-live-supersecret" not in cleaned
    assert "fmc_abc123xyz" not in cleaned
    assert "abcdefgh12345" not in cleaned
    assert "***" in cleaned
    # Package / logger names are not token-shaped and must stay readable.
    assert "fmc_agent.runtime" in cleaned
    assert "fmc-agent" in cleaned


def test_short_registered_secret_is_ignored():
    register_secret("abc")
    assert scrub("abc def") == "abc def"


def test_setup_logging_is_idempotent_and_scrubs_output():
    stream = io.StringIO()
    logger = setup_logging("INFO", stream=stream)
    setup_logging("INFO", stream=stream)
    fmc_handlers = [h for h in logger.handlers if getattr(h, "_fmc_handler", False)]
    assert len(fmc_handlers) == 1

    register_secret("fmc_registeredtoken12345")
    child = logging.getLogger("fmc_agent.test.scrub")
    child.info("using token fmc_registeredtoken12345 and inline fmc_abc123xyz")
    output = stream.getvalue()
    assert "fmc_registeredtoken12345" not in output
    assert "fmc_abc123xyz" not in output
    assert "fmc_***" in output or "***" in output


def test_clear_secrets_removes_registered_values():
    register_secret("sk-temporary-value")
    assert "sk-temporary-value" not in scrub("x sk-temporary-value y")
    clear_secrets()
    assert "sk-temporary-value" in scrub("x sk-temporary-value y")
