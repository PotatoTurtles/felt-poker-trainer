# Felt — Texas Hold’em Trainer

Felt is a full-stack poker training application for practicing Texas Hold’em decisions, tracking progress, and comparing results with other players. It combines a React training interface with an Express API, PostgreSQL persistence, and Prisma data access.

## Highlights

- **Practice and The Daily Flop:** play easy, medium, and hard decision drills. The Daily Flop serves the same date-seeded set to every player each UTC day.
- **Poker decision practice:** review hand, table position, action choices, and pot odds prompts across difficulty levels.
- **Accounts and progress:** register and log in with email and password, save hand attempts, and track hands played, accuracy, and consecutive days played.
- **Leaderboards and player search:** compare overall and difficulty-level results, browse ranked players, and look up a player's statistics and streak.
- **Profile management:** update account details and upload a profile picture.
- **Guest practice:** try the trainer without an account; local guest totals and play dates can transfer to an account after sign-in.
- **Responsive interface:** keyboard controls are available on supported layouts, with touch-friendly controls for smaller screens.

## Technology

| Area | Technologies |
| --- | --- |
| User interface | React 19, Vite 6, JavaScript, CSS |
| API | Node.js, Express 5 |
| Database | PostgreSQL 16+, Prisma ORM 6 |
| Authentication | Passport Local, `express-session`, bcryptjs, Prisma-backed session store |
| Profile image storage | Supabase Storage through `@supabase/supabase-js`; `ws` supplies the WebSocket transport for Node 20 |
| Configuration and development | dotenv, Nodemon, concurrently, Docker Compose (optional PostgreSQL) |

## Architecture

```text
React + Vite browser app
        │  /api requests (Vite proxy in development)
        ▼
Express API ─── Passport cookie sessions
        │                  │
        ▼                  ▼
Prisma ORM ─────────── PostgreSQL
        │
        └── Supabase Storage (profile images)
```

The browser app is in `src/`. Express routes and middleware are in `server/index.js`. The Prisma schema in `prisma/schema.prisma` defines users, hand attempts, imported progress, play days, and sessions. In development, Vite serves the frontend on port `5173` and proxies API requests to Express on port `3001`. After a production build, Express serves the generated frontend from `dist/`.

## Run locally

### Requirements

- Node.js 20 or newer and npm
- PostgreSQL 16 or newer, or Docker with the Compose plugin

### 1. Create a database

Choose either local PostgreSQL or Docker Compose.

**Local PostgreSQL:** create the `poker_trainer` database using your local PostgreSQL role:

```sh
psql -U YOUR_LOCAL_USER -d postgres -f scripts/setup-postgres.sql
```

**Docker Compose:** start the included PostgreSQL service. It listens on port `5433` to avoid conflicting with a local PostgreSQL service on `5432`:

```sh
docker compose up -d db
```

### 2. Configure environment

Create a `.env` file in the project root. Set `DATABASE_URL` to match your database choice and provide a long, random `SESSION_SECRET`. For local PostgreSQL, use port `5432` and your local role/password. For Docker Compose, the default database URL is:

```dotenv
DATABASE_URL="postgresql://poker_trainer:poker_local_password@localhost:5433/poker_trainer?schema=public"
```

