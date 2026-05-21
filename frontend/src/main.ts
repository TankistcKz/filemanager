import { api, store, FileItem, UserOut, Zone } from './api'

// ── СОСТОЯНИЕ ─────────────────────────────────────────────────────────────────

interface State {
  zone: Zone
  path: string
  items: FileItem[]
  selected: FileItem | null
  sortKey: string
  search: string
  previewVisible: boolean
}

const state: State = {
  zone: 'personal',
  path: '',
  items: [],
  selected: null,
  sortKey: 'name',
  search: '',
  previewVisible: true,
}

let toastTimer = 0

// ── УТИЛИТЫ ───────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/'/g, '&#39;')
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' })
}

const ICONS: Record<string, string> = {
  pdf: '📄', doc: '📝', docx: '📝', odt: '📝', txt: '📄', md: '📖',
  xls: '📊', xlsx: '📊', csv: '📊', ppt: '📋', pptx: '📋',
  js: '⚡', ts: '⚡', py: '🐍', sh: '⚙', json: '📋', yaml: '📋', yml: '📋',
  html: '🌐', css: '🎨', sql: '🗄', log: '📄',
  jpg: '🖼', jpeg: '🖼', png: '🖼', gif: '🖼', webp: '🖼', svg: '🎨',
  mp4: '🎬', mov: '🎬', mkv: '🎬', mp3: '🎵', wav: '🎵', ogg: '🎵',
  zip: '🗜', tar: '🗜', gz: '🗜', rar: '🗜',
  exe: '⚙', deb: '📦', iso: '💿',
}

function fileIcon(f: FileItem): string {
  if (f.is_dir) return '📁'
  return ICONS[f.ext ?? ''] ?? '📄'
}

function $<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T
}

function show(id: string): void { $(id).style.display = '' }
function hide(id: string): void { $(id).style.display = 'none' }

// ── TOAST ─────────────────────────────────────────────────────────────────────

function toast(msg: string, type: 'ok' | 'err' | '' = ''): void {
  const el = $('toast')
  el.textContent = msg
  el.className = `show ${type}`
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { el.className = '' }, 2800)
}

// ── АВТОРИЗАЦИЯ ───────────────────────────────────────────────────────────────

function isLoggedIn(): boolean { return !!store.access }

function showLogin(): void {
  hide('app')
  show('login-screen')
  $<HTMLInputElement>('login-username').focus()
}

function showApp(): void {
  hide('login-screen')
  show('app')
  $('user-label').textContent = store.username ?? ''
  if (store.isAdmin) show('btn-admin')
  else hide('btn-admin')
  navigate(state.zone, '')
}

$('login-form').addEventListener('submit', async e => {
  e.preventDefault()
  const username = $<HTMLInputElement>('login-username').value.trim()
  const password = $<HTMLInputElement>('login-password').value
  const btn = $<HTMLButtonElement>('login-btn')
  btn.disabled = true
  btn.textContent = 'Вход…'
  try {
    await api.login(username, password)
    showApp()
  } catch (err) {
    $('login-error').textContent = (err as Error).message
    show('login-error')
  } finally {
    btn.disabled = false
    btn.textContent = 'Войти'
  }
})

$('btn-logout').addEventListener('click', () => {
  api.logout()
  showLogin()
})

// ── ЗОНА (личные / общие) ─────────────────────────────────────────────────────

function switchZone(zone: Zone): void {
  state.zone = zone
  document.querySelectorAll<HTMLElement>('.zone-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.zone === zone)
  })
  navigate(zone, '')
}

document.querySelectorAll<HTMLElement>('.zone-btn').forEach(b => {
  b.addEventListener('click', () => switchZone(b.dataset.zone as Zone))
})

// ── НАВИГАЦИЯ ─────────────────────────────────────────────────────────────────

async function navigate(zone: Zone, path: string): Promise<void> {
  state.zone = zone
  state.path = path
  state.selected = null
  state.search = ''
  ;($<HTMLInputElement>('search')).value = ''
  renderBreadcrumbs()
  clearPreview()
  await loadFiles()
}

function renderBreadcrumbs(): void {
  const bc = $('breadcrumbs')
  const parts = state.path ? state.path.split('/').filter(Boolean) : []
  let html = `<span class="crumb" data-path="">корень</span>`
  let built = ''
  parts.forEach((p, i) => {
    built = built ? `${built}/${p}` : p
    const cap = built
    const isLast = i === parts.length - 1
    html += `<span class="sep">/</span><span class="crumb${isLast ? ' active' : ''}" data-path="${esc(cap)}">${esc(p)}</span>`
  })
  bc.innerHTML = html
  bc.querySelectorAll<HTMLElement>('.crumb').forEach(el => {
    el.addEventListener('click', () => navigate(state.zone, el.dataset.path ?? ''))
  })
}

