# ARIA Dedicated Cloud Backend

A lightweight, high-performance Node.js service for ARIA token minting and cloud authentication.

## Deploy to Google Cloud Run

```bash
gcloud run deploy aria-cloud-backend \
  --source . \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated
```

## Deploy with Docker

```bash
docker build -t aria-cloud-backend .
docker run -p 8080:8080 aria-cloud-backend
```

## Endpoints
- `GET /api/health`: Health status.
- `POST /api/aria/key`: Ephemeral key registration and token validation.
- `POST /api/aria/session-check`: Validates session or UID token readiness.
- `POST /api/aria/token`: Mints short-lived token for Gemini Live API WebSocket.
- `POST /api/aria/logout`: Clears session and key from memory vault.