Replace `SESSION_SECRET` with a long, random value. Supabase variables are only needed for profile picture uploads; see [Profile picture storage](#profile-picture-storage).

### 3. Install and initialize

```sh
npm install
npm run db:generate
npm run db:push
```

### 4. Start the app

```sh
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The Express API is available at [http://localhost:3001](http://localhost:3001).

## Useful commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite frontend and Express API for development |
| `npm run dev:client` | Start only the Vite frontend |
| `npm run dev:server` | Start only the Express API with Nodemon |
| `npm run build` | Build the frontend into `dist/` |
| `npm start` | Run Express, which serves the API and built frontend |
| `npm run db:generate` | Generate the Prisma Client |
| `npm run db:push` | Apply the Prisma schema to the configured database |
| `npm run db:seed-sample-users` | Add optional dummy leaderboard accounts and hand history |

To seed sample users, set `SAMPLE_USER_PASSWORD` in your local `.env` to a throwaway password of at least eight characters, then run the seed command. The sample emails use the reserved `example.test` domain. Do not use sample accounts or passwords in a deployed environment.

## Authentication and data

- Passport Local authenticates email and password credentials. Passwords are stored as bcrypt hashes.
- `express-session` issues an HTTP-only session cookie. Session records are persisted in PostgreSQL through the Prisma session store.
- Email and username availability is checked before registration, then validated again by the API. PostgreSQL unique constraints provide the final duplicate safeguard.
- Authenticated practice and Daily Flop answers are stored as hand attempts. Profile totals, accuracy, and streaks are derived from saved activity and imported progress.
- Guest activity stays in that browser until it is transferred during sign-in; a stable transfer ID prevents duplicate imports on retries.
- The Daily Flop scenarios are generated from the UTC date so the daily set is shared across players.

## Profile picture storage

Profile picture uploads are optional. Create a Supabase project and set these server environment variables in `.env`:

```dotenv
SUPABASE_URL="https://YOUR_PROJECT_REF.supabase.co"
SUPABASE_PUBLISHABLE_KEY="YOUR_SUPABASE_PUBLISHABLE_KEY"
SUPABASE_SECRET_KEY="YOUR_SERVER_ONLY_SUPABASE_SECRET_KEY"
SUPABASE_AVATAR_BUCKET="avatars"
```

The Express server accepts authenticated JPG, PNG, and WebP uploads up to 5 MB, and stores the image in Supabase Storage. It stores only the object path in PostgreSQL. The `avatars` bucket must be public for the current profile image URLs; the server can create it on the first upload when the configured secret key has the required Storage permissions. Keep `SUPABASE_SECRET_KEY` server-side and never commit it or expose it to Vite/browser code. The application uses Passport sessions for login; Supabase Auth is not part of the sign-in flow.

## Deploying to Railway

The Express server serves both the API and the built React app, so deploy this repository as one Railway service alongside a PostgreSQL service.

1. Create a Railway project from this GitHub repository and add a PostgreSQL service.
2. Set these variables on the app service:

   ```dotenv
   DATABASE_URL=${{Postgres.DATABASE_URL}}
   NODE_ENV=production
   SESSION_SECRET=YOUR_RANDOM_SECRET_AT_LEAST_32_CHARACTERS_LONG
   ```

   Replace `Postgres` with the exact Railway database service name if it differs. Add the Supabase variables above if profile picture uploads are enabled. Let Railway inject `PORT`.
3. Use `npm run build` as the build command and `npm start` as the start command. Set the healthcheck path to `/api/health`.
4. The current project uses `prisma db push` for schema setup and has no committed migration history. For a first deploy to a new empty database, run `npm run db:push` once after setting `DATABASE_URL`. Before relying on automated schema updates, add and commit a Prisma migration baseline; Railway's pre-deploy command can then run `npx prisma migrate deploy` for each release.
5. The local PostgreSQL database is separate from Railway's database. Existing accounts, saved hands, and progress are not copied automatically; export and restore them if you want to retain local data.

The Express server binds to Railway's injected port on `0.0.0.0`, trusts the HTTPS proxy in production so secure session cookies can be issued, and fails startup if `SESSION_SECRET` is missing or shorter than 32 characters.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string used by Prisma |
| `SESSION_SECRET` | Yes in production (32+ characters) | Secret used to sign session cookies |
| `PORT` | No | Express port; defaults to `3001` |
| `SUPABASE_URL` | For avatar uploads | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | For avatar uploads | Supabase publishable API key |
| `SUPABASE_SECRET_KEY` | For avatar uploads | Server-only key with Storage permissions |
| `SUPABASE_AVATAR_BUCKET` | No | Storage bucket name; defaults to `avatars` |
| `SAMPLE_USER_PASSWORD` | For sample data only | Temporary password used by the optional seed script |

## Security notes

- `.env` and other local environment files are ignored by Git. Keep credentials out of source control.
- Use a unique, strong `SESSION_SECRET` and private database credentials outside local development.
- Serve production traffic over HTTPS so secure session cookies can be used.
- Use a dedicated Supabase secret key with only the required Storage permissions where supported.
- Sample accounts are for local development only and should not be seeded into a public deployment.

## Project layout

```text
prisma/       Prisma schema and PostgreSQL setup
scripts/      Database setup and optional sample-data scripts
server/       Express API, authentication, sessions, and storage integration
src/          React application and user interface
dist/         Generated frontend build (not committed)
```
