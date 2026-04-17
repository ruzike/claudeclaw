import fs from 'node:fs'
import path from 'node:path'
import { getValidToken } from './asana-oauth.js'
import { ASANA_PROJECT_IDS } from './config.js'
import { logger } from './logger.js'

const BASE      = 'https://app.asana.com/api/1.0'
const MAX_RETRY = 3

// ─── base fetch ───────────────────────────────────────────────────────

interface AsanaEnvelope<T> {
  data: T
  next_page?: { offset: string; path: string; uri: string } | null
}

async function asanaFetchEnvelope<T>(
  apiPath: string,
  options: RequestInit = {}
): Promise<AsanaEnvelope<T>> {
  const token = await getValidToken()
  if (!token) throw new Error('Asana не авторизован. Используйте /asana auth')

  const url = apiPath.startsWith('http') ? apiPath : `${BASE}${apiPath}`

  for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept:         'application/json',
        ...(options.headers ?? {}),
      },
    })

    if (res.status === 429) {
      const wait = Math.min(Number(res.headers.get('Retry-After') ?? '5'), 60)
      logger.warn({ attempt, wait }, 'asana rate limit — retrying')
      await new Promise((r) => setTimeout(r, wait * 1000))
      continue
    }

    // 5xx backoff: exponential with jitter, respects Retry-After if provided.
    if (res.status >= 500 && res.status < 600 && attempt < MAX_RETRY) {
      const retryAfter = Number(res.headers.get('Retry-After') ?? '0')
      const backoff = retryAfter > 0
        ? Math.min(retryAfter, 60) * 1000
        : Math.min(1000 * 2 ** (attempt - 1), 8000) + Math.random() * 500
      logger.warn({ attempt, status: res.status, backoff }, 'asana 5xx — retrying')
      await new Promise((r) => setTimeout(r, backoff))
      continue
    }

    if (!res.ok) {
      const body = await res.text()
      // 410 Gone → webhook retired by Asana; surface a tagged error so caller can deactivate.
      if (res.status === 410) {
        const err = new Error(`Asana 410 Gone: ${body}`)
        ;(err as any).code = 'ASANA_GONE'
        throw err
      }
      throw new Error(`Asana API error ${res.status}: ${body}`)
    }

    // Asana returns JSON envelope for all successful responses (including DELETE).
    return (await res.json()) as AsanaEnvelope<T>
  }

  throw new Error('Asana request failed after retries')
}

async function asanaFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const env = await asanaFetchEnvelope<T>(path, options)
  return env.data
}

// Iterates through all pages of a list endpoint and returns the concatenated
// `data` array. Use only for endpoints that return an array in `data`.
async function asanaFetchAll<T>(path: string): Promise<T[]> {
  const results: T[] = []
  let nextPath: string | null = path
  // Ensure pagination limit — Asana allows up to 100 per page.
  if (nextPath && !/[?&]limit=/.test(nextPath)) {
    nextPath += (nextPath.includes('?') ? '&' : '?') + 'limit=100'
  }
  while (nextPath) {
    const envelope: AsanaEnvelope<T[]> = await asanaFetchEnvelope<T[]>(nextPath)
    if (Array.isArray(envelope.data)) results.push(...envelope.data)
    nextPath = envelope.next_page?.uri ?? null
  }
  return results
}

// ─── types ────────────────────────────────────────────────────────────

export interface AsanaProject { gid: string; name: string; color?: string }

export interface CreateProjectParams {
  name: string
  notes?: string
  color?: string   // e.g. 'light-green', 'light-blue', 'light-red'
}

export interface AsanaTask {
  gid: string
  name: string
  notes?: string
  due_on: string | null
  assignee: { gid: string; name: string } | null
  completed: boolean
  permalink_url?: string
}

export interface AsanaMember { gid: string; name: string }

export interface AsanaUser  { gid: string; name: string; email?: string }

export interface AsanaWorkspace { gid: string; name: string; is_organization?: boolean }

export interface AsanaStory {
  gid:       string
  text?:     string
  html_text?: string
  created_at: string
  created_by: { gid: string; name: string } | null
  type?:      string   // 'comment' | 'system'
}

export interface AsanaSection { gid: string; name: string }

export interface AsanaAttachment {
  gid:          string
  name:         string
  resource_type: string
  download_url?: string
  permanent_url?: string
  host?:        string
  size?:        number
  parent?:      { gid: string; name?: string; resource_type: string }
}

export interface AsanaEnumOption {
  gid:      string
  name:     string
  enabled?: boolean
  color?:   string
}

export interface AsanaCustomField {
  gid:           string
  name:          string
  resource_type?: string
  type?:         string   // text | number | enum | multi_enum | date | people
  description?:  string
  enum_options?: AsanaEnumOption[]
  precision?:    number
  format?:       string
  is_global_to_workspace?: boolean
}

export interface AsanaCustomFieldSetting {
  gid:           string
  resource_type?: string
  custom_field:  AsanaCustomField
}

export interface AsanaTag {
  gid:       string
  name:      string
  color?:    string
  notes?:    string
}

export interface AsanaTeam {
  gid:      string
  name:     string
  description?: string
}

export interface AsanaTeamMembership {
  gid:       string
  user:      { gid: string; name: string } | null
  team:      { gid: string; name: string } | null
  is_guest?: boolean
  is_admin?: boolean
}

export interface AsanaPortfolio {
  gid:        string
  name:       string
  color?:     string
  owner?:     { gid: string; name: string } | null
}

export interface AsanaGoal {
  gid:        string
  name:       string
  status?:    string
  owner?:     { gid: string; name: string } | null
  due_on?:    string | null
}

export interface AsanaProjectTaskCounts {
  num_tasks?:              number
  num_incomplete_tasks?:   number
  num_completed_tasks?:    number
  num_milestones?:         number
  num_incomplete_milestones?: number
  num_completed_milestones?:  number
}

export interface AsanaSearchResult {
  gid:  string
  name: string
  resource_type: string
  completed?: boolean
  assignee?: { gid: string; name: string } | null
  due_on?:   string | null
  permalink_url?: string
}

