# 🛠️ Bubl Developer & Contributor Guide

Welcome to the **Bubl** development guide. This document explains the system architecture, configuration details, local setup, test conventions, and deployment procedures for contributors and engineers.

---

## 🏛️ System Architecture

Bubl is structured as an **isomorphic, decoupled full-stack monorepo** designed to support both the Vite React web client and upcoming mobile clients (React Native / Expo).

```
├── shared/                      # Isomorphic domain models & pure business logic
│   ├── types.ts                 # TypeScript interfaces (User, BubblePost, Friend, Message)
│   ├── constants.ts             # Mindful game loops, limits, color palettes, burst limits
│   └── moderation.ts            # Anti-dating & sensitive keyword analyzer (zero dependencies)
├── server/                      # Headless REST API Backend (Runs on Bun or Node.js)
│   ├── db/                      # Neon / PostgreSQL layer with Drizzle ORM
│   │   ├── schema.ts            # Relational database schema (10 tables)
│   │   ├── index.ts             # Database client with SSL & connection pooling
│   │   └── migrations/          # Version-controlled SQL migration snapshots
│   ├── routes/                  # Modular Hono route controllers
│   │   ├── auth.ts              # OTP flow, Neon Auth JWKS verification, session tokens
│   │   ├── users.ts             # User profiles, avatar updates, breath leveling
│   │   ├── bubbles.ts           # Atmospheric drift, 3-of-5 bursts, weekly 1-bubble publish
│   │   ├── orbits.ts            # Connected pen-pal orbits (max 50 quota), quiet releases
│   │   ├── messages.ts          # Wind-paced epistolary dispatches (10-18m transit delays)
│   │   └── dev.ts               # Test harnesses (accelerate winds, reset moderation)
│   └── index.ts                 # Hono server entrypoint (Node @hono/node-server + Bun native)
├── src/                         # Web Client (Vite + React 19 + Tailwind CSS)
│   ├── components/              # Tactile UI (BubbleBoard, OrbitView, AvatarEditor, etc.)
│   ├── services/                # apiClient.ts, audioService.ts, moderationService.ts
│   └── App.tsx                  # Main client shell with optimistic state & offline fallback
├── neon.ts                      # Neon cloud infrastructure declaration
├── vercel.json                  # Vercel deployment & SPA routing configuration
├── railway.json                 # Railway Nixpacks container configuration
├── drizzle.config.ts            # Drizzle Kit configuration (unpooled migration support)
└── test-e2e.ts                  # End-to-end integration test suite with automatic cleanup
```

---

## ⚙️ Environment Configuration

Bubl supports two database modes:
1. **Cloud PostgreSQL (Neon)** *(Primary production & staging database)*
2. **Local PostgreSQL** *(via Docker Compose for offline development)*

### Environment Variables (`.env`)

| Variable | Description | Example |
| :--- | :--- | :--- |
| `DATABASE_URL` | Pooled PostgreSQL connection string for API runtime | `postgresql://user:pass@ep-xyz-pooler.us-west-2.aws.neon.tech/neondb?sslmode=require` |
| `DATABASE_URL_UNPOOLED` | Direct unpooled connection string for Drizzle migrations | `postgresql://user:pass@ep-xyz.us-west-2.aws.neon.tech/neondb?sslmode=require` |
| `NEON_BRANCH` | Neon branch identifier | `production` |
| `GOOGLE_CLIENT_ID` | Google OAuth Web client ID; the API verifies Google ID tokens against it | `1234-abc.apps.googleusercontent.com` |
| `VITE_GOOGLE_CLIENT_ID` | Same client ID, exposed to the frontend for the Google button (public) | `1234-abc.apps.googleusercontent.com` |
| `SMTP_USER` / `SMTP_PASS` | Mail sender (e.g. a Gmail address + Google app password). Preferred, free | `bubl.app@gmail.com` / `xxxx xxxx xxxx xxxx` |
| `SMTP_HOST` / `SMTP_PORT` | Optional SMTP overrides (default `smtp.gmail.com` / `465`) | `smtp.gmail.com` |
| `RESEND_API_KEY` | Fallback mail transport when SMTP is unset (only reaches the account owner without a verified domain) | `re_...` |
| `EMAIL_FROM` | Optional sender override | `Bubl <bubl.app@gmail.com>` |
| `PORT` | API server port (default: 3001) | `3001` |
| `NODE_ENV` | Environment mode | `development` / `production` |
| `CLIENT_URL` | Web client origin(s) allowed by CORS, comma-separated. Only these origins can call the API (localhost:3000 is also allowed outside production) | `http://localhost:3000` |
| `VITE_API_URL` | Frontend API base URL (set in Vercel or `.env.local`) | `https://bubl-api.up.railway.app` |

---

## 🚀 Local Development Workflow

### Prerequisites
- **Node.js** (v20+ or v22+) or **Bun** (v1.1+)
- **Git**
- Optional: **Docker** (if testing with local PostgreSQL instead of Neon)

### Installation
```bash
# Clone the repository
git clone https://github.com/ifeelfanAstik-5/bubl.git
cd bubl

# Install dependencies (use --legacy-peer-deps for strict npm resolution)
npm install --legacy-peer-deps
```

