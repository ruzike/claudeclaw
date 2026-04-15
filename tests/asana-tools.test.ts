import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/asana-client.js', () => ({
  listTasks:    vi.fn().mockResolvedValue([
    { gid: 't1', name: 'Чертежи', due_on: '2026-04-20', assignee: { gid: 'u1', name: 'Мирас' }, completed: false },
  ]),
  createTask:   vi.fn().mockResolvedValue({ gid: 't2', name: 'Новая задача', permalink_url: 'https://app.asana.com/0/t2' }),
  completeTask: vi.fn().mockResolvedValue({ gid: 't1', completed: true }),
  updateTask:   vi.fn().mockResolvedValue({ gid: 't1', name: 'Updated' }),
}))

vi.mock('../src/asana-oauth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))

vi.mock('../src/logger.js', () => ({
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}))

import { buildAsanaContext, parseAsanaCommands, executeAsanaCommand } from '../src/asana-tools.js'
import { getValidToken } from '../src/asana-oauth.js'

describe('buildAsanaContext', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns empty string when no token', async () => {
    vi.mocked(getValidToken).mockResolvedValueOnce(null)
    expect(await buildAsanaContext()).toBe('')
  })

  it('returns task list when connected', async () => {
    const ctx = await buildAsanaContext()
    expect(ctx).toContain('[ASANA CONTEXT')
    expect(ctx).toContain('Чертежи')
    expect(ctx).toContain('Мирас')
    expect(ctx).toContain('t1')
  })
})

describe('parseAsanaCommands', () => {
  it('returns empty array for plain text', () => {
    expect(parseAsanaCommands('Привет!')).toHaveLength(0)
  })

  it('parses create_task', () => {
    const cmds = parseAsanaCommands('[ASANA:create_task:name=Тест,due_on=2026-04-20]')
    expect(cmds).toHaveLength(1)
    expect(cmds[0].action).toBe('create_task')
    expect(cmds[0].params.name).toBe('Тест')
    expect(cmds[0].params.due_on).toBe('2026-04-20')
  })

  it('parses complete_task', () => {
    const cmds = parseAsanaCommands('[ASANA:complete_task:task_id=t1]')
    expect(cmds[0].action).toBe('complete_task')
    expect(cmds[0].params.task_id).toBe('t1')
  })

  it('parses multiple commands in one text', () => {
    const text = 'Делаю [ASANA:create_task:name=A] и [ASANA:complete_task:task_id=t1]'
    const cmds = parseAsanaCommands(text)
    expect(cmds).toHaveLength(2)
  })
})

describe('executeAsanaCommand', () => {
  beforeEach(() => vi.clearAllMocks())

  it('create_task returns confirmation with task name', async () => {
    const result = await executeAsanaCommand({ action: 'create_task', params: { name: 'Тест' } })
    expect(result).toContain('Новая задача')
  })

  it('complete_task returns confirmation', async () => {
    const result = await executeAsanaCommand({ action: 'complete_task', params: { task_id: 't1' } })
    expect(result).toContain('выполнена')
  })

  it('create_task without name returns error', async () => {
    const result = await executeAsanaCommand({ action: 'create_task', params: {} })
    expect(result).toContain('name')
  })

  it('update_task without task_id returns error', async () => {
    const result = await executeAsanaCommand({ action: 'update_task', params: {} })
    expect(result).toContain('task_id')
  })

  it('unknown action returns error', async () => {
    const result = await executeAsanaCommand({ action: 'unknown_action', params: {} })
    expect(result).toContain('Неизвестное')
  })
})
