# NexusSync Portal

A real-time collaboration portal walkthrough built with **Angular** (frontend) and **Spring Boot / Java** (backend).

This project explains how a NexusSync room works end-to-end: live WebSocket connection, optimistic UI updates, CRDT-based conflict-free merging, Redis Pub/Sub fan-out, and smooth real-time visuals.

## Project structure

```text
port/
├── frontend/   # Angular app (UI walkthrough)
├── backend/    # Spring Boot app (WebSocket/STOMP + room sync API skeleton)
└── README.md
```

## Frontend (Angular)

### Prerequisites
- Node.js 20+
- npm 10+

### Run
```bash
cd frontend
npm install
npm start
```
Then open `http://localhost:4200`.

## Backend (Spring Boot)

### Prerequisites
- Java 17+
- Maven 3.9+

### Run
```bash
cd backend
mvn spring-boot:run
```
The API starts on `http://localhost:8080`.

### Available endpoints
- `GET /api/rooms/{roomId}` — fetch room snapshot (demo)
- `WS  /ws` — STOMP WebSocket endpoint
- `/app/room/{roomId}/edit` — send an edit message
- `/topic/room/{roomId}` — subscribe to room updates

## How it works (summary)

**Type/Move → Angular shows it immediately & sends coordinates → Spring Boot CRDT prevents clashes → Redis shares it across all servers → Everyone's screen updates in under 20 milliseconds.**
