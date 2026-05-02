# Todo API

极简 Express.js Todo RESTful API，内存存储，零配置。

## 启动

```bash
npm install
PORT=3000 npm start
```

## API 端点

| Method | Path          | 说明               |
|--------|---------------|--------------------|
| GET    | /todos        | 获取所有 Todo      |
| POST   | /todos        | 创建 Todo          |
| GET    | /todos/:id    | 获取单个 Todo      |
| PUT    | /todos/:id    | 更新 Todo          |
| DELETE | /todos/:id    | 删除 Todo          |

## 数据模型

```json
{
  "id": 1,
  "title": "Learn Express",
  "completed": false,
  "createdAt": "2025-01-01T00:00:00.000Z",
  "updatedAt": "2025-01-01T00:00:00.000Z"
}
```

## 测试

```bash
npm test    # 运行集成测试
npm run lint # 语法检查
```
