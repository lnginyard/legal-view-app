# Legal View

Legal advice web app MVP with:

- Role-based auth (`client`, `lawyer`, `admin`)
- Persisted chat threads/messages (SQLite)
- Document uploads (stored on disk + metadata in SQLite)
- Fillable/signable PDF creation and filling
- Webcam capture for desktop + mobile browsers

## Tech Stack

- Frontend: React + TypeScript + Vite
- Backend: Express + SQLite (`better-sqlite3`) + JWT

## Setup

1. Install dependencies:

```bash
npm install
```

2. Copy environment file:

```bash
cp .env.example .env
```

3. Run frontend + backend together:

```bash
npm run dev:full
```

- Frontend: `http://localhost:5173`
- API: `http://localhost:4000`

## Scripts

- `npm run dev` — frontend only
- `npm run dev:api` — backend only (nodemon)
- `npm run dev:full` — frontend + backend
- `npm run build` — TypeScript + production frontend build
- `npm run start:api` — backend in normal node mode

## API Summary

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `GET /api/chats`
- `GET /api/chats/:threadId/messages`
- `POST /api/chats/message`
- `POST /api/uploads` (multipart field: `documents`)
- `GET /api/uploads`

## Notes

- SQLite database file is created at `server/data/legalview.db`.
- Uploaded files are stored in `server/uploads`.
- Default `JWT_SECRET` in `.env.example` is for local dev only.