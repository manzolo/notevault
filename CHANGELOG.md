# Changelog

## [0.17.1] - 2026-12-26
### Security
- **2FA bypass fixed**: the 5-minute partial token returned by login before the TOTP step was accepted as a full session token by every authenticated endpoint, so knowing the password was enough to skip 2FA. It is now valid only for `POST /api/auth/totp/verify`. Affected versions: 0.4.0 to 0.17.0. Reported by Ugur Celik (@ucsurf).
- **Audit log**: request bodies under `/api/auth/` are no longer logged. Until now they contained plaintext passwords, TOTP secrets and tokens: after upgrading, purge the old backend logs and rotate the credentials they may contain.

## [0.17.0] - 2026-08-11
### Added
- **Personal Access Tokens** for programmatic API access: create and manage `nvp_`-prefixed API tokens from Settings → **API tokens**. Each token has a scope — **read only** (GET/HEAD/OPTIONS, anything else returns 403) or **read and write** — and an expiry chosen at creation (30/90/365 days or never). The plaintext value is shown exactly once; only a SHA-256 hash is stored (new `personal_access_tokens` table, migration 043). Max 25 tokens per user.
- Token list in Settings shows name, `nvp_…` prefix, scope badge, expiry (expired tokens stay listed and marked) and last use, with per-token and "revoke all" buttons.
- PATs authenticate like a Bearer JWT (`Authorization: Bearer nvp_...`) but are rejected on credential-management endpoints (change password, TOTP setup/disable, trusted devices, token management itself). Unlike trusted devices, PATs deliberately **survive password changes** — they are meant for long-lived automations.
### Changed
- Rate limiting: PAT requests are keyed per-token (`pat:{hash}`) instead of silently falling back to the client IP.
- Audit log: `/me/tokens` request bodies are redacted as defense-in-depth.

## [0.16.15] - 2026-07-26
### Added
- 2FA: **"Remember this device"** checkbox on the TOTP step of the login form. A remembered browser skips the 6-digit code for 60 days (`TRUSTED_DEVICE_EXPIRE_DAYS`, `0` disables it) — the account password is still required at every login. The window slides forward on each use, so an actively used browser never asks again.
- Settings: new **Trusted devices** section listing every remembered browser (label from the User-Agent, expiry, last use) with per-device and "revoke all" buttons. The current browser is badged.
- New `trusted_devices` table (migration 042). Tokens are opaque, generated server-side and persisted only as a SHA-256 hash.
- Trusted devices are revoked automatically on password change and when 2FA is disabled.
- `ACCESS_TOKEN_EXPIRE_DAYS` (default `7`) is now documented in `.env.example` / `.env.prod.example`.
### Changed
- CI: bumped the deprecated Node 20 GitHub Actions to their latest majors.
### Fixed
- Deploy: dropped the redundant `alembic upgrade` from `deploy-update` (the entrypoint already runs migrations).

## [0.16.14] - 2026-06-21
### Added
- Attachments: per-note **folder organization**. Create nested folders inside a note, drag attachments into them, and drag folders to reorder or nest (file-manager style). Folders start collapsed; subfolders render before files. New `attachment_folders` table (migrations 040 + 041) and `folder_id` on attachments.
- Attachments: **download a folder as a zip** (recursive, preserving the subfolder structure).
- Attachments: **temporary alphabetical sort** toggle in the folder view (view-only, does not change the saved manual order).
- Shared notes: the public share page now renders the attachment folder tree (read-only), with subfolders shown before files.
### Fixed
- Attachments: moving, nesting, or reordering a folder into a destination that already contains a folder with the same name now returns a clear `409 Conflict` instead of crashing with a `500` (unhandled unique-constraint violation). The folder view surfaces the error and re-syncs instead of breaking.

## [0.16.13] - 2026-05-13
### Changed
- Moved "Recenti" out of the folder tree into a standalone pill filter above the note list; clicking the active pill deactivates it (returning to all notes). This fixes the broken back-navigation when entering a note from the Recents view.
### Fixed
- i18n: `events.close` missing translation in Italian locale (`EventFormModal` now uses `common.close`).

## [0.16.12] - 2026-05-13
### Added
- Secrets: new `PUT /api/notes/{note_id}/secrets/{secret_id}` endpoint for editing secret fields and value; pencil button in SecretViewer opens inline edit form.
### Fixed
- Recenti ordering: any write operation on tasks, secrets, events, bookmarks, or note fields now touches `note.updated_at`, bumping the note to the top of the Recent list.
- DateTimePicker: typing hours no longer causes focus to jump to the selected calendar day; added `requestAnimationFrame` focus restoration after react-datepicker's imperative `.focus()` call.
- DateTimePicker: calendar popup height no longer changes when navigating months (`fixedHeight`).
- DateTimePicker: added "Oggi / Today" button in the custom header to navigate back to the current month without changing the selected date.

