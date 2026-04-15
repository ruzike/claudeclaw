import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/asana-oauth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))

vi.mock('../src/config.js', () => ({
  ASANA_PROJECT_IDS: ['proj1', 'proj2'],
}))

vi.mock('../src/logger.js', () => ({
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}))

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

import {
  listProjects,
  listTasks,
  createTask,
  completeTask,
} from '../src/asana-client.js'

function okResponse(data: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ data }),
    text: () => Promise.resolve(''),
    headers: { get: () => null },
  } as unknown as Response)
}

describe('asana-client', () => {
  beforeEach(() => vi.clearAllMocks())

  it('listProjects fetches each configured project', async () => {
    mockFetch
      .mockResolvedValueOnce(okResponse({ gid: 'proj1', name: 'Project 1' }))
      .mockResolvedValueOnce(okResponse({ gid: 'proj2', name: 'Project 2' }))

    const projects = await listProjects()
    expect(projects).toHaveLength(2)
    expect(projects[0].name).toBe('Project 1')
    expect(mockFetch).toHaveBeenCalledTimes(2)
    const [url1] = mockFetch.mock.calls[0] as [string]
    const [url2] = mockFetch.mock.calls[1] as [string]
    expect(url1).toContain('/projects/proj1')
    expect(url2).toContain('/projects/proj2')
  })

  it('createTask posts to Asana and returns gid', async () => {
    mockFetch.mockResolvedValueOnce(
      okResponse({ gid: 'task123', name: 'Test task', permalink_url: 'https://app.asana.com/0/task123' })
    )
    const result = await createTask({ name: 'Test task', project_id: 'proj1' })
    expect(result.gid).toBe('task123')
    const [url, opts] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/tasks')
    expect(opts.method).toBe('POST')
  })

  it('listTasks returns array of tasks', async () => {
    mockFetch.mockResolvedValueOnce(
      okResponse([{ gid: 't1', name: 'Task 1', due_on: null, assignee: null, completed: false }])
    )
    const tasks = await listTasks({ project_id: 'proj1' })
    expect(tasks).toHaveLength(1)
    expect(tasks[0].gid).toBe('t1')
  })

  it('completeTask sends completed: true', async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ gid: 't1', completed: true }))
    await completeTask('t1')
    const [, opts] = mockFetch.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(opts.body as string)
    expect(body.data.completed).toBe(true)
  })

  it('throws when not authorised', async () => {
    const { getValidToken } = await import('../src/asana-oauth.js')
    vi.mocked(getValidToken).mockResolvedValueOnce(null)
    await expect(listProjects()).rejects.toThrow('Asana не авторизован')
  })

  it('retries on 429 and succeeds on second attempt', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: { get: (h: string) => h === 'Retry-After' ? '0' : null },
      } as unknown as Response)
      .mockResolvedValueOnce(okResponse({ gid: 't1', completed: true }))

    const result = await completeTask('t1')
    expect(result.gid).toBe('t1')
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })
})
