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

## AI Diagram Assistant

The editor's **AI Assistant** button generates a diagram from a text prompt using Google Gemini Flash. You can replace the current diagram or update it while keeping its layout. To enable it, set `GEMINI_API_KEY` in `backend/.env`. Get a key from [Google AI Studio](https://aistudio.google.com/apikey). Only the backend reads the key, so never put it in the frontend environment. `GEMINI_MODEL` is optional and pins a single model. Without it, the backend uses `gemini-3.5-flash` and falls back to `gemini-3.5-flash-lite` when Gemini returns a server error or reports the model as unavailable (404).

The browser calls `POST /api/ai/generate-diagram` on the Next.js server, which forwards the request to `POST /ai/generate-diagram` on the backend. Request body: `{ "prompt": string, "mode"?: "replace" | "update", "currentDiagram"?: object, "promptHistory"?: string[] }`. The backend asks Gemini for JSON in a strict schema, checks it, and returns `{ diagram }`.