## [0.16.11] - 2026-05-12
### Fixed
- FolderTree: "Recenti" now appears before "Senza cartella" in the sidebar folder list.

## [0.16.10] - 2026-05-12
### Fixed
- NoteCard: folder badge now always appears before tag badges in the metadata strip.

## [0.16.9] - 2026-05-12
### Fixed
- Bookmark title: clearing the title field and saving now correctly sends an empty string to the backend. Same `|| undefined` coercion bug as v0.16.8 description fix.

## [0.16.8] - 2026-05-12
### Fixed
- Attachment and bookmark description: clearing the description field and saving now correctly sends an empty string to the backend. Previously `description || undefined` coerced `""` to `undefined`, causing the PATCH/PUT to omit the field and leave the old value intact.

## [0.16.7] - 2026-05-12
### Added
- Recently Modified notes view: new "Recenti" / "Recently Modified" entry in the sidebar FolderTree. When selected, notes are sorted by last modification date (`updated_at DESC`) without pinned-note priority, making it easy to find the last edited note regardless of folder or pin status. New `sort=recent` query parameter on `GET /api/notes`.

## [0.16.6] - 2026-05-06
### Added
- Secrets FTS search: searching by secret name, username, or URL now returns the containing note with an amber badge showing the matched secret name. Encrypted values are never indexed. Migration 039 adds `fts_vector` column + trigger on `secrets` table.

## [0.16.5] - 2026-05-05
### Fixed
- Modal and ShareModal: removed backdrop-click-to-close to prevent accidental data loss when switching back to the browser window.

## [0.16.4] - 2026-04-20
### Added
- Codex local release workflow: added `.codex/skills/release-bump/SKILL.md` plus `.codex/commands/bump.md` as a project-local wrapper for patch/minor/major release execution.

### Fixed
- Calendar and MiniCalendar: tasks with a `due_date` are now hidden once marked as completed, so done tasks no longer appear in calendar views.
- Calendar export regression coverage: added backend/frontend tests to ensure completed tasks stay excluded from calendar-related surfaces.

## [0.16.3] - 2026-04-20
### Added
- Journal tree view: new `GET /api/notes/journal-tree` endpoint returns journal entries organized hierarchically by year/month/day for chronological browsing.
- Dashboard journal tab: FolderTree component supports journal mode, allowing users to navigate and select journal entries from a tree structure.

## [0.16.2] - 2026-04-20
### Added
- Calendar export preferences: users can now toggle which categories to include in iCal exports (events, tasks, journal entries, field dates) via Settings page and `PATCH /api/auth/me/calendar-export` endpoint.

## [0.16.1] - 2026-04-20
### Fixed
- Daily journal: `createDailyNote` now correctly sends `locale` parameter to the API for localized note titles.

## [0.16.0] - 2026-04-20
### Added
- Daily Journal: `POST /api/notes/daily` creates or retrieves today's journal note (idempotent), auto-creating `YYYY/YYYY-MM` folder hierarchy.
- Journal dates endpoint `GET /api/notes/journal-dates?month=YYYY-MM` returns ISO dates with journal entries for a given month.
- Adjacent navigation `GET /api/notes/daily/adjacent?date=YYYY-MM-DD` returns prev/next journal note IDs (parallel queries via `asyncio.gather`).
- Note model: `journal_date` DATE column with per-user unique constraint and index (migration 037).
- MiniCalendar: orange dot on journal days; clicking a journal day filters the note list; a selected-day action button opens or creates the journal for that date.
- Note detail page: journal badge with date and prev/next arrow navigation between journal entries.
- Dashboard and Navbar: "Today" button (BookOpen icon) to open or create today's journal note.
- `useJournalDates` hook for month-scoped journal date fetching.
- `ArrowLeftIcon`, `ArrowRightIcon`, `BookOpenIcon` added to icon library.

## [0.15.7] - 2026-04-20
### Added
- Task inline title editing: clicking a non-done task title enters edit mode (indigo underline input); Enter/blur saves, Escape cancels.
- Task delete confirmation: the trash icon now shows a confirm dialog before deleting, consistent with the archive flow.

## [0.15.6] - 2026-04-20
### Fixed
- Task reminders on due_date change: reminders whose trigger window is still in the future are re-armed (`notified_at = NULL`); reminders whose window has already passed are marked skipped (`notified_at = now`) so the scheduler never fires them retrospectively.
- E2E Playwright test: broadened "New Note" selector to match `<button>` in addition to `<a>` (Navbar changed from Link to button in v0.15.5).