export interface AsanaBatchAction {
  relative_path: string
  method:        'GET' | 'POST' | 'PUT' | 'DELETE'
  data?:         Record<string, unknown>
  options?:      Record<string, unknown>
}

export interface AsanaBatchResponse<T = unknown> {
  status_code: number
  headers?:    Record<string, string>
  body:        { data?: T; errors?: Array<{ message: string }> }
}

export interface AsanaWebhookInfo {
  gid:      string
  resource: { gid: string; name?: string; resource_type: string }
  target:   string
  active:   boolean
}

export interface TypeaheadResult {
  gid: string
  name: string
  resource_type: string
}

export interface CreateTaskParams {
  name: string
  notes?: string
  due_on?: string
  project_id?: string
  assignee_gid?: string
}

export interface UpdateTaskParams {
  name?: string
  notes?: string
  due_on?: string
  assignee_gid?: string
}

// ─── projects ─────────────────────────────────────────────────────────

export async function createProject(params: CreateProjectParams): Promise<AsanaProject> {
  const workspace = await asanaFetch<{ gid: string }>('/users/me?opt_fields=workspaces.gid')
    .then((u: any) => u.workspaces?.[0]?.gid as string)
  if (!workspace) throw new Error('Не удалось определить workspace')

  const body: Record<string, unknown> = { name: params.name, workspace }
  if (params.notes) body.notes = params.notes
  if (params.color) body.color = params.color

  return asanaFetch<AsanaProject>('/projects', {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function listProjects(): Promise<AsanaProject[]> {
  const results: AsanaProject[] = []
  for (const gid of ASANA_PROJECT_IDS) {
    try {
      const p = await asanaFetch<AsanaProject>(`/projects/${gid}?opt_fields=gid,name`)
      results.push(p)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('не авторизован')) throw err
      logger.warn({ gid, err }, 'failed to fetch project')
    }
  }
  return results
}

// ─── tasks ────────────────────────────────────────────────────────────

export async function listTasks(opts: {
  project_id?: string
  assignee?: string
  include_completed?: boolean
} = {}): Promise<AsanaTask[]> {
  const pids = opts.project_id ? [opts.project_id] : ASANA_PROJECT_IDS
  const all: AsanaTask[] = []

  for (const pid of pids) {
    const params = new URLSearchParams({
      project:    pid,
      opt_fields: 'gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url',
    })
    if (!opts.include_completed) params.set('completed_since', 'now')
    if (opts.assignee) params.set('assignee', opts.assignee)
    const tasks = await asanaFetchAll<AsanaTask>(`/tasks?${params.toString()}`)
    all.push(...tasks)
  }

  return all
}

export async function getTask(taskId: string): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(
    `/tasks/${taskId}?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url`
  )
}

export async function createTask(params: CreateTaskParams): Promise<AsanaTask> {
  const projectId = params.project_id ?? ASANA_PROJECT_IDS[0]
  if (!projectId) {
    throw new Error('createTask: no project_id supplied and ASANA_PROJECT_IDS is not configured')
  }

  const body: Record<string, unknown> = { name: params.name }
  if (params.notes)        body.notes    = params.notes
  if (params.due_on)       body.due_on   = params.due_on
  if (params.assignee_gid) body.assignee = params.assignee_gid
  body.projects = [projectId]

  return asanaFetch<AsanaTask>('/tasks', {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function updateTask(taskId: string, params: UpdateTaskParams): Promise<AsanaTask> {
  const body: Record<string, unknown> = {}
  if (params.name !== undefined)         body.name     = params.name
  if (params.notes !== undefined)        body.notes    = params.notes
  if (params.due_on !== undefined)       body.due_on   = params.due_on
  if (params.assignee_gid !== undefined) body.assignee = params.assignee_gid

  return asanaFetch<AsanaTask>(`/tasks/${taskId}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: body }),
  })
}

export async function completeTask(taskId: string): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(`/tasks/${taskId}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: { completed: true } }),
  })
}

export async function deleteTask(taskId: string): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskId}`, { method: 'DELETE' })
}

// ─── subtasks ─────────────────────────────────────────────────────────

export async function listSubtasks(parentTaskGid: string): Promise<AsanaTask[]> {
  return asanaFetchAll<AsanaTask>(
    `/tasks/${parentTaskGid}/subtasks?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url`
  )
}

export async function createSubtask(
  parentTaskGid: string,
  params:        CreateTaskParams
): Promise<AsanaTask> {
  const body: Record<string, unknown> = { name: params.name }
  if (params.notes)        body.notes    = params.notes
  if (params.due_on)       body.due_on   = params.due_on
  if (params.assignee_gid) body.assignee = params.assignee_gid
  return asanaFetch<AsanaTask>(`/tasks/${parentTaskGid}/subtasks`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

// ─── stories (comments) ───────────────────────────────────────────────

export async function addComment(
  taskGid: string,
  text:    string,
  opts:   { html?: boolean } = {}
): Promise<AsanaStory> {
  const body: Record<string, unknown> = opts.html
    ? { html_text: text }
    : { text }
  return asanaFetch<AsanaStory>(`/tasks/${taskGid}/stories`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function listStories(taskGid: string): Promise<AsanaStory[]> {
  return asanaFetchAll<AsanaStory>(
    `/tasks/${taskGid}/stories?opt_fields=gid,text,html_text,created_at,created_by.name,type`
  )
}

// ─── sections ─────────────────────────────────────────────────────────

export async function listSections(projectGid: string): Promise<AsanaSection[]> {
  return asanaFetchAll<AsanaSection>(
    `/projects/${projectGid}/sections?opt_fields=gid,name`
  )
}

export async function addTaskToSection(sectionGid: string, taskGid: string): Promise<void> {
  await asanaFetch<unknown>(`/sections/${sectionGid}/addTask`, {
    method: 'POST',
    body:   JSON.stringify({ data: { task: taskGid } }),
  })
}

// ─── users & workspaces ───────────────────────────────────────────────

export async function getMe(): Promise<AsanaUser & { workspaces: AsanaWorkspace[] }> {
  return asanaFetch<AsanaUser & { workspaces: AsanaWorkspace[] }>(
    '/users/me?opt_fields=gid,name,email,workspaces.gid,workspaces.name,workspaces.is_organization'
  )
}

export async function listWorkspaces(): Promise<AsanaWorkspace[]> {
  return asanaFetchAll<AsanaWorkspace>('/workspaces?opt_fields=gid,name,is_organization')
}

/** Tasks assigned to the current user in the given workspace. */
export async function listMyTasks(workspaceGid?: string, includeCompleted = false): Promise<AsanaTask[]> {
  const workspace = workspaceGid ?? (await getMe()).workspaces?.[0]?.gid
  if (!workspace) throw new Error('listMyTasks: no workspace available')
  const params = new URLSearchParams({
    assignee:   'me',
    workspace,
    opt_fields: 'gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url,projects.name',
  })
  if (!includeCompleted) params.set('completed_since', 'now')
  return asanaFetchAll<AsanaTask>(`/tasks?${params.toString()}`)
}

/** Workspace typeahead — search users, projects, tasks, tags by name. */
export async function searchTypeahead(
  workspaceGid: string,
  query:        string,
  resourceType: 'user' | 'project' | 'task' | 'tag' | 'team' | 'portfolio' = 'user',
  count = 20
): Promise<TypeaheadResult[]> {
  const params = new URLSearchParams({
    resource_type: resourceType,
    query,
    count: String(count),
    opt_fields: 'gid,name,resource_type',
  })
  return asanaFetch<TypeaheadResult[]>(
    `/workspaces/${workspaceGid}/typeahead?${params.toString()}`
  )
}

// ─── members ──────────────────────────────────────────────────────────

export async function listMembers(projectId: string): Promise<AsanaMember[]> {
  return asanaFetch<AsanaMember[]>(`/projects/${projectId}/members?opt_fields=gid,name`)
}

// ─── webhooks ─────────────────────────────────────────────────────────

export async function registerWebhook(
  resourceGid: string,
  targetUrl: string
): Promise<{ gid: string }> {
  return asanaFetch<{ gid: string }>('/webhooks', {
    method: 'POST',
    body:   JSON.stringify({
      data: {
        resource: resourceGid,
        target:   targetUrl,
        filters: [
          { resource_type: 'task', action: 'added' },
          { resource_type: 'task', action: 'changed' },
          { resource_type: 'task', action: 'removed' },
        ],
      },
    }),
  })
}

export async function listWebhooksRemote(workspaceGid: string): Promise<AsanaWebhookInfo[]> {
  return asanaFetchAll<AsanaWebhookInfo>(
    `/webhooks?workspace=${workspaceGid}&opt_fields=gid,resource.gid,resource.name,resource.resource_type,target,active`
  )
}

export async function deleteWebhookRemote(webhookGid: string): Promise<void> {
  await asanaFetch<unknown>(`/webhooks/${webhookGid}`, { method: 'DELETE' })
}

// ─── custom fields ────────────────────────────────────────────────────

/**
 * Set a custom field value on a task.
 *
 * Value format per field type:
 *   - text/number         → string or number (sent as-is)
 *   - enum                → GID of the enum option
 *   - multi_enum          → array of GIDs
 *   - date                → ISO date string "YYYY-MM-DD"
 *   - people              → user GID
 *
 * Caller is responsible for supplying the correct format — see
 * GET /tasks/{gid}?opt_fields=custom_fields to inspect field types.
 */
export async function setCustomField(
  taskGid:  string,
  fieldGid: string,
  value:    string | number | string[] | null
): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(`/tasks/${taskGid}`, {
    method: 'PUT',
    body:   JSON.stringify({
      data: { custom_fields: { [fieldGid]: value } },
    }),
  })
}

// ─── attachments ──────────────────────────────────────────────────────

export async function uploadAttachment(
  parentTaskGid: string,
  filePath:      string,
  filename?:     string
): Promise<AsanaAttachment> {
  const token = await getValidToken()
  if (!token) throw new Error('Asana не авторизован. Используйте /asana auth')

  const buffer   = await fs.promises.readFile(filePath)
  const baseName = filename ?? path.basename(filePath)

  const form = new FormData()
  form.append('parent', parentTaskGid)
  form.append('file', new Blob([buffer]), baseName)

  for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
    const res = await fetch(`${BASE}/attachments`, {
      method:  'POST',
      headers: { Authorization: `Bearer ${token}` },
      body:    form,
    })

    if (res.status === 429) {
      const wait = Math.min(Number(res.headers.get('Retry-After') ?? '5'), 60)
      logger.warn({ attempt, wait }, 'asana attachment rate limit — retrying')
      await new Promise((r) => setTimeout(r, wait * 1000))
      continue
    }

    if (res.status >= 500 && res.status < 600 && attempt < MAX_RETRY) {
      const backoff = Math.min(1000 * 2 ** (attempt - 1), 8000)
      logger.warn({ attempt, status: res.status }, 'asana attachment 5xx — retrying')
      await new Promise((r) => setTimeout(r, backoff))
      continue
    }

    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Asana attachment error ${res.status}: ${body}`)
    }

    const env = (await res.json()) as AsanaEnvelope<AsanaAttachment>
    return env.data
  }

  throw new Error('Asana attachment upload failed after retries')
}

