// ── ТИПЫ ──────────────────────────────────────────────────────────────────────

export interface FileItem {
  name: string
  path: string
  is_dir: boolean
  size: number | null
  size_human: string | null
  modified: string
  mime: string | null
  ext: string | null
}

export interface TokenResponse {
  access_token: string
  refresh_token: string
  token_type: string
  is_admin: boolean
  username: string
}

export interface UserOut {
  id: number
  username: string
  is_admin: boolean
  is_active: boolean
}

export type Zone = 'personal' | 'shared'

// ── ХРАНИЛИЩЕ ТОКЕНОВ ─────────────────────────────────────────────────────────

const store = {
  get access(): string | null { return localStorage.getItem('access_token') },
  get refresh(): string | null { return localStorage.getItem('refresh_token') },
  get username(): string | null { return localStorage.getItem('username') },
  get isAdmin(): boolean { return localStorage.getItem('is_admin') === '1' },

  save(t: TokenResponse): void {
    localStorage.setItem('access_token', t.access_token)
    localStorage.setItem('refresh_token', t.refresh_token)
    localStorage.setItem('username', t.username)
    localStorage.setItem('is_admin', t.is_admin ? '1' : '0')
  },

  clear(): void {
    localStorage.removeItem('access_token')
    localStorage.removeItem('refresh_token')
    localStorage.removeItem('username')
    localStorage.removeItem('is_admin')
  },
}

export { store }

// ── HTTP ХЕЛПЕР ───────────────────────────────────────────────────────────────

async function req<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = store.access
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> ?? {}),
  }
  if (token) headers['Authorization'] = `Bearer ${token}`

  let res = await fetch(url, { ...options, headers })

  // Попытка обновить токен при 401
  if (res.status === 401 && store.refresh) {
    const refreshed = await tryRefresh()
    if (refreshed) {
      headers['Authorization'] = `Bearer ${store.access}`
      res = await fetch(url, { ...options, headers })
    }
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try { detail = (await res.json()).detail ?? detail } catch { /* игнор */ }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

async function tryRefresh(): Promise<boolean> {
  try {
    const t = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: store.refresh }),
    }).then(r => r.json() as Promise<TokenResponse>)
    store.save(t)
    return true
  } catch {
    store.clear()
    return false
  }
}

// ── API ───────────────────────────────────────────────────────────────────────

export const api = {
  // Авторизация
  async login(username: string, password: string): Promise<TokenResponse> {
    const fd = new FormData()
    fd.append('username', username)
    fd.append('password', password)
    const t = await req<TokenResponse>('/api/auth/login', { method: 'POST', body: fd })
    store.save(t)
    return t
  },

  logout(): void { store.clear() },

  me(): Promise<UserOut> { return req('/api/auth/me') },

  changePassword(oldPassword: string, newPassword: string): Promise<{ ok: boolean }> {
    return req('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
    })
  },

  // Файлы — личные и общие через zone
  list(zone: Zone, path: string): Promise<{ path: string; items: FileItem[] }> {
    return req(`/api/${zone === 'personal' ? 'files' : 'shared'}/list?path=${encodeURIComponent(path)}`)
  },

  upload(zone: Zone, path: string, files: FileList | File[], onProgress?: (pct: number) => void) {
    return new Promise<{ uploaded: { name: string; size: number }[] }>((resolve, reject) => {
      const fd = new FormData()
      Array.from(files).forEach(f => fd.append('files', f))
      const xhr = new XMLHttpRequest()
      const token = store.access
      
      // ✅ Сначала open, потом setRequestHeader
      xhr.open('POST', `/api/${zone === 'personal' ? 'files' : 'shared'}/upload?path=${encodeURIComponent(path)}`)
      
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
      
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total * 100) }
      xhr.onload = () => {
        if (xhr.status < 300) resolve(JSON.parse(xhr.responseText))
        else { try { reject(new Error(JSON.parse(xhr.responseText).detail)) } catch { reject(new Error(`HTTP ${xhr.status}`)) } }
      }
      xhr.onerror = () => reject(new Error('Ошибка сети'))
      xhr.send(fd)
    })
  },

  download(zone: Zone, path: string): void {
    const token = store.access ?? ''
    // Открываем через fetch чтобы передать токен
    fetch(`/api/${zone === 'personal' ? 'files' : 'shared'}/download?path=${encodeURIComponent(path)}`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then(r => r.blob()).then(blob => {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = path.split('/').pop() ?? 'file'
      a.click()
      URL.revokeObjectURL(url)
    })
  },

  delete(zone: Zone, path: string): Promise<{ ok: boolean }> {
    const prefix = zone === 'personal' ? 'files' : 'shared'
    return req(`/api/${prefix}/delete?path=${encodeURIComponent(path)}`, { method: 'DELETE' })
  },

  mkdir(zone: Zone, path: string, name: string): Promise<{ ok: boolean }> {
    const prefix = zone === 'personal' ? 'files' : 'shared'
    return req(`/api/${prefix}/mkdir?path=${encodeURIComponent(path)}&name=${encodeURIComponent(name)}`, { method: 'POST' })
  },

  rename(zone: Zone, path: string, newName: string): Promise<{ ok: boolean }> {
    const prefix = zone === 'personal' ? 'files' : 'shared'
    return req(`/api/${prefix}/rename?path=${encodeURIComponent(path)}&new_name=${encodeURIComponent(newName)}`, { method: 'POST' })
  },

  preview(zone: Zone, path: string): Promise<{ content: string; name: string }> {
    const prefix = zone === 'personal' ? 'files' : 'shared'
    return req(`/api/${prefix}/preview?path=${encodeURIComponent(path)}`)
  },

  // Админ
  admin: {
    listUsers(): Promise<UserOut[]> { return req('/api/admin/users') },
    createUser(username: string, password: string, is_admin: boolean): Promise<UserOut> {
      return req('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, is_admin }),
      })
    },
    deleteUser(id: number): Promise<{ ok: boolean }> {
      return req(`/api/admin/users/${id}`, { method: 'DELETE' })
    },
    toggleUser(id: number): Promise<{ ok: boolean; is_active: boolean }> {
      return req(`/api/admin/users/${id}`, { method: 'PATCH' })
    },
  },
}
