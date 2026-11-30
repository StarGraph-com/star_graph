# star_graph
## StarGraph is a real-time collabrative diagraming platform developed by Astar

## Run locally

Copy `backend/.env.example` to `backend/.env` and fill in your Supabase project URL and publishable key. Enable email and password authentication in Supabase. If email confirmation is required, confirm your account before signing in.

In one terminal, start the backend:

```sh
cd backend
npm ci
npm run start:dev -- --env-file .env
```

In another terminal, start the frontend:

```sh
cd frontend
npm ci
npm run dev
```

Open [StarGraph](http://localhost:3000). The frontend calls the backend at `http://127.0.0.1:3001` by default. To use a different backend address, set `BACKEND_URL` in `frontend/.env.local` or in the frontend server's environment.

## AI diagram generation (Gemini)

The backend exposes `POST /ai/diagrams` (Bearer token required). It turns a text prompt into a Stargraph diagram using Google Gemini Flash. To enable it, set `GEMINI_API_KEY` in `backend/.env`. Get a key from [Google AI Studio](https://aistudio.google.com/apikey). Only the backend reads the key, so never put it in the frontend environment. These settings are optional: `GEMINI_MODEL` (default `gemini-3.5-flash`), `GEMINI_FALLBACK_MODEL` (default `gemini-3.8-flash`, tried once when the primary model is overloaded, stalls or is retired; set it empty to disable), `GEMINI_TIMEOUT_MS` (per call, default `90000`), `GEMINI_TOTAL_TIMEOUT_MS` (whole request, default `180000`) and `AI_REQUESTS_PER_MINUTE` (per-user limit, default `10`).

Request body: `{ "prompt": string, "diagramType"?: "flowchart" | "uml_class" | "uml_usecase" | "erd" | "architecture" | "general" }`. The backend asks Gemini for JSON in a strict schema (Structured Outputs), checks it (node types, unique IDs, edges that point to real nodes, size limits), lays it out, and returns `{ diagram, model }`. If something goes wrong, the response is `{ error: { code, message, retryable, retryAfterSeconds? } }`.