// ── ФАЙЛЫ ─────────────────────────────────────────────────────────────────────

async function loadFiles(): Promise<void> {
  $('file-list').innerHTML = `<div class="empty-state"><div class="spinner"></div></div>`
  try {
    const data = await api.list(state.zone, state.path)
    state.items = data.items
    renderFiles()
  } catch (e) {
    $('file-list').innerHTML = `<div class="empty-state" style="color:var(--red)">Ошибка: ${esc((e as Error).message)}</div>`
  }
}

function applyFilter(): FileItem[] {
  let items = [...state.items]
  const q = state.search.toLowerCase()
  if (q) items = items.filter(f => f.name.toLowerCase().includes(q))

  const desc = state.sortKey.endsWith('-desc')
  const key = state.sortKey.replace('-desc', '')
  const dir = desc ? -1 : 1

  items.sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1
    if (key === 'name') return dir * a.name.localeCompare(b.name, 'ru')
    if (key === 'size') return dir * ((a.size ?? 0) - (b.size ?? 0))
    if (key === 'date') return dir * (new Date(a.modified).getTime() - new Date(b.modified).getTime())
    return 0
  })
  return items
}

function renderFiles(): void {
  const items = applyFilter()
  const list = $('file-list')
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">${state.search ? 'Ничего не найдено' : 'Папка пуста'}</div>`
    return
  }
  list.innerHTML = items.map(f => {
    const pe = esc(f.path); const ne = esc(f.name)
    const sel = state.selected?.path === f.path ? ' selected' : ''
    const actions = f.is_dir
      ? `<button class="act-btn del" data-path="${pe}">🗑</button>`
      : `<button class="act-btn dl" data-path="${pe}">⬇</button>
         <button class="act-btn rn" data-path="${pe}" data-name="${ne}">✏</button>
         <button class="act-btn del" data-path="${pe}">🗑</button>`
    return `<div class="file-row${f.is_dir ? ' is-dir' : ''}${sel}" data-path="${pe}" data-isdir="${f.is_dir}">
      <span class="file-icon">${fileIcon(f)}</span>
      <span class="file-name" title="${ne}">${ne}</span>
      <span class="file-size">${f.size_human ?? '—'}</span>
      <span class="file-date">${fmtDate(f.modified)}</span>
      <span class="file-actions">${actions}</span>
    </div>`
  }).join('')

  list.querySelectorAll<HTMLElement>('.file-row').forEach(row => {
    row.addEventListener('click', e => {
      if ((e.target as HTMLElement).closest('.act-btn')) return
      const path = row.dataset.path!
      if (row.dataset.isdir === 'true') navigate(state.zone, path)
      else selectFile(path)
    })
  })
  list.querySelectorAll<HTMLElement>('.act-btn.dl').forEach(b => b.addEventListener('click', () => api.download(state.zone, b.dataset.path!)))
  list.querySelectorAll<HTMLElement>('.act-btn.rn').forEach(b => b.addEventListener('click', () => openModal('rename', b.dataset.path!, b.dataset.name!)))
  list.querySelectorAll<HTMLElement>('.act-btn.del').forEach(b => b.addEventListener('click', () => deleteItem(b.dataset.path!)))
}

// ── ПРЕДПРОСМОТР ──────────────────────────────────────────────────────────────

function selectFile(path: string): void {
  state.selected = state.items.find(f => f.path === path) ?? null
  document.querySelectorAll('.file-row.selected').forEach(r => r.classList.remove('selected'))
  document.querySelector(`.file-row[data-path="${CSS.escape(path)}"]`)?.classList.add('selected')
  renderPreview()
}

async function renderPreview(): Promise<void> {
  const f = state.selected
  if (!f) { clearPreview(); return }

  $('preview-title').textContent = f.name
  const meta = $('preview-meta')
  meta.style.display = 'flex'
  meta.innerHTML = `
    <div class="meta-row"><span class="meta-label">Размер</span><span class="meta-value">${f.size_human ?? '—'}</span></div>
    <div class="meta-row"><span class="meta-label">Изменён</span><span class="meta-value">${fmtDate(f.modified)}</span></div>
    <div class="meta-row"><span class="meta-label">Тип</span><span class="meta-value">${f.mime ?? f.ext ?? '—'}</span></div>
    <div style="margin-top:4px"><button class="btn primary sm" id="pv-dl" style="width:100%">⬇ Скачать</button></div>`
  $('pv-dl').addEventListener('click', () => api.download(state.zone, f.path))

  const body = $('preview-body')
  if (f.mime?.startsWith('image/')) {
    // Изображения через авторизованный fetch
    const token = store.access ?? ''
    const prefix = state.zone === 'personal' ? 'files' : 'shared'
    const url = `/api/${prefix}/download?path=${encodeURIComponent(f.path)}`
    body.innerHTML = `<div class="empty-state"><div class="spinner"></div></div>`
    fetch(url, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.blob())
      .then(blob => {
        const objUrl = URL.createObjectURL(blob)
        body.innerHTML = `<img src="${objUrl}" style="max-width:100%;border-radius:8px;display:block;" alt="${esc(f.name)}">`
      })
    return
  }

  body.innerHTML = `<div class="empty-state"><div class="spinner"></div></div>`
  try {
    const data = await api.preview(state.zone, f.path)
    body.innerHTML = `<pre id="preview-code">${esc(data.content)}</pre>`
  } catch (e) {
    body.innerHTML = `<div style="color:var(--text3);text-align:center;margin-top:40px">🔒<br>${esc((e as Error).message)}</div>`
  }
}

