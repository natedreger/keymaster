"""Tests for the Keymaster sidebar panel registration."""

import asyncio
from unittest.mock import AsyncMock, patch

from custom_components.keymaster.const import (
    PANEL_DATA_KEY,
    PANEL_ICON,
    PANEL_TITLE,
    PANEL_URL_PATH,
    PANEL_WEBCOMPONENT,
    STRATEGY_PATH,
)
from custom_components.keymaster.panel import async_register_panel, async_remove_panel

REGISTER = "homeassistant.components.panel_custom.async_register_panel"
REMOVE = "homeassistant.components.frontend.async_remove_panel"


async def test_registers_once_for_two_entries_concurrently(hass) -> None:
    """Concurrent setups register the panel exactly once."""
    with patch(REGISTER, new=AsyncMock()) as reg:
        await asyncio.gather(async_register_panel(hass), async_register_panel(hass))
        await async_register_panel(hass)
    assert reg.await_count == 1


async def test_admin_only_and_versioned_url(hass) -> None:
    """The panel is admin only and its module URL carries a content hash."""
    with (
        patch(REGISTER, new=AsyncMock()) as reg,
        patch("custom_components.keymaster.panel._bundle_hash", return_value="abc123def456"),
    ):
        await async_register_panel(hass)
    kwargs = reg.await_args.kwargs
    assert kwargs["require_admin"] is True
    assert kwargs["frontend_url_path"] == PANEL_URL_PATH
    assert kwargs["webcomponent_name"] == PANEL_WEBCOMPONENT
    assert kwargs["sidebar_title"] == PANEL_TITLE
    assert kwargs["sidebar_icon"] == PANEL_ICON
    assert kwargs["module_url"] == f"{STRATEGY_PATH}?v=abc123def456"


async def test_remove_only_once_and_register_again(hass) -> None:
    """Removal happens once and registration works again afterwards."""
    with patch(REGISTER, new=AsyncMock()) as reg, patch(REMOVE) as rem:
        await async_register_panel(hass)
        await async_remove_panel(hass)
        await async_remove_panel(hass)
        assert rem.call_count == 1
        rem.assert_called_with(hass, PANEL_URL_PATH)
        await async_register_panel(hass)
    assert reg.await_count == 2


async def test_failure_is_logged_not_raised_and_retried(hass, caplog) -> None:
    """A registration failure is logged, undone, and retried on the next call."""
    with patch(REGISTER, new=AsyncMock(side_effect=ValueError("taken"))):
        await async_register_panel(hass)
    assert "Could not register the Keymaster sidebar panel" in caplog.text
    assert hass.data[PANEL_DATA_KEY]["registered"] is False
    with patch(REGISTER, new=AsyncMock()) as reg:
        await async_register_panel(hass)
    assert reg.await_count == 1


async def test_foreign_panel_is_never_removed(hass) -> None:
    """If we failed to register (path taken), removal must not touch the panel."""
    with patch(REGISTER, new=AsyncMock(side_effect=ValueError("taken"))), patch(REMOVE) as rem:
        await async_register_panel(hass)
        await async_remove_panel(hass)
    rem.assert_not_called()


async def test_remove_without_registration_is_noop(hass) -> None:
    """Removing before anything was registered does nothing."""
    with patch(REMOVE) as rem:
        await async_remove_panel(hass)
    rem.assert_not_called()
