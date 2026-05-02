import { Router } from 'express';
import { getAllTodos, getTodoById, createTodo, updateTodo, deleteTodo } from '../store.js';

const router = Router();

router.get('/', (req, res) => {
  res.json(getAllTodos());
});

router.post('/', (req, res) => {
  const { title } = req.body;
  if (!title || typeof title !== 'string' || title.trim().length === 0) {
    return res.status(400).json({ error: 'title is required' });
  }
  const todo = createTodo(title.trim());
  res.status(201).json(todo);
});

router.get('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'invalid id' });
  const todo = getTodoById(id);
  if (!todo) return res.status(404).json({ error: 'todo not found' });
  res.json(todo);
});

router.put('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'invalid id' });
  const updates = {};
  if (req.body.title !== undefined) updates.title = req.body.title;
  if (req.body.completed !== undefined) updates.completed = req.body.completed;
  const todo = updateTodo(id, updates);
  if (!todo) return res.status(404).json({ error: 'todo not found' });
  res.json(todo);
});

router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'invalid id' });
  const deleted = deleteTodo(id);
  if (!deleted) return res.status(404).json({ error: 'todo not found' });
  res.status(204).end();
});

export default router;
