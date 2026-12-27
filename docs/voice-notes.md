# Tier 3.14 Voice — implementation & integration notes

## Scope and ownership
- Tables `voice_sessions` and `voice_turns` live in `app.models_voice` (auto-discovered by `database.register_extension_models`). No core tables or relationships were altered.
- All routes use full `/api/mc/voice/...` paths on an unprefixed `router` (`tags=["voice"]`), mounted before `core_router`.
- Every endpoint depends on `get_current_user`: agent tokens and unauthenticated callers get `401`. Sessions are scoped to `user_id`; non-owners receive `404` on read, turn creation, sync, end, and delete. Lists are owner-filtered and paginated with an exact `total`.

## Chat routing and reply sync
- In an agent-bound session, each operator turn calls `services.create_message_record` with a `Principal(kind="user", ...)` and `agent_id=session.agent_id` (plus `project_id` when set), commits the message and `VoiceTurn` together, and calls `events.emit_message_created(message)` after commit — identical to core chat.
- `POST /api/mc/voice/sessions/{id}/sync` imports `sender_type='agent'` messages addressed to `session.agent_id` in the direct thread (`project_id IS NULL`, or the session's project when scoped) created since `session.created_at` (with a 2-second clock buffer). Existing `message_id` values are deduplicated, and a `(session_id, message_id)` unique constraint prevents concurrent duplicates. Synced replies become `VoiceTurn(role="agent", source="system")`. Ending a session does not add a system turn, so `turn_count` reflects conversation turns.

## Local-first speech model (no secrets, no cloud API keys)
- The server never receives or processes audio. `GET /api/mc/voice/capabilities` advertises `browser` STT and `browser-local` TTS and explicitly notes that browser speech recognition may send audio to the browser vendor's speech service.
- `web/lib/voice.ts` performs runtime feature detection for `SpeechRecognition` / `webkitSpeechRecognition` and `speechSynthesis`, pure reducer transitions (`idle`, `listening`, `processing`, `ended`, `error`), surrogate-safe TTS truncation, local voice preference, and the typed API client.
- Text composer is always available as a 100% speech-vendor-free fallback. Microphone errors (`not-allowed` / `service-not-allowed`) surface a friendly recovery alert and never throw unhandled errors. Reply polling uses a 3s interval, in-flight lock, and `AbortController`; spoken replies cancel queued audio before speaking and prefer `localService === true` voices.

## Integration notes for lead (shared files intentionally untouched)
1. **Microphone Permissions-Policy:** `web/proxy.ts` currently sends `Permissions-Policy: microphone=()`. Real Chrome microphone capture (including Web Speech recognition) is blocked by that header — during live browser verification it produced our graceful `Microphone access denied` fallback. Allow `microphone=(self)` (at least on `/voice`) if push-to-talk is desired in deployed browsers.
2. **Navigation:** `AppShell.tsx` is owned by lead and was not modified; add a `/voice` nav entry if desired. `/voice` already renders inside `AppShell` and is accessible directly at `/voice`.
