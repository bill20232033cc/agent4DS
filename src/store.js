let todos = [];
let nextId = 1;

export function resetStore() {
  todos = [];
  nextId = 1;
}

export function getAllTodos() {
  return [...todos];
}

export function getTodoById(id) {
  return todos.find(t => t.id === id) || null;
}

export function createTodo(title) {
  const now = new Date().toISOString();
  const todo = {
    id: nextId++,
    title,
    completed: false,
    createdAt: now,
    updatedAt: now
  };
  todos.push(todo);
  return todo;
}

export function updateTodo(id, updates) {
  const todo = getTodoById(id);
  if (!todo) return null;
  if (updates.title !== undefined) todo.title = updates.title;
  if (updates.completed !== undefined) todo.completed = updates.completed;
  todo.updatedAt = new Date().toISOString();
  return todo;
}

export function deleteTodo(id) {
  const idx = todos.findIndex(t => t.id === id);
  if (idx === -1) return false;
  todos.splice(idx, 1);
  return true;
}
