import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetStore } from '../src/store.js';

let BASE_URL;
let server;

before(async () => {
  const { default: app } = await import('../src/index.js');
  return new Promise((resolve, reject) => {
    server = app.listen(0, () => {
      const port = server.address().port;
      BASE_URL = `http://localhost:${port}`;
      resolve();
    });
    server.on('error', reject);
  });
});

after(() => {
  if (server) server.close();
});

beforeEach(() => {
  resetStore();
});

describe('GET /todos', () => {
  it('returns empty array when no todos exist', async () => {
    const res = await fetch(`${BASE_URL}/todos`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.deepStrictEqual(data, []);
  });

  it('returns all existing todos', async () => {
    await fetch(`${BASE_URL}/todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Test todo' })
    });
    const res = await fetch(`${BASE_URL}/todos`);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.length, 1);
    assert.strictEqual(data[0].title, 'Test todo');
  });
});

describe('POST /todos', () => {
  it('creates a todo and returns 201', async () => {
    const res = await fetch(`${BASE_URL}/todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Learn Express' })
    });
    assert.strictEqual(res.status, 201);
    const todo = await res.json();
    assert.strictEqual(todo.title, 'Learn Express');
    assert.strictEqual(todo.completed, false);
    assert.ok(todo.id > 0);
    assert.ok(todo.createdAt);
    assert.ok(todo.updatedAt);
  });

  it('returns 400 when title is missing', async () => {
    const res = await fetch(`${BASE_URL}/todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.strictEqual(res.status, 400);
  });

  it('returns 400 when title is empty string', async () => {
    const res = await fetch(`${BASE_URL}/todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '' })
    });
    assert.strictEqual(res.status, 400);
  });
});

describe('GET /todos/:id', () => {
  it('returns the correct todo by id', async () => {
    const createRes = await fetch(`${BASE_URL}/todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Find me' })
    });
    const created = await createRes.json();

    const res = await fetch(`${BASE_URL}/todos/${created.id}`);
    assert.strictEqual(res.status, 200);
    const todo = await res.json();
    assert.strictEqual(todo.id, created.id);
    assert.strictEqual(todo.title, 'Find me');
  });

  it('returns 404 for non-existent id', async () => {
    const res = await fetch(`${BASE_URL}/todos/99999`);
    assert.strictEqual(res.status, 404);
  });

  it('returns 400 for invalid id', async () => {
    const res = await fetch(`${BASE_URL}/todos/abc`);
    assert.strictEqual(res.status, 400);
  });
});

describe('PUT /todos/:id', () => {
  it('updates title and completed status', async () => {
    const createRes = await fetch(`${BASE_URL}/todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Original' })
    });
    const created = await createRes.json();

    const res = await fetch(`${BASE_URL}/todos/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Updated', completed: true })
    });
    assert.strictEqual(res.status, 200);
    const todo = await res.json();
    assert.strictEqual(todo.title, 'Updated');
    assert.strictEqual(todo.completed, true);
    assert.ok(new Date(todo.updatedAt) >= new Date(created.updatedAt));
  });

  it('returns 404 for non-existent todo', async () => {
    const res = await fetch(`${BASE_URL}/todos/99999`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Nope' })
    });
    assert.strictEqual(res.status, 404);
  });
});

describe('DELETE /todos/:id', () => {
  it('deletes a todo and returns 204', async () => {
    const createRes = await fetch(`${BASE_URL}/todos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Delete me' })
    });
    const created = await createRes.json();

    const res = await fetch(`${BASE_URL}/todos/${created.id}`, {
      method: 'DELETE'
    });
    assert.strictEqual(res.status, 204);

    const getRes = await fetch(`${BASE_URL}/todos/${created.id}`);
    assert.strictEqual(getRes.status, 404);
  });

  it('returns 404 when deleting non-existent todo', async () => {
    const res = await fetch(`${BASE_URL}/todos/99999`, {
      method: 'DELETE'
    });
    assert.strictEqual(res.status, 404);
  });
});
