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

Add your Groq and Hindsight API keys to `.env`. Never commit `.env`.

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

## Hindsight memory API

The Hindsight client is configured in `src/config/hindsight.js`. Set these environment variables:

- `HINDSIGHT_API_KEY` — secret Hindsight API key
- `HINDSIGHT_BASE_URL` — defaults to `https://api.hindsight.ai`
- `HINDSIGHT_BANK_ID` — defaults to `autopilot-qa`

Create the memory bank once:

```http
POST /api/memory/bank
Content-Type: application/json

{}
```

Store a memory:

```http
POST /api/memory/retain
Content-Type: application/json

{
  "content": "Login test failed when a user submitted an expired password.",
  "context": "AUTOPILOT QA regression test"
}
```

Recall relevant memories:

```http
POST /api/memory/recall
Content-Type: application/json

{
  "query": "Have we seen expired-password login failures before?",
  "limit": 5
}
```

Generate an answer grounded in the memory bank:

```http
POST /api/memory/reflect
Content-Type: application/json

{
  "query": "Summarize the recurring login failures and their known fixes."
}
```

All Hindsight calls are made server-side. Never expose API keys in frontend code or commit a real `.env` file.

## Integration notes

- Hindsight stores and retrieves long-term testing context.
- Groq remains the LLM inference integration.
- The frontend must call these Express endpoints; it must never call Hindsight directly with the secret key.
- Create the memory bank before calling retain, recall, or reflect.