export async function listAttachments(taskGid: string): Promise<AsanaAttachment[]> {
  return asanaFetchAll<AsanaAttachment>(
    `/tasks/${taskGid}/attachments?opt_fields=gid,name,resource_type,download_url,permanent_url,host,size`
  )
}

export async function getAttachment(attachmentGid: string): Promise<AsanaAttachment> {
  return asanaFetch<AsanaAttachment>(
    `/attachments/${attachmentGid}?opt_fields=gid,name,resource_type,download_url,permanent_url,host,size,parent.gid,parent.name,parent.resource_type`
  )
}

export async function deleteAttachment(attachmentGid: string): Promise<void> {
  await asanaFetch<unknown>(`/attachments/${attachmentGid}`, { method: 'DELETE' })
}

/**
 * Attach a URL to a task. Unlike uploadAttachment(), this does not upload
 * bytes — Asana will show the link as an "external" attachment.
 */
export async function attachUrl(
  parentTaskGid: string,
  url:           string,
  name?:         string
): Promise<AsanaAttachment> {
  const token = await getValidToken()
  if (!token) throw new Error('Asana не авторизован. Используйте /asana auth')
  const form = new FormData()
  form.append('parent', parentTaskGid)
  form.append('resource_subtype', 'external')
  form.append('url', url)
  if (name) form.append('name', name)
  const res = await fetch(`${BASE}/attachments`, {
    method:  'POST',
    headers: { Authorization: `Bearer ${token}` },
    body:    form,
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Asana attachment error ${res.status}: ${body}`)
  }
  const env = (await res.json()) as AsanaEnvelope<AsanaAttachment>
  return env.data
}

// ─── custom fields: discovery & definitions ───────────────────────────

/** List custom fields configured on a project (with enum options). */
export async function listProjectCustomFields(projectGid: string): Promise<AsanaCustomFieldSetting[]> {
  return asanaFetchAll<AsanaCustomFieldSetting>(
    `/projects/${projectGid}/custom_field_settings?opt_fields=gid,custom_field.gid,custom_field.name,custom_field.type,custom_field.description,custom_field.enum_options.gid,custom_field.enum_options.name,custom_field.enum_options.enabled,custom_field.enum_options.color,custom_field.precision,custom_field.format`
  )
}

/** List all custom fields in a workspace (workspace-wide / global). */
export async function listWorkspaceCustomFields(workspaceGid: string): Promise<AsanaCustomField[]> {
  return asanaFetchAll<AsanaCustomField>(
    `/workspaces/${workspaceGid}/custom_fields?opt_fields=gid,name,type,description,enum_options.gid,enum_options.name,enum_options.enabled,is_global_to_workspace`
  )
}

export async function getCustomField(fieldGid: string): Promise<AsanaCustomField> {
  return asanaFetch<AsanaCustomField>(
    `/custom_fields/${fieldGid}?opt_fields=gid,name,type,description,enum_options.gid,enum_options.name,enum_options.enabled,precision,format,is_global_to_workspace`
  )
}

export interface CreateCustomFieldParams {
  workspace_gid: string
  name:          string
  resource_subtype: 'text' | 'number' | 'enum' | 'multi_enum' | 'date' | 'people'
  description?:  string
  precision?:    number
  format?:       'currency' | 'identifier' | 'percentage' | 'custom' | 'duration' | 'none'
  enum_options?: Array<{ name: string; color?: string; enabled?: boolean }>
  currency_code?: string
}

export async function createCustomField(params: CreateCustomFieldParams): Promise<AsanaCustomField> {
  const body: Record<string, unknown> = {
    workspace: params.workspace_gid,
    name:      params.name,
    resource_subtype: params.resource_subtype,
  }
  if (params.description)   body.description = params.description
  if (params.precision !== undefined) body.precision = params.precision
  if (params.format)        body.format = params.format
  if (params.enum_options)  body.enum_options = params.enum_options
  if (params.currency_code) body.currency_code = params.currency_code
  return asanaFetch<AsanaCustomField>('/custom_fields', {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function updateCustomField(
  fieldGid: string,
  params:   Partial<Pick<CreateCustomFieldParams, 'name' | 'description' | 'precision' | 'format'>>
): Promise<AsanaCustomField> {
  return asanaFetch<AsanaCustomField>(`/custom_fields/${fieldGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

export async function deleteCustomField(fieldGid: string): Promise<void> {
  await asanaFetch<unknown>(`/custom_fields/${fieldGid}`, { method: 'DELETE' })
}

export async function addEnumOption(
  fieldGid: string,
  name:     string,
  opts:    { color?: string; enabled?: boolean; insert_before?: string; insert_after?: string } = {}
): Promise<AsanaEnumOption> {
  const body: Record<string, unknown> = { name }
  if (opts.color)         body.color         = opts.color
  if (opts.enabled !== undefined) body.enabled = opts.enabled
  if (opts.insert_before) body.insert_before  = opts.insert_before
  if (opts.insert_after)  body.insert_after   = opts.insert_after
  return asanaFetch<AsanaEnumOption>(`/custom_fields/${fieldGid}/enum_options`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function updateEnumOption(
  enumOptionGid: string,
  params: Partial<{ name: string; color: string; enabled: boolean }>
): Promise<AsanaEnumOption> {
  return asanaFetch<AsanaEnumOption>(`/enum_options/${enumOptionGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

/** Read a task with custom_fields expanded. */
export async function getTaskWithCustomFields(taskGid: string): Promise<AsanaTask & { custom_fields?: Array<{
  gid: string
  name: string
  type?: string
  text_value?: string
  number_value?: number
  display_value?: string
  enum_value?: AsanaEnumOption | null
  multi_enum_values?: AsanaEnumOption[]
  date_value?: { date: string; date_time?: string | null } | null
  people_value?: Array<{ gid: string; name: string }>
}> }> {
  return asanaFetch<any>(
    `/tasks/${taskGid}?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url,custom_fields.gid,custom_fields.name,custom_fields.type,custom_fields.text_value,custom_fields.number_value,custom_fields.display_value,custom_fields.enum_value.gid,custom_fields.enum_value.name,custom_fields.multi_enum_values.gid,custom_fields.multi_enum_values.name,custom_fields.date_value.date,custom_fields.people_value.gid,custom_fields.people_value.name`
  )
}

// Attach/detach a custom field setting to a project.
export async function addProjectCustomFieldSetting(
  projectGid: string,
  customFieldGid: string,
  opts: { is_important?: boolean; insert_before?: string; insert_after?: string } = {}
): Promise<AsanaCustomFieldSetting> {
  const body: Record<string, unknown> = { custom_field: customFieldGid }
  if (opts.is_important !== undefined) body.is_important = opts.is_important
  if (opts.insert_before) body.insert_before = opts.insert_before
  if (opts.insert_after)  body.insert_after  = opts.insert_after
  return asanaFetch<AsanaCustomFieldSetting>(`/projects/${projectGid}/addCustomFieldSetting`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function removeProjectCustomFieldSetting(
  projectGid: string,
  customFieldGid: string
): Promise<void> {
  await asanaFetch<unknown>(`/projects/${projectGid}/removeCustomFieldSetting`, {
    method: 'POST',
    body:   JSON.stringify({ data: { custom_field: customFieldGid } }),
  })
}

// ─── full-text task search ────────────────────────────────────────────

export interface TaskSearchOptions {
  text?:                 string
  completed?:            boolean
  assignee_any?:         string[]    // user GIDs
  assignee_not?:         string[]
  projects_any?:         string[]
  projects_all?:         string[]
  projects_not?:         string[]
  sections_any?:         string[]
  tags_any?:             string[]
  tags_all?:             string[]
  tags_not?:             string[]
  followers_any?:        string[]
  due_on_before?:        string
  due_on_after?:         string
  due_on?:               string
  modified_on_before?:   string
  modified_on_after?:    string
  modified_on?:          string
  created_on_before?:    string
  created_on_after?:     string
  is_blocked?:           boolean
  is_blocking?:          boolean
  sort_by?:              'due_date' | 'created_at' | 'completed_at' | 'likes' | 'modified_at'
  sort_ascending?:       boolean
  limit?:                number
}

/**
 * Full-text task search within a workspace. Requires Asana premium.
 * Enforces its own 60 req/min/org cap — caller should throttle if spamming.
 */
export async function searchTasks(
  workspaceGid: string,
  opts:         TaskSearchOptions
): Promise<AsanaSearchResult[]> {
  const params = new URLSearchParams()
  const pushList = (k: string, v?: string[]) => {
    if (v && v.length) params.set(k, v.join(','))
  }
  if (opts.text)               params.set('text', opts.text)
  if (opts.completed !== undefined) params.set('completed', String(opts.completed))
  pushList('assignee.any',  opts.assignee_any)
  pushList('assignee.not',  opts.assignee_not)
  pushList('projects.any',  opts.projects_any)
  pushList('projects.all',  opts.projects_all)
  pushList('projects.not',  opts.projects_not)
  pushList('sections.any',  opts.sections_any)
  pushList('tags.any',      opts.tags_any)
  pushList('tags.all',      opts.tags_all)
  pushList('tags.not',      opts.tags_not)
  pushList('followers.any', opts.followers_any)
  if (opts.due_on)             params.set('due_on', opts.due_on)
  if (opts.due_on_before)      params.set('due_on.before', opts.due_on_before)
  if (opts.due_on_after)       params.set('due_on.after',  opts.due_on_after)
  if (opts.modified_on)        params.set('modified_on', opts.modified_on)
  if (opts.modified_on_before) params.set('modified_on.before', opts.modified_on_before)
  if (opts.modified_on_after)  params.set('modified_on.after',  opts.modified_on_after)
  if (opts.created_on_before)  params.set('created_on.before', opts.created_on_before)
  if (opts.created_on_after)   params.set('created_on.after',  opts.created_on_after)
  if (opts.is_blocked !== undefined)  params.set('is_blocked',  String(opts.is_blocked))
  if (opts.is_blocking !== undefined) params.set('is_blocking', String(opts.is_blocking))
  if (opts.sort_by)            params.set('sort_by', opts.sort_by)
  if (opts.sort_ascending !== undefined) params.set('sort_ascending', String(opts.sort_ascending))
  params.set('limit', String(Math.min(opts.limit ?? 50, 100)))
  params.set('opt_fields', 'gid,name,resource_type,completed,assignee.name,assignee.gid,due_on,permalink_url')
  // Note: /workspaces/{gid}/tasks/search does NOT support pagination (offset)
  return asanaFetch<AsanaSearchResult[]>(
    `/workspaces/${workspaceGid}/tasks/search?${params.toString()}`
  )
}

/** Lookup a task by its human-readable custom ID (e.g. "AX-42"). */
export async function getTaskByCustomId(
  workspaceGid: string,
  customId:     string
): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(
    `/workspaces/${workspaceGid}/tasks/custom_id/${encodeURIComponent(customId)}?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url`
  )
}

// ─── task relationships: followers / parent / dependencies / duplicate ─

export async function addFollowers(taskGid: string, userGids: string[]): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(`/tasks/${taskGid}/addFollowers`, {
    method: 'POST',
    body:   JSON.stringify({ data: { followers: userGids } }),
  })
}

export async function removeFollowers(taskGid: string, userGids: string[]): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(`/tasks/${taskGid}/removeFollowers`, {
    method: 'POST',
    body:   JSON.stringify({ data: { followers: userGids } }),
  })
}

export async function setParent(
  taskGid: string,
  parentGid: string | null,
  opts: { insert_before?: string; insert_after?: string } = {}
): Promise<AsanaTask> {
  const body: Record<string, unknown> = { parent: parentGid }
  if (opts.insert_before) body.insert_before = opts.insert_before
  if (opts.insert_after)  body.insert_after  = opts.insert_after
  return asanaFetch<AsanaTask>(`/tasks/${taskGid}/setParent`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function listDependencies(taskGid: string): Promise<AsanaTask[]> {
  return asanaFetchAll<AsanaTask>(
    `/tasks/${taskGid}/dependencies?opt_fields=gid,name,completed,due_on,assignee.name,assignee.gid`
  )
}

export async function listDependents(taskGid: string): Promise<AsanaTask[]> {
  return asanaFetchAll<AsanaTask>(
    `/tasks/${taskGid}/dependents?opt_fields=gid,name,completed,due_on,assignee.name,assignee.gid`
  )
}

export async function addDependencies(taskGid: string, dependencyGids: string[]): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskGid}/addDependencies`, {
    method: 'POST',
    body:   JSON.stringify({ data: { dependencies: dependencyGids } }),
  })
}

export async function removeDependencies(taskGid: string, dependencyGids: string[]): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskGid}/removeDependencies`, {
    method: 'POST',
    body:   JSON.stringify({ data: { dependencies: dependencyGids } }),
  })
}

export async function addDependents(taskGid: string, dependentGids: string[]): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskGid}/addDependents`, {
    method: 'POST',
    body:   JSON.stringify({ data: { dependents: dependentGids } }),
  })
}

export async function removeDependents(taskGid: string, dependentGids: string[]): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskGid}/removeDependents`, {
    method: 'POST',
    body:   JSON.stringify({ data: { dependents: dependentGids } }),
  })
}

export interface DuplicateTaskParams {
  name:        string
  include?:    Array<
    'notes' | 'assignee' | 'subtasks' | 'attachments' | 'tags' | 'followers' |
    'projects' | 'dates' | 'dependencies' | 'parent'
  >
}

/** Schedules a task duplication job; returns a job object (not a task). */
export async function duplicateTask(
  taskGid: string,
  params:  DuplicateTaskParams
): Promise<{ gid: string; resource_type: string; status?: string }> {
  const body: Record<string, unknown> = { name: params.name }
  if (params.include) body.include = params.include.join(',')
  return asanaFetch<{ gid: string; resource_type: string; status?: string }>(
    `/tasks/${taskGid}/duplicate`,
    { method: 'POST', body: JSON.stringify({ data: body }) }
  )
}

/** Add/remove a task to/from a project. */
export async function addProjectToTask(
  taskGid:    string,
  projectGid: string,
  opts: { section?: string; insert_before?: string; insert_after?: string } = {}
): Promise<void> {
  const body: Record<string, unknown> = { project: projectGid }
  if (opts.section)        body.section        = opts.section
  if (opts.insert_before)  body.insert_before  = opts.insert_before
  if (opts.insert_after)   body.insert_after   = opts.insert_after
  await asanaFetch<unknown>(`/tasks/${taskGid}/addProject`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function removeProjectFromTask(
  taskGid:    string,
  projectGid: string
): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskGid}/removeProject`, {
    method: 'POST',
    body:   JSON.stringify({ data: { project: projectGid } }),
  })
}