function clearPreview(): void {
  $('preview-title').textContent = 'Выберите файл'
  $('preview-body').innerHTML = `<div style="color:var(--text3);margin-top:60px;text-align:center"><div style="font-size:36px;margin-bottom:8px">👁</div>Нажмите на файл</div>`
  $('preview-meta').style.display = 'none'
}

function togglePreview(): void {
  state.previewVisible = !state.previewVisible
  $('preview-panel').classList.toggle('collapsed', !state.previewVisible)
}

// ── ДЕЙСТВИЯ ─────────────────────────────────────────────────────────────────

async function deleteItem(path: string): Promise<void> {
  const name = path.split('/').pop() ?? path
  if (!confirm(`Удалить «${name}»?`)) return
  try {
    await api.delete(state.zone, path)
    if (state.selected?.path === path) { state.selected = null; clearPreview() }
    toast(`Удалено: ${name}`, 'ok')
    await loadFiles()
  } catch (e) { toast((e as Error).message, 'err') }
}

async function uploadFiles(files: FileList | File[]): Promise<void> {
  if (!Array.from(files).length) return
  const prog = $('upload-progress'); const fill = $('progress-fill'); const label = $('progress-label')
  prog.classList.add('visible')
  label.textContent = `Загружаю ${Array.from(files).length} файл(ов)…`
  fill.style.width = '0%'
  try {
    await api.upload(state.zone, state.path, files, pct => { fill.style.width = `${pct}%` })
    fill.style.width = '100%'; label.textContent = 'Готово'
    toast(`Загружено: ${Array.from(files).length} файл(ов)`, 'ok')
    await loadFiles()
  } catch (e) { toast((e as Error).message, 'err') }
  finally { setTimeout(() => prog.classList.remove('visible'), 1200); ($<HTMLInputElement>('upload-input')).value = '' }
}

// ── МОДАЛКА ───────────────────────────────────────────────────────────────────

type ModalMode = 'mkdir' | 'rename'
let modalMode: ModalMode = 'mkdir'
let modalRenamePath = ''

function openModal(mode: ModalMode, path = '', currentName = ''): void {
  modalMode = mode; modalRenamePath = path
  $('modal-title').textContent = mode === 'mkdir' ? 'Новая папка' : 'Переименовать'
  $<HTMLButtonElement>('modal-ok').textContent = mode === 'mkdir' ? 'Создать' : 'Переименовать'
  const inp = $<HTMLInputElement>('modal-input')
  inp.value = currentName
  inp.placeholder = mode === 'mkdir' ? 'Название папки' : 'Новое имя'
  $('modal-overlay').classList.add('active')
  setTimeout(() => { inp.focus(); inp.select() }, 40)
}

function closeModal(): void { $('modal-overlay').classList.remove('active') }

async function modalConfirm(): Promise<void> {
  const val = $<HTMLInputElement>('modal-input').value.trim()
  if (!val) return
  closeModal()
  try {
    if (modalMode === 'mkdir') {
      await api.mkdir(state.zone, state.path, val)
      toast(`Папка «${val}» создана`, 'ok')
    } else {
      await api.rename(state.zone, modalRenamePath, val)
      toast(`Переименовано в «${val}»`, 'ok')
    }
    await loadFiles()
  } catch (e) { toast((e as Error).message, 'err') }
}

// ── ПАНЕЛЬ АДМИНИСТРАТОРА ─────────────────────────────────────────────────────

async function loadAdminPanel(): Promise<void> {
  $('admin-panel').classList.add('active')
  $('admin-users-list').innerHTML = `<div style="color:var(--text3)">Загрузка…</div>`
  try {
    const users = await api.admin.listUsers()
    renderAdminUsers(users)
  } catch (e) { toast((e as Error).message, 'err') }
}

