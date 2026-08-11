# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Infrastructure
```bash
make build          # rebuild Docker images (REQUIRED after any code change before make up)
make up             # start all containers detached
make down           # stop containers
make migrate        # apply pending Alembic migrations inside backend container
make migrate-down   # roll back last migration
make shell-backend  # bash inside backend container
make shell-db       # psql session inside db container
make keygen         # generate SECRET_KEY + MASTER_KEY for .env
```

### Testing
```bash
make test-reset                                  # Full clean → build → up → drop/create test DB → migrate → pytest.
                                                 # USE THIS when in doubt — guarantees a deterministic run.
make test-backend                                # Fast pytest on already-running stack. Fails if backend is not up.
cd frontend && npm test -- --watchAll=false      # Jest unit tests locally
# NOTE: make test-frontend is broken — the prod container has no jest. Run locally.
cd frontend && npx playwright test               # E2E (requires make up first)

# Single backend test:
docker compose exec backend pytest tests/test_api_notes.py::test_list_notes -v
# Single frontend test file:
cd frontend && npm test -- --watchAll=false --testPathPattern=useTags
```

**Deterministic test suite.** If `make test-backend` shows failures, do NOT
conclude "it's test ordering" or "pre-existing failure" — that diagnosis was
wrong in the past. The real causes were: (1) a per-table `TRUNCATE` loop in
`conftest.py` that deadlocked with lingering session locks, and (2) the
slowapi `Limiter` in-memory state keyed by `user:1` (since `RESTART IDENTITY`
resets user IDs) accumulating across tests and eventually returning 429.
Both are fixed in `backend/tests/conftest.py` (atomic TRUNCATE with deadlock
retry + autouse `limiter.reset()` + per-test upload dir). If tests still
flicker, run `make test-reset` — if that also fails, it's a genuine bug.

**Every new feature must ship with its tests.** Definition-of-done for any
non-trivial change: the new tests exist, cover the change, and pass under
`make test-reset`. No more "feature merged, tests added later".

### Release
```bash
make build-prod                         # build with NEXT_PUBLIC_API_URL from .env.deploy
make tag APP_VERSION=X.Y.Z              # git tag + docker tag
make publish APP_VERSION=X.Y.Z         # docker push + git push tag
make deploy-update APP_VERSION=X.Y.Z   # rolling update on production server
```

## Architecture

Four-service Docker Compose stack: `notevault-frontend` (Next.js :3000) → `notevault-backend` (FastAPI :8000) → `notevault-db` (PostgreSQL 15 :5432) + `notevault-redis` (Redis 7 :6379).

In production, browser traffic hits Nginx Proxy Manager → frontend:3000. The frontend rewrites `/api/*` → backend:8000 via `next.config.js` `BACKEND_INTERNAL_URL` (runtime env, defaults to `http://notevault-backend:8000`). `NEXT_PUBLIC_API_URL` is baked at build time for client-side use; it defaults to `''` (empty = same-origin, domain-agnostic). All API call paths are already `/api/...` so no baseURL is needed in same-origin setups.

### Backend (`backend/app/`)

| Path | Purpose |
|------|---------|
| `main.py` | FastAPI app factory, middleware, router registration |
| `config.py` | `Settings` (pydantic-settings); `cors_origins` is a comma-string (not list); `master_key_bytes` SHA-256-hashes any non-32-byte key |
| `models/database.py` | All SQLAlchemy ORM models in one file; `SAEnum` uses `values_callable=lambda x: [e.value for e in x]` |
| `api/` | One router per domain: `auth`, `notes`, `tags`, `categories`, `secrets`, `search`, `attachments`, `bookmarks`; `notes.py` also handles daily-journal endpoints |
| `security/auth.py` | JWT HS256 (7-day), bcrypt directly (no passlib) |
| `security/encryption.py` | `SecretEncryption`: stores `nonce(12B) || ciphertext` as BYTEA |
| `security/rate_limit.py` | Single global slowapi `Limiter`; key = `user:{id}` from JWT sub |
| `database/migrations/env.py` | Swaps asyncpg → psycopg2 for Alembic sync ops |

**FTS:** `fts_vector` columns on `notes`, `attachments`, `bookmarks` are populated exclusively by PostgreSQL triggers (never written from the ORM). `conftest.py` must install these triggers explicitly — `Base.metadata.create_all` does not.

**Tags:** M2M via `note_tags`, `attachment_tags`, `bookmark_tags` join tables. Tags are per-user (unique on `name + user_id`). `POST /api/tags` is idempotent (returns existing tag if name exists). Filter notes by tag with `GET /api/notes?tag_id=N` (subquery, no JOIN to avoid duplicates).

**Daily Journal:** `Note.journal_date` (DATE, nullable) with unique constraint per user. `POST /api/notes/daily` is idempotent — accepts `date` (optional, defaults to today) and `locale` (used for localized title format: e.g., "Lunedì 20 Aprile 2026" for IT). Creates note inside auto-generated `YYYY/YYYY-MM` category folders. `GET /api/notes/journal-dates?month=YYYY-MM` returns ISO dates with journal entries. `GET /api/notes/daily/adjacent?date=YYYY-MM-DD` returns prev/next journal note IDs (queries parallelized via `asyncio.gather`). `GET /api/notes/journal-tree` returns hierarchical year/month/day structure for tree view navigation.

