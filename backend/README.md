# AUTOPILOT QA Backend

Node.js and Express API service for AUTOPILOT QA.

## Requirements

- Node.js 20 or newer
- npm

## Setup

```bash
cd backend
npm install
cp .env.example .env
```

Add your Groq API key to `.env`. Never commit `.env`.

## Run locally

```bash
npm run dev
```

The API starts on `http://localhost:5000` by default.

## Health check

```http
GET /api/health
```

## Groq client

Import `getGroqClient` from `src/config/groq.js` when implementing an AI operation. The client is created lazily and requires `GROQ_API_KEY`.

## Integration

Coordinate route contracts and shared middleware with the Hindsight memory module before adding memory-dependent endpoints.