function renderAdminUsers(users: UserOut[]): void {
  $('admin-users-list').innerHTML = users.map(u => `
    <div class="admin-user-row">
      <span class="aur-name">${esc(u.username)}${u.is_admin ? ' <span class="badge">admin</span>' : ''}</span>
      <span class="aur-status ${u.is_active ? 'active' : 'blocked'}">${u.is_active ? 'активен' : 'заблокирован'}</span>
      <span class="aur-actions">
        <button class="act-btn tog" data-id="${u.id}">${u.is_active ? 'Заблокировать' : 'Разблокировать'}</button>
        <button class="act-btn del" data-id="${u.id}">Удалить</button>
      </span>
    </div>`).join('')

  $('admin-users-list').querySelectorAll<HTMLElement>('.act-btn.tog').forEach(b => {
    b.addEventListener('click', async () => {
      try { await api.admin.toggleUser(Number(b.dataset.id)); await loadAdminPanel() }
      catch (e) { toast((e as Error).message, 'err') }
    })
  })
  $('admin-users-list').querySelectorAll<HTMLElement>('.act-btn.del').forEach(b => {
    b.addEventListener('click', async () => {
      if (!confirm('Удалить пользователя?')) return
      try { await api.admin.deleteUser(Number(b.dataset.id)); await loadAdminPanel() }
      catch (e) { toast((e as Error).message, 'err') }
    })
  })
}

$('admin-create-form').addEventListener('submit', async e => {
  e.preventDefault()
  const username = $<HTMLInputElement>('new-username').value.trim()
  const password = $<HTMLInputElement>('new-password').value
  const isAdmin = $<HTMLInputElement>('new-is-admin').checked
  try {
    await api.admin.createUser(username, password, isAdmin)
    toast(`Пользователь «${username}» создан`, 'ok')
    ;($<HTMLInputElement>('new-username')).value = ''
    ;($<HTMLInputElement>('new-password')).value = ''
    await loadAdminPanel()
  } catch (e) { toast((e as Error).message, 'err') }
})

$('btn-admin').addEventListener('click', loadAdminPanel)
$('btn-admin-close').addEventListener('click', () => $('admin-panel').classList.remove('active'))

// ── СМЕНА ПАРОЛЯ ──────────────────────────────────────────────────────────────

$('change-pw-form').addEventListener('submit', async e => {
  e.preventDefault()
  const old = $<HTMLInputElement>('old-password').value
  const nw = $<HTMLInputElement>('new-pw').value
  try {
    await api.changePassword(old, nw)
    toast('Пароль изменён', 'ok')
    $('change-pw-form').closest<HTMLElement>('.pw-panel')!.classList.remove('active')
  } catch (e) { toast((e as Error).message, 'err') }
})

$('btn-change-pw').addEventListener('click', () => {
  document.querySelector<HTMLElement>('.pw-panel')!.classList.toggle('active')
})

// ── DRAG & DROP ───────────────────────────────────────────────────────────────

function setupDragDrop(): void {
  const overlay = $('drop-overlay')
  let counter = 0
  document.addEventListener('dragenter', e => { if (!e.dataTransfer?.types.includes('Files')) return; counter++; overlay.classList.add('active') })
  document.addEventListener('dragleave', () => { if (--counter <= 0) { counter = 0; overlay.classList.remove('active') } })
  document.addEventListener('dragover', e => e.preventDefault())
  document.addEventListener('drop', e => { e.preventDefault(); counter = 0; overlay.classList.remove('active'); if (e.dataTransfer?.files.length) uploadFiles(e.dataTransfer.files) })
}

// ── ИНИЦИАЛИЗАЦИЯ ─────────────────────────────────────────────────────────────

function init(): void {
  setupDragDrop()

  $<HTMLInputElement>('search').addEventListener('input', e => { state.search = (e.target as HTMLInputElement).value; renderFiles() })
  $('sort-select').addEventListener('change', e => { state.sortKey = (e.target as HTMLSelectElement).value; renderFiles() })
  $('btn-mkdir').addEventListener('click', () => openModal('mkdir'))
  $('btn-refresh').addEventListener('click', () => { loadFiles(); toast('Обновлено', 'ok') })
  $('btn-preview-toggle').addEventListener('click', togglePreview)
  $('btn-preview-close').addEventListener('click', togglePreview)
  $<HTMLInputElement>('upload-input').addEventListener('change', e => { const inp = e.target as HTMLInputElement; if (inp.files) uploadFiles(inp.files) })
  $('modal-ok').addEventListener('click', modalConfirm)
  $('modal-cancel').addEventListener('click', closeModal)
  $('modal-overlay').addEventListener('click', e => { if (e.target === $('modal-overlay')) closeModal() })
  $<HTMLInputElement>('modal-input').addEventListener('keydown', e => { if (e.key === 'Enter') modalConfirm(); if (e.key === 'Escape') closeModal() })

  if (isLoggedIn()) showApp()
  else showLogin()
}

document.addEventListener('DOMContentLoaded', init)
