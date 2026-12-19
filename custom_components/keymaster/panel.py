"""Sidebar panel registration for Keymaster."""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

from homeassistant.core import HomeAssistant

from .const import (
    PANEL_DATA_KEY,
    PANEL_ICON,
    PANEL_TITLE,
    PANEL_URL_PATH,
    PANEL_WEBCOMPONENT,
    STRATEGY_FILENAME,
    STRATEGY_PATH,
)

_LOGGER = logging.getLogger(__name__)

_BUNDLE = Path(__file__).parent / "www" / "generated" / STRATEGY_FILENAME


def _bundle_hash() -> str:
    """Return a short content hash of the built bundle (blocking; run in executor)."""
    try:
        return hashlib.sha256(_BUNDLE.read_bytes()).hexdigest()[:12]
    except OSError:
        return "0"


async def async_register_panel(hass: HomeAssistant) -> None:
    """Register the admin-only sidebar panel once, however many entries set up.

    Never raises: a panel problem must not stop locks from setting up.
    """
    data = hass.data.setdefault(PANEL_DATA_KEY, {"registered": False})
    if data["registered"]:
        return
    # Claim before any await so concurrent entry setups register only once.
    data["registered"] = True
    try:
        from homeassistant.components import panel_custom  # noqa: PLC0415

        digest = await hass.async_add_executor_job(_bundle_hash)
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL_URL_PATH,
            webcomponent_name=PANEL_WEBCOMPONENT,
            sidebar_title=PANEL_TITLE,
            sidebar_icon=PANEL_ICON,
            module_url=f"{STRATEGY_PATH}?v={digest}",
            require_admin=True,
        )
    except Exception:
        data["registered"] = False
        _LOGGER.exception("Could not register the Keymaster sidebar panel")
        return
    _LOGGER.debug("Registered Keymaster sidebar panel")


async def async_remove_panel(hass: HomeAssistant) -> None:
    """Remove the sidebar panel, but only if this integration registered it."""
    data = hass.data.get(PANEL_DATA_KEY)
    if not data or not data["registered"]:
        return
    data["registered"] = False
    try:
        from homeassistant.components import frontend  # noqa: PLC0415

        frontend.async_remove_panel(hass, PANEL_URL_PATH)
    except Exception:
        _LOGGER.exception("Could not remove the Keymaster sidebar panel")