## [0.15.5] - 2026-04-20
### Added
- New note pre-selects current folder: both the Navbar "+ New Note" button and the dashboard "+ New Note" button now pass `?category_id=X` when a folder is active, so the Category dropdown is pre-filled on the create form.

### Fixed
- Note body collapse trigger: `useEffect` now depends on `loading` in addition to `note?.content`, so the expand/collapse button correctly appears after the note finishes loading (previously the DOM measurement ran while the spinner was still shown).

## [0.15.4] - 2026-04-20
### Added
- Collapsible note body: long markdown content (>200px) is clamped with a fade gradient and a "Show more / Show less" toggle; short notes render fully without any toggle. i18n in en/it.

## [0.15.3] - 2026-04-19
### Fixed
- DateInfoTooltip: popover now opens rightward (`left-0`) instead of leftward (`right-0`), preventing it from being clipped at the left edge of the screen

## [0.15.2] - 2026-04-19
### Changed
- Mobile layout overhaul: card padding reduced to `p-4 sm:p-6`, vertical gap to `space-y-4 sm:space-y-6`
- Event, Bookmark, Attachment, Secret cards: action buttons moved to bottom row (content takes full width)
- Task rows: 2-line layout (title on line 1, due date + actions on line 2); action buttons always visible on mobile (no hover-only opacity)
- NoteFieldsPanel metadata row (date/link/price/image): replaced cramped flex-wrap with `grid-cols-2`
- Note content card hidden when note has no content (no more "No content" placeholder card)
- CollapsedSection: flex-wrap on button container prevents overflow on narrow screens

## [0.15.1] - 2026-04-19
### Fixed
- Events: clearing end date/time (or description, URL, recurrence rule) and saving was silently ignored; optional fields now send `null` instead of `undefined` so the backend correctly resets them via `model_fields_set`

## [0.15.0] - 2026-04-19
### Changed
- Backend: extracted shared `get_owned_note` FastAPI dependency (`deps.py`), eliminating duplicate note ownership checks from 5 routers (attachments, bookmarks, events, note_fields, secrets, tasks)
- Frontend: introduced generic `useArchivable<T>` hook, replacing 4 copies of the archive/restore/fetchArchived pattern across useAttachments, useSecrets, useTasks, useBookmarks
- Frontend: split `useAttachments.ts` (307 lines) into a facade + `useAttachmentParsers.ts` for ZIP/EML parser functions
- Frontend: extracted paste/drag-and-drop state into `usePasteAndDrop` hook and all note-page modals into `NotePageModals` component (~906 → ~720 lines in note page)

## [0.14.8] - 2026-04-19
### Fixed
- Removed `cursor-help` (arrow + question mark) from tooltip icons (DateInfoTooltip ℹ️, EventPanel reminder bell); replaced with `cursor-default`
- Added missing `cursor-pointer` to the task reminder bell button in TaskPanel

## [0.14.7] - 2026-04-19
### Changed
- Technical Fields: replaced emoji icons (📝 📅 💰) with consistent SVG icons; added a subtle separator line between the key→value row and the metadata sub-row (note, date, link, price, image)
- Secrets: left border accent color now reflects the secret type (violet=password, blue=token, emerald=ssh_key, amber=totp_seed, gray=keystore) instead of always indigo

## [0.14.6] - 2026-04-19
### Fixed
- Mobile navbar: notification bell is now always visible in the header bar next to the hamburger button (was hidden inside the mobile menu)
- Search results: clicking the attachment preview button no longer navigates to the note (added `stopPropagation` + `preventDefault`)

## [0.14.5] - 2026-04-19
### Fixed
- Snooze re-dispatch: when the linked task or event was deleted after the reminder fired (FK set to NULL), the scheduler silently skipped Telegram re-send. Now falls back to the stored notification title/body so Telegram is always re-sent on snooze expiry when `notify_telegram=True`
- Added test `test_snooze_redispatch_deleted_entity_uses_title` to cover this case

## [0.14.4] - 2026-04-18
### Fixed
- `send_telegram`: now checks the HTTP response from the Telegram API and logs errors instead of silently discarding them; if MarkdownV2 is rejected (e.g. unescaped characters in title/note), automatically retries as plain text so the message is always delivered

## [0.14.3] - 2026-04-18
### Added
- Tests: `test_snooze_redispatch_sends_telegram` and `test_snooze_redispatch_skips_telegram_when_false` verify that the scheduler correctly re-sends (or skips) Telegram when a snoozed notification expires, based on the `notify_telegram` flag on the Notification row