### Running the Application

```bash
# Option A: Run frontend and backend concurrently
npm run dev:all

# Option B: Run backend only (port 3001)
npm run server
# or with Bun:
npm run server:bun

# Option C: Run frontend only (port 3000)
npm run dev
```

### Database Operations (Drizzle ORM)
```bash
# Push schema changes directly to Neon:
npm run db:push

# Generate SQL migration files:
npm run db:generate

# Start local Docker PostgreSQL (if not using Neon):
npm run db:up
```

---

## 🧪 Testing & Data Hygiene Policy

> [!IMPORTANT]
> **Zero Pollution Rule for Shared Databases**:
> Whenever you write or execute integration tests against a database (local or Neon), **every test must clean up its test data during teardown**. Never leave orphaned test users, bubbles, or OTP codes in the database.

### Running the End-to-End Suite
We maintain an automated verification suite in `test-e2e.ts`:
```bash
npm run test:e2e
```
This tests:
1. Health endpoint & runtime status.
2. Neon Postgres connection and SSL handshake.
3. Auth hardening (`npm run test:auth`): code throttling, lockout, single use, DB sessions, Google token rejection.
4. Safety rules (`npm run test:safety`): bubble ownership, burst quota, pen-pal formation, silent removal, media handshake, reply-only rewards, breath pause cooldown, moderation strikes and suspension, dev routes off in production, CORS.
5. OTP generation, database verification, and user creation.
6. Mindful bubble publishing and retrieval.
7. **Automatic teardown & cleanup of all created rows**.

---

## ☁️ Deployment Guide

Bubl uses a split deployment model for maximum speed and persistent connection stability:
- **Frontend**: **Vercel** (Global Edge CDN, instant SPA routing).
- **Backend**: **Railway** (Persistent container, direct Neon connection pool).

---

### Step 1: Deploy Backend to Railway

1. Go to [railway.com](https://railway.com/) and create or log in to your account.
2. Click **New Project** > **Deploy from GitHub repo**.
3. Select `ifeelfanAstik-5/bubl`.
4. Railway will automatically detect `railway.json` and build the project using Nixpacks with `npm run server`.
5. In the Railway dashboard under your service **Variables**, add:
   - `DATABASE_URL`: *(Your pooled Neon connection string)*
   - `DATABASE_URL_UNPOOLED`: *(Your unpooled Neon connection string)*
   - `NEON_BRANCH`: `production`
   - `GOOGLE_CLIENT_ID`: *(Google OAuth Web client ID)*
   - `SMTP_USER` / `SMTP_PASS`: *(Gmail address + app password for verification emails)*
   - `CLIENT_URL`: `https://<your-vercel-domain>`
   - `PORT`: `3001`
   - `NODE_ENV`: `production`
6. Under **Settings** > **Networking**, click **Generate Domain** (e.g., `bubl-production.up.railway.app`).
7. Apply the schema once per fresh database: `DATABASE_URL=<unpooled url> npm run db:migrate`.
8. Test the health endpoint: `https://<your-railway-domain>/api/health`.

#### Google OAuth client (Google Cloud Console → APIs & Services → Credentials)
- Type: **Web application**.
- Authorized JavaScript origins: `https://<your-vercel-domain>`, `http://localhost:3000`, `http://localhost`.
- Authorized redirect URIs: none (the Google Identity Services popup flow does not redirect).
- No client secret is used anywhere.

---

### Step 2: Deploy Frontend to Vercel

1. Go to [vercel.com](https://vercel.com/) and click **Add New** > **Project**.
2. Import the `ifeelfanAstik-5/bubl` repository.
3. Configure project settings:
   - **Framework Preset**: `Vite`
   - **Root Directory**: `./` (leave default)
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Under **Environment Variables**, add:
   - `VITE_API_URL`: `https://<your-railway-domain>` (e.g., `https://bubl-production.up.railway.app` without trailing slash). **Required**: without it every API call hits the SPA rewrite and returns HTML.
   - `VITE_GOOGLE_CLIENT_ID`: *(same Google OAuth Web client ID)*
5. Click **Deploy**.
6. Vercel will build the frontend, and `vercel.json` will ensure all client-side routes redirect cleanly to `index.html`.

---

## 🧘 Mindful Product Invariants (Do Not Break)

When contributing code, you must respect these inviolable product rules:
1. **Zero Lookism**: Never introduce real photo uploads for user profiles. Identity is strictly expressed via illustrated 2D avatars (`AvatarConfig`).
2. **Scarcity & Pacing**:
   - The atmosphere presents at most **5 bubbles per day**.
   - Users may burst at most **3 bubbles per daily cycle**.
   - Authors can publish at most **1 bubble per 7-day cycle**.
3. **Epistolary Wind Delay**: Messages in orbits are never instant. They must calculate and adhere to atmospheric transit delays (10–18 minutes) to preserve thoughtful pacing.
4. **10-Word Title Rule & Clean Prose**: All titles must pass `analyzeTitle` (max 10 words, no romantic soliciting).
5. **Quiet Releases**: Removing an orbit must always be quiet, respectful, and without jarring notifications.