**Journal Title Formatting:** Controlled by `JOURNAL_NOTE_TITLE_FORMAT` env var. Defaults to `"iso"` (e.g., `2026-04-20`). Set to `"localized_long"` for language-aware formatting. Supports template strings: `{date}`, `{weekday}`, `{month}`, `{month_number}`, `{day}`, `{year}`.

**Calendar Export Preferences:** User model has `ical_include_events`, `ical_include_tasks`, `ical_include_journal`, `ical_include_field_dates` (migration 038). `PATCH /api/auth/me/calendar-export` endpoint allows granular toggle of export categories (default True for backward compat).

**Trusted devices (2FA):** `POST /api/auth/totp/verify` accepts `remember_device`; when true it mints an opaque token (stored SHA-256-hashed in `trusted_devices`, migration 042) that `POST /api/auth/login` accepts via `device_token` to skip **only** the TOTP step — the password is always verified first. Expiry slides on each use (`TRUSTED_DEVICE_EXPIRE_DAYS`, default 60). Devices are listed/revoked at `GET|DELETE /api/auth/me/devices[/{id}]`, and every device is revoked on password change and on TOTP disable. The frontend keeps `device_token` in localStorage and deliberately **preserves it across logout**.

**Personal Access Tokens:** opaque `nvp_`-prefixed tokens (SHA-256 hash stored in `personal_access_tokens`, migration 043), resolved in `get_current_user` (`security/dependencies.py`) before JWT verification. Scopes: `read` (GET/HEAD/OPTIONS only, 403 otherwise) or `read_write`. Optional expiry chosen at creation (30/90/365 days or never). PATs deliberately **survive password changes** (unlike trusted devices) and are rejected with 403 on credential-management endpoints (`get_current_user_session_only`: change-password, TOTP setup/enable/disable, `me/devices*`, `me/tokens*`). Managed via `GET|POST|DELETE /api/auth/me/tokens[/{id}]` and Settings → API tokens (plaintext shown exactly once at creation). Max 25 per user. Rate-limit key for PAT requests is `pat:{sha256[:16]}` (`security/rate_limit.py`). Note: a `read` PAT can also read secret values — the token creator opts into that.

**Secrets encryption:** `MASTER_KEY` env var → `master_key_bytes` (32B) → `AESGCM`. Changing `MASTER_KEY` makes all existing secrets unreadable.

### Frontend (`frontend/`)

All pages live under `frontend/app/[locale]/` (next-intl App Router i18n). Locales: `en` (default), `it`. Strings in `messages/{en,it}.json`.

| Path | Purpose |
|------|---------|
| `lib/api.ts` | axios instance with JWT Bearer interceptor; 401 → redirect to login |
| `lib/types.ts` | All TypeScript types (Note, Tag, Secret, Attachment, Bookmark, DailyNoteResponse, JournalAdjacentResponse…) |
| `hooks/useNotes.ts` | Fetch paginated notes + `createDailyNote`, `getJournalDates`, `getAdjacentJournalNotes` |
| `hooks/useJournalDates.ts` | Month-scoped journal date fetching for MiniCalendar |
| `hooks/useTags.ts` | `fetchTags` + `createTag` (alphabetical dedup insert) |
| `hooks/useSecrets.ts` | 30-second auto-clear timer for revealed secret values |
| `components/common/Button.tsx` | variants: `primary` (indigo gradient), `secondary` (gray), `danger`, `ghost`, `ghost-danger` |
| `components/common/Icons.tsx` | Centralised SVG icon library |
| `components/common/ConfirmDialog.tsx` | Async modal, replaces all `window.confirm()` |
| `components/notes/NoteEditor.tsx` | Tag picker + inline tag creation; Save button is `secondary` variant |
| `components/search/TagFilter.tsx` | Horizontal tag filter strip above note list |

**Button variant convention:** action buttons outside forms use `secondary`; destructive icon buttons use `ghost-danger`; the indigo `primary` gradient is reserved for primary form submit actions (login, register).

### Database migrations
Migrations in `backend/app/database/migrations/versions/`. Numbered `00N_description.py`. Run via `make migrate`. Test schema is created from scratch by `conftest.py` (session-scoped engine + `TRUNCATE` before each test, FTS triggers installed explicitly).

### Test setup
- Backend: `pytest.ini` has `asyncio_mode = auto`. `TEST_DATABASE_URL` env var points to `notevault_test` DB. `conftest.py` is session-scoped (schema created once, truncated between tests).
- Frontend: Jest + `@testing-library/react`. Mock `@/lib/api` with `jest.mock`. Use `renderHook` + `act` for hook tests.

## Key env vars

| Var | Notes |
|-----|-------|
| `SECRET_KEY` | JWT signing key (base64, 32B); generate with `make keygen` |
| `MASTER_KEY` | AES-256-GCM master key (base64, 32B); changing it breaks existing secrets |
| `ACCESS_TOKEN_EXPIRE_DAYS` | JWT lifetime, default `7`; when it lapses the browser re-authenticates from scratch |
| `TRUSTED_DEVICE_EXPIRE_DAYS` | "Remember this device" window, default `60`; `0` disables the feature |
| `CORS_ORIGINS` | Comma-separated list (e.g. `http://localhost:3000,https://notevault.lan`) |
| `NEXT_PUBLIC_API_URL` | Baked at build time; defaults to `''` (same-origin, domain-agnostic); only set for cross-origin setups |
| `BACKEND_INTERNAL_URL` | Runtime Next.js rewrite target; default `http://notevault-backend:8000` |