## [0.14.2] - 2026-04-18
### Fixed
- `DateTimePicker`: time field now calls `onChange` on every keystroke so the value is captured before the popup closes — previously the time was lost if the user didn't press Enter
- `TaskRemindersSection`: `fetchReminders()` is called after `createReminder()` so the new reminder appears immediately in the open panel without needing to close and reopen the bell
- E2E tests: `notes.spec` and `secrets.spec` now use JWT token injection (`loginViaToken`) instead of UI login to avoid hitting the 10/min login rate limit when all specs run within the same CI minute; CI action is now fully green

## [0.14.1] - 2026-04-18
### Added
- Telegram reminder messages now include a clickable "Apri nota" link to the note, consistent with email reminders (uses `APP_BASE_URL`)
- `test_config.py`: three new tests covering `check_insecure_defaults()` — raises on `SECRET_KEY=changeme`, raises on `MASTER_KEY=changeme`, passes with valid keys

### Fixed
- CI e2e job: `MASTER_KEY=changeme` caused the backend startup check to raise `RuntimeError`, silently exiting the container and timing out the "Wait for backend to be ready" step; replaced with valid base64 keys

## [0.14.0] - 2026-04-18
### Added
- NoteCard drag handle: a grip icon (⠿) appears on hover at the left edge and is the only draggable zone; the rest of the card is now a full-width `Link` so clicking anywhere on the card opens the note
- `GripIcon` added to `Icons.tsx`

### Fixed
- Dragging a NoteCard from the body/link area no longer silently breaks the folder-drop: `draggable={false}` on the `<Link>` prevents the browser from hijacking the drag with the link href
- Drag preview now shows the full card (via `setDragImage`) instead of the tiny grip icon
- Drag handle tooltip corrected from "Drag to reorder" to "Drag to folder"

## [0.13.9] - 2026-04-18
### Fixed
- CI: added `REGISTRATION_ENABLED=true` to both backend and e2e jobs in the GitHub Actions workflow — `conftest.py` registers a test user and was getting 403 because `REGISTRATION_ENABLED` defaults to `false`
- Rate limiter IP fallback now reads `X-Forwarded-For` so per-IP limits work correctly behind Nginx Proxy Manager or any reverse proxy

## [0.13.8] - 2026-04-18
### Fixed
- `make create-user`, `delete-user`, `change-password`: use `$(origin VAR)` instead of `[ -n "$(VAR)" ]` to detect command-line arguments; prevents collision with the `$USERNAME` shell environment variable (always set to the current system user on Linux)

## [0.13.7] - 2026-04-18
### Added
- `make delete-user` command: deletes a user and all their data; interactive with confirmation prompt, or non-interactive via `USERNAME=`
- `make change-password` command: resets a user's password; interactive or non-interactive via `USERNAME= PASSWORD=`
- `docs/DEPLOYMENT.md` §4.6: User Management section with command table, non-interactive examples, and production SSH instructions
- New env vars `CORS_ALLOWED_METHODS`, `CORS_ALLOWED_HEADERS`, `REGISTRATION_ENABLED` documented in all READMEs and DEPLOYMENT.md

## [0.13.6] - 2026-04-18
### Added
- `make create-user` command: creates a NoteVault user directly in the DB, supports interactive and non-interactive (`USERNAME= EMAIL= PASSWORD=`) modes
- `REGISTRATION_ENABLED` setting (default `false`): backend returns 403 when disabled; frontend hides the register link and shows a "disabled" message on the register page
- Security headers middleware: `X-Frame-Options`, `X-Content-Type-Options`, `X-XSS-Protection`, `Referrer-Policy`, `Strict-Transport-Security` (HTTPS only)
- `CORS_ALLOWED_METHODS` and `CORS_ALLOWED_HEADERS` env vars to restrict CORS beyond just origins
- Startup check: backend refuses to start if `SECRET_KEY` or `MASTER_KEY` is set to the default `changeme`
- README (EN + IT): User Management section, all new env vars documented

### Changed
- Rate-limit login (10/min per IP), register (5/hr per IP), and TOTP verify (5/min per IP)
- `UserCreate` schema now enforces `password` min length of 8 characters
- CORS `allow_methods` and `allow_headers` restricted from `["*"]` to sensible defaults

## [0.13.5] - 2026-04-18
### Fixed
- Attachment list on mobile: filename no longer breaks letter-by-letter; action buttons move below the filename on small screens