export async function listTaskProjects(taskGid: string): Promise<AsanaProject[]> {
  return asanaFetchAll<AsanaProject>(
    `/tasks/${taskGid}/projects?opt_fields=gid,name,color`
  )
}

// ─── tags ─────────────────────────────────────────────────────────────

export async function listTags(workspaceGid: string): Promise<AsanaTag[]> {
  return asanaFetchAll<AsanaTag>(
    `/workspaces/${workspaceGid}/tags?opt_fields=gid,name,color,notes`
  )
}

export async function getTag(tagGid: string): Promise<AsanaTag> {
  return asanaFetch<AsanaTag>(`/tags/${tagGid}?opt_fields=gid,name,color,notes`)
}

export async function createTag(
  workspaceGid: string,
  params: { name: string; color?: string; notes?: string }
): Promise<AsanaTag> {
  const body: Record<string, unknown> = { name: params.name }
  if (params.color) body.color = params.color
  if (params.notes) body.notes = params.notes
  return asanaFetch<AsanaTag>(`/workspaces/${workspaceGid}/tags`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function updateTag(
  tagGid: string,
  params: Partial<{ name: string; color: string; notes: string }>
): Promise<AsanaTag> {
  return asanaFetch<AsanaTag>(`/tags/${tagGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

export async function deleteTag(tagGid: string): Promise<void> {
  await asanaFetch<unknown>(`/tags/${tagGid}`, { method: 'DELETE' })
}

export async function listTasksForTag(tagGid: string): Promise<AsanaTask[]> {
  return asanaFetchAll<AsanaTask>(
    `/tags/${tagGid}/tasks?opt_fields=gid,name,completed,due_on,assignee.name,assignee.gid,permalink_url`
  )
}

export async function listTaskTags(taskGid: string): Promise<AsanaTag[]> {
  return asanaFetchAll<AsanaTag>(
    `/tasks/${taskGid}/tags?opt_fields=gid,name,color`
  )
}

export async function addTagToTask(taskGid: string, tagGid: string): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskGid}/addTag`, {
    method: 'POST',
    body:   JSON.stringify({ data: { tag: tagGid } }),
  })
}

export async function removeTagFromTask(taskGid: string, tagGid: string): Promise<void> {
  await asanaFetch<unknown>(`/tasks/${taskGid}/removeTag`, {
    method: 'POST',
    body:   JSON.stringify({ data: { tag: tagGid } }),
  })
}

// ─── projects (CRUD + discovery + sections) ───────────────────────────

export async function getProject(projectGid: string): Promise<AsanaProject & {
  notes?: string; archived?: boolean; color?: string; created_at?: string; modified_at?: string
}> {
  return asanaFetch<any>(
    `/projects/${projectGid}?opt_fields=gid,name,notes,archived,color,created_at,modified_at,owner.name,owner.gid`
  )
}

export async function updateProject(
  projectGid: string,
  params: Partial<{ name: string; notes: string; color: string; archived: boolean; public: boolean; default_view: string }>
): Promise<AsanaProject> {
  return asanaFetch<AsanaProject>(`/projects/${projectGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

export async function deleteProject(projectGid: string): Promise<void> {
  await asanaFetch<unknown>(`/projects/${projectGid}`, { method: 'DELETE' })
}

export async function duplicateProject(
  projectGid: string,
  params: { name: string; team?: string; include?: string[]; schedule_dates?: { should_skip_weekends?: boolean; due_on?: string; start_on?: string } }
): Promise<{ gid: string; resource_type: string; status?: string }> {
  const body: Record<string, unknown> = { name: params.name }
  if (params.team)    body.team    = params.team
  if (params.include) body.include = params.include.join(',')
  if (params.schedule_dates) body.schedule_dates = params.schedule_dates
  return asanaFetch<any>(`/projects/${projectGid}/duplicate`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function listWorkspaceProjects(
  workspaceGid: string,
  opts: { archived?: boolean } = {}
): Promise<AsanaProject[]> {
  const params = new URLSearchParams({
    opt_fields: 'gid,name,color,archived,notes',
  })
  if (opts.archived !== undefined) params.set('archived', String(opts.archived))
  return asanaFetchAll<AsanaProject>(
    `/workspaces/${workspaceGid}/projects?${params.toString()}`
  )
}

export async function listTeamProjects(teamGid: string): Promise<AsanaProject[]> {
  return asanaFetchAll<AsanaProject>(
    `/teams/${teamGid}/projects?opt_fields=gid,name,color,archived`
  )
}

export async function getProjectTaskCounts(projectGid: string): Promise<AsanaProjectTaskCounts> {
  return asanaFetch<AsanaProjectTaskCounts>(
    `/projects/${projectGid}/task_counts?opt_fields=num_tasks,num_incomplete_tasks,num_completed_tasks,num_milestones,num_incomplete_milestones,num_completed_milestones`
  )
}

export async function createSection(
  projectGid: string,
  params: { name: string; insert_before?: string; insert_after?: string }
): Promise<AsanaSection> {
  const body: Record<string, unknown> = { name: params.name }
  if (params.insert_before) body.insert_before = params.insert_before
  if (params.insert_after)  body.insert_after  = params.insert_after
  return asanaFetch<AsanaSection>(`/projects/${projectGid}/sections`, {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function updateSection(
  sectionGid: string,
  params: { name?: string }
): Promise<AsanaSection> {
  return asanaFetch<AsanaSection>(`/sections/${sectionGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

export async function deleteSection(sectionGid: string): Promise<void> {
  await asanaFetch<unknown>(`/sections/${sectionGid}`, { method: 'DELETE' })
}

export async function listTasksInSection(
  sectionGid: string,
  opts: { include_completed?: boolean } = {}
): Promise<AsanaTask[]> {
  const params = new URLSearchParams({
    opt_fields: 'gid,name,notes,completed,due_on,assignee.name,assignee.gid,permalink_url',
  })
  if (!opts.include_completed) params.set('completed_since', 'now')
  return asanaFetchAll<AsanaTask>(`/sections/${sectionGid}/tasks?${params.toString()}`)
}

// ─── users ────────────────────────────────────────────────────────────

export async function getUser(userGid: string): Promise<AsanaUser & { photo?: { image_60x60?: string } | null }> {
  return asanaFetch<any>(
    `/users/${userGid}?opt_fields=gid,name,email,photo.image_60x60`
  )
}

export async function listWorkspaceUsers(workspaceGid: string): Promise<AsanaUser[]> {
  return asanaFetchAll<AsanaUser>(
    `/workspaces/${workspaceGid}/users?opt_fields=gid,name,email`
  )
}

export async function listTeamUsers(teamGid: string): Promise<AsanaUser[]> {
  return asanaFetchAll<AsanaUser>(
    `/teams/${teamGid}/users?opt_fields=gid,name,email`
  )
}

export async function getUserFavorites(
  userGid:       string,
  resourceType:  'project' | 'portfolio' | 'tag' | 'task' | 'user' | 'team' = 'project',
  workspaceGid?: string
): Promise<TypeaheadResult[]> {
  const params = new URLSearchParams({
    resource_type: resourceType,
    opt_fields:    'gid,name,resource_type',
  })
  if (workspaceGid) params.set('workspace', workspaceGid)
  return asanaFetchAll<TypeaheadResult>(
    `/users/${userGid}/favorites?${params.toString()}`
  )
}

// ─── teams ────────────────────────────────────────────────────────────

export async function listWorkspaceTeams(workspaceGid: string): Promise<AsanaTeam[]> {
  return asanaFetchAll<AsanaTeam>(
    `/workspaces/${workspaceGid}/teams?opt_fields=gid,name,description`
  )
}

export async function getTeam(teamGid: string): Promise<AsanaTeam> {
  return asanaFetch<AsanaTeam>(`/teams/${teamGid}?opt_fields=gid,name,description`)
}

export async function listUserTeams(userGid: string, workspaceGid: string): Promise<AsanaTeam[]> {
  return asanaFetchAll<AsanaTeam>(
    `/users/${userGid}/teams?workspace=${workspaceGid}&opt_fields=gid,name,description`
  )
}

export async function listTeamMemberships(teamGid: string): Promise<AsanaTeamMembership[]> {
  return asanaFetchAll<AsanaTeamMembership>(
    `/teams/${teamGid}/team_memberships?opt_fields=gid,user.name,user.gid,team.name,team.gid,is_guest,is_admin`
  )
}

export async function listTeamProjectTemplates(teamGid: string): Promise<Array<{ gid: string; name: string }>> {
  return asanaFetchAll<{ gid: string; name: string }>(
    `/teams/${teamGid}/project_templates?opt_fields=gid,name,description`
  )
}

// ─── portfolios ───────────────────────────────────────────────────────

export async function listPortfolios(
  workspaceGid: string,
  ownerGid:     string
): Promise<AsanaPortfolio[]> {
  return asanaFetchAll<AsanaPortfolio>(
    `/portfolios?workspace=${workspaceGid}&owner=${ownerGid}&opt_fields=gid,name,color,owner.name,owner.gid`
  )
}

export async function getPortfolio(portfolioGid: string): Promise<AsanaPortfolio> {
  return asanaFetch<AsanaPortfolio>(
    `/portfolios/${portfolioGid}?opt_fields=gid,name,color,owner.name,owner.gid,created_at`
  )
}

export async function createPortfolio(
  workspaceGid: string,
  params: { name: string; color?: string }
): Promise<AsanaPortfolio> {
  const body: Record<string, unknown> = { name: params.name, workspace: workspaceGid }
  if (params.color) body.color = params.color
  return asanaFetch<AsanaPortfolio>('/portfolios', {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function updatePortfolio(
  portfolioGid: string,
  params: Partial<{ name: string; color: string }>
): Promise<AsanaPortfolio> {
  return asanaFetch<AsanaPortfolio>(`/portfolios/${portfolioGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

export async function deletePortfolio(portfolioGid: string): Promise<void> {
  await asanaFetch<unknown>(`/portfolios/${portfolioGid}`, { method: 'DELETE' })
}

export async function listPortfolioItems(portfolioGid: string): Promise<AsanaProject[]> {
  return asanaFetchAll<AsanaProject>(
    `/portfolios/${portfolioGid}/items?opt_fields=gid,name,resource_type,color`
  )
}

export async function addPortfolioItem(portfolioGid: string, itemGid: string): Promise<void> {
  await asanaFetch<unknown>(`/portfolios/${portfolioGid}/addItem`, {
    method: 'POST',
    body:   JSON.stringify({ data: { item: itemGid } }),
  })
}

export async function removePortfolioItem(portfolioGid: string, itemGid: string): Promise<void> {
  await asanaFetch<unknown>(`/portfolios/${portfolioGid}/removeItem`, {
    method: 'POST',
    body:   JSON.stringify({ data: { item: itemGid } }),
  })
}

// ─── goals ────────────────────────────────────────────────────────────

export async function listGoals(
  workspaceGid: string,
  opts: { team?: string; is_workspace_level?: boolean } = {}
): Promise<AsanaGoal[]> {
  const params = new URLSearchParams({
    workspace:  workspaceGid,
    opt_fields: 'gid,name,status,due_on,owner.name,owner.gid',
  })
  if (opts.team) params.set('team', opts.team)
  if (opts.is_workspace_level !== undefined)
    params.set('is_workspace_level', String(opts.is_workspace_level))
  return asanaFetchAll<AsanaGoal>(`/goals?${params.toString()}`)
}

export async function getGoal(goalGid: string): Promise<AsanaGoal> {
  return asanaFetch<AsanaGoal>(
    `/goals/${goalGid}?opt_fields=gid,name,status,due_on,owner.name,owner.gid`
  )
}

export async function createGoal(params: {
  workspace:           string
  name:                string
  team?:               string
  due_on?:             string
  start_on?:           string
  is_workspace_level?: boolean
  owner?:              string
  notes?:              string
}): Promise<AsanaGoal> {
  return asanaFetch<AsanaGoal>('/goals', {
    method: 'POST',
    body:   JSON.stringify({ data: params }),
  })
}

export async function updateGoal(
  goalGid: string,
  params:  Partial<{ name: string; status: string; due_on: string; notes: string; owner: string }>
): Promise<AsanaGoal> {
  return asanaFetch<AsanaGoal>(`/goals/${goalGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

export async function deleteGoal(goalGid: string): Promise<void> {
  await asanaFetch<unknown>(`/goals/${goalGid}`, { method: 'DELETE' })
}

export async function listGoalParents(goalGid: string): Promise<AsanaGoal[]> {
  return asanaFetchAll<AsanaGoal>(
    `/goals/${goalGid}/parentGoals?opt_fields=gid,name,status,due_on`
  )
}

export async function addGoalStory(goalGid: string, text: string): Promise<AsanaStory> {
  return asanaFetch<AsanaStory>(`/goals/${goalGid}/stories`, {
    method: 'POST',
    body:   JSON.stringify({ data: { text } }),
  })
}

export async function listGoalStories(goalGid: string): Promise<AsanaStory[]> {
  return asanaFetchAll<AsanaStory>(
    `/goals/${goalGid}/stories?opt_fields=gid,text,html_text,created_at,created_by.name,type`
  )
}

// ─── stories: get / edit / delete ─────────────────────────────────────

export async function getStory(storyGid: string): Promise<AsanaStory> {
  return asanaFetch<AsanaStory>(
    `/stories/${storyGid}?opt_fields=gid,text,html_text,created_at,created_by.name,type`
  )
}

export async function updateStory(
  storyGid: string,
  params:   { text?: string; html_text?: string }
): Promise<AsanaStory> {
  return asanaFetch<AsanaStory>(`/stories/${storyGid}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: params }),
  })
}

export async function deleteStory(storyGid: string): Promise<void> {
  await asanaFetch<unknown>(`/stories/${storyGid}`, { method: 'DELETE' })
}

// ─── batch requests ───────────────────────────────────────────────────

/**
 * Execute up to 10 actions in a single POST /batch call.
 * Each action has: { method, relative_path, data?, options? }.
 * Returns a parallel array of per-action responses with status + body.
 * Per docs: paths must NOT include the /api/1.0 prefix.
 */
export async function batchRequest<T = unknown>(
  actions: AsanaBatchAction[]
): Promise<Array<AsanaBatchResponse<T>>> {
  if (actions.length === 0) return []
  if (actions.length > 10) throw new Error('batchRequest: max 10 actions per call')
  // Strip /api/1.0 prefix if caller accidentally included it
  const normalized = actions.map((a) => ({
    ...a,
    relative_path: a.relative_path.replace(/^\/api\/1\.0/, ''),
  }))
  return asanaFetch<Array<AsanaBatchResponse<T>>>('/batch', {
    method: 'POST',
    body:   JSON.stringify({ data: { actions: normalized } }),
  })
}

// ─── webhooks: configurable filter version ────────────────────────────

export interface WebhookFilter {
  resource_type?: string
  resource_subtype?: string
  action?:        'added' | 'changed' | 'removed' | 'deleted' | 'undeleted'
  fields?:        string[]
}

export async function registerWebhookWithFilters(
  resourceGid: string,
  targetUrl:   string,
  filters:     WebhookFilter[]
): Promise<{ gid: string }> {
  return asanaFetch<{ gid: string }>('/webhooks', {
    method: 'POST',
    body:   JSON.stringify({
      data: { resource: resourceGid, target: targetUrl, filters },
    }),
  })
}

export async function getWebhook(webhookGid: string): Promise<AsanaWebhookInfo & {
  last_success_at?: string | null
  last_failure_at?: string | null
  last_failure_content?: string | null
}> {
  return asanaFetch<any>(
    `/webhooks/${webhookGid}?opt_fields=gid,resource.gid,resource.name,resource.resource_type,target,active,last_success_at,last_failure_at,last_failure_content`
  )
}
