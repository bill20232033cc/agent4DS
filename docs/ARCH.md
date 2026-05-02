# Architecture

## Tech Stack
- **Runtime**: Node.js
- **Framework**: Express.js
- **Storage**: In-memory (array of objects)
- **Testing**: Jest + Supertest

## Directory Structure
```
project-root/
├── src/
│   ├── index.js          # Entry point, server setup
│   ├── routes/
│   │   └── todos.js      # Todo route handlers
│   └── store.js          # In-memory data store
├── test/
│   └── todos.test.js     # Integration & unit tests
├── package.json
└── README.md
```

## Route Design
All routes are prefixed with `/todos`.

| Method | Path          | Description           | Request Body              | Response        |
|--------|---------------|-----------------------|---------------------------|-----------------|
| GET    | /todos        | List all todos        | -                         | 200 + Array     |
| POST   | /todos        | Create a new todo     | `{ "title": string }`    | 201 + Todo      |
| GET    | /todos/:id    | Get a single todo     | -                         | 200 + Todo / 404|
| PUT    | /todos/:id    | Update a todo         | `{ "title", "completed" }`| 200 + Todo / 404|
| DELETE | /todos/:id    | Delete a todo         | -                         | 204 / 404       |

## Data Flow
1. Client sends HTTP request.
2. Express router matches path and method.
3. Route handler extracts parameters and body.
4. Handler calls store functions (CRUD on in-memory array).
5. Store returns data or throws error.
6. Handler sends JSON response with appropriate status code.

```
Client → Express → Router → Handler → Store (Array) → Response
```

## Error Handling
- **400 Bad Request** – Malformed body or missing required fields.
- **404 Not Found** – Requested todo does not exist.
- **500 Internal Server Error** – Unexpected server failures.
- Global error-handling middleware catches thrown errors and returns a JSON object:
  `{ "error": "message" }` with corresponding HTTP status.

## Testing Strategy
- **Unit tests**: Store functions (create, read, update, delete) validated in isolation.
- **Integration tests**: Supertest sends HTTP requests to the running Express app and verifies status codes, response bodies, and side effects.
- **Edge cases**: Missing fields, invalid IDs, empty store, concurrent modifications (optional).
- **Coverage goal**: >90% branch coverage over route handlers and store logic.