## [0.13.4] - 2026-04-18
### Fixed
- Removed redundant "Pinned" badge from NoteCard title row — the pin button on the right already turns violet when a note is pinned

## [0.13.3] - 2026-04-18
### Fixed
- "Include subfolders" toggle in the filters panel now uses the same CSS pill switch as the folder tree sidebar (was inconsistently a plain checkbox)

## [0.13.2] - 2026-04-18
### Fixed
- `pytest-asyncio` bumped from 0.23.3 → 0.23.8 to fix CI INTERNALERROR with `pytest 8.3.5` (`'Package' object has no attribute 'obj'`)

### Changed
- README.md and README.it.md updated: PostgreSQL 17, Node 22, Python 3.12 badges; new sections for Bookmarks, Technical Fields, Notifications; Tasks → Tasks & Reminders; Calendar: recurrence and reminders; architecture diagram and API table updated
- Updated dashboard and calendar screenshots

## [0.13.1] - 2026-04-18
### Changed
- Python upgraded from 3.11 to 3.12 in backend Docker image
- JWT library replaced: `python-jose` (abandoned) → `PyJWT==2.9.0`
- `datetime.utcnow()` replaced with `datetime.now(timezone.utc)` (deprecated in Python 3.12)

## [0.13.0] - 2026-04-18
### Changed
- **PostgreSQL upgraded from 15 to 17** — requires manual data migration (see below)
- Node.js upgraded from 20 to 22 LTS in frontend Docker image
- Backend: FastAPI 0.115.12, SQLAlchemy 2.0.41, Pydantic 2.11.3, cryptography 44.0.3, alembic 1.15.2, bcrypt 4.3.0, uvicorn 0.34.0, redis 5.3.0, httpx 0.28.1, pytest 8.3.5

### Migration guide — PostgreSQL 15 → 17

PostgreSQL major version upgrades require a dump/restore because the data directory format is incompatible. Run these steps **before** updating the stack:

```bash
# 1. Dump the current database (while pg15 is still running)
docker compose exec db pg_dumpall -U notevault > pg_dump_pre_upgrade.sql
wc -l pg_dump_pre_upgrade.sql   # must not be empty

# 2. Stop all containers
docker compose down

# 3. Back up the old data directory (keep it until verified)
mv data/postgres data/postgres_pg15_bak

# 4. Pull the new postgres:17-alpine image
docker compose pull db

# 5. Start only the database (pg17 will initialise a fresh cluster)
docker compose up -d db
sleep 6
docker compose exec db pg_isready -U notevault

# 6. Restore the dump
docker compose exec -T db psql -U notevault postgres < pg_dump_pre_upgrade.sql
# "role/database already exists" errors are normal — ignore them

# 7. Start the full stack
docker compose up -d

# 8. Verify data integrity
docker compose exec db psql -U notevault -c "SELECT count(*) FROM notes;"
docker compose exec db psql -U notevault -c "SELECT version();" | grep PostgreSQL

# 9. Once verified, remove the old backup
# rm -rf data/postgres_pg15_bak
```

## [0.12.9] - 2026-04-18
### Changed
- PostgreSQL upgraded from 15 to 17 (requires data migration — see upgrade notes)
- Node.js upgraded from 20 to 22 LTS in frontend Docker image
- Backend: FastAPI 0.115.12, SQLAlchemy 2.0.41, Pydantic 2.11.3, cryptography 44.0.3, alembic 1.15.2, bcrypt 4.3.0, uvicorn 0.34.0, redis 5.3.0, httpx 0.28.1, pytest 8.3.5

## [0.12.8] - 2026-04-18
### Fixed
- NoteFieldsPanel now starts collapsed when a note has no technical fields, and auto-expands after fetch when fields exist

## [0.12.7] - 2026-04-18
### Added
- Content badge icons on NoteCards (attachments, tasks, events, secrets) with count and tooltip
- Backend batch COUNT queries on `GET /api/notes` for per-note entity counts

### Changed
- Archived sections redesigned to centered divider style across all panels (tasks, events, bookmarks, secrets, attachments)
- Past events section redesigned with same centered divider style
- NoteFieldsPanel (technical fields) moved after Events in note detail page
- `archivedCount` label no longer uses parentheses (e.g. "Archived · 3")

### Fixed
- Race condition: archived count panels no longer flash hidden on mount when all items are archived
- Panels with only archived items now correctly show as expanded instead of collapsed

## [0.12.6] - 2026-04-18
### Fixed
- Replace raw checkbox with animated pill toggle switch for "Include subfolders" option in folder tree

## [0.12.5] - 2026-04-18
### Changed
- Updated bump release command with improved workflow
