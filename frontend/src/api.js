// ── ТИПЫ ──────────────────────────────────────────────────────────────────────
// ── ХРАНИЛИЩЕ ТОКЕНОВ ─────────────────────────────────────────────────────────
const store = {
    get access() { return localStorage.getItem('access_token'); },
    get refresh() { return localStorage.getItem('refresh_token'); },
    get username() { return localStorage.getItem('username'); },
    get isAdmin() { return localStorage.getItem('is_admin') === '1'; },
    save(t) {
        localStorage.setItem('access_token', t.access_token);
        localStorage.setItem('refresh_token', t.refresh_token);
        localStorage.setItem('username', t.username);
        localStorage.setItem('is_admin', t.is_admin ? '1' : '0');
    },
    clear() {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('username');
        localStorage.removeItem('is_admin');
    },
};
export { store };
// ── HTTP ХЕЛПЕР ───────────────────────────────────────────────────────────────
async function req(url, options = {}) {
    const token = store.access;
    const headers = {
        ...(options.headers ?? {}),
    };
    if (token)
        headers['Authorization'] = `Bearer ${token}`;
    let res = await fetch(url, { ...options, headers });
    // Попытка обновить токен при 401
    if (res.status === 401 && store.refresh) {
        const refreshed = await tryRefresh();
        if (refreshed) {
            headers['Authorization'] = `Bearer ${store.access}`;
            res = await fetch(url, { ...options, headers });
        }
    }
    if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
            detail = (await res.json()).detail ?? detail;
        }
        catch { /* игнор */ }
        throw new Error(detail);
    }
    return res.json();
}
async function tryRefresh() {
    try {
        const t = await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: store.refresh }),
        }).then(r => r.json());
        store.save(t);
        return true;
    }
    catch {
        store.clear();
        return false;
    }
}
// ── API ───────────────────────────────────────────────────────────────────────
export const api = {
    // Авторизация
    async login(username, password) {
        const fd = new FormData();
        fd.append('username', username);
        fd.append('password', password);
        const t = await req('/api/auth/login', { method: 'POST', body: fd });
        store.save(t);
        return t;
    },
    logout() { store.clear(); },
    me() { return req('/api/auth/me'); },
    changePassword(oldPassword, newPassword) {
        return req('/api/auth/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
        });
    },
    // Файлы — личные и общие через zone
    list(zone, path) {
        return req(`/api/${zone === 'personal' ? 'files' : 'shared'}/list?path=${encodeURIComponent(path)}`);
    },
    upload(zone, path, files, onProgress) {
        return new Promise((resolve, reject) => {
            const fd = new FormData();
            Array.from(files).forEach(f => fd.append('files', f));
            const xhr = new XMLHttpRequest();
            const token = store.access;
            // ✅ Сначала open, потом setRequestHeader
            xhr.open('POST', `/api/${zone === 'personal' ? 'files' : 'shared'}/upload?path=${encodeURIComponent(path)}`);
            if (token)
                xhr.setRequestHeader('Authorization', `Bearer ${token}`);
            xhr.upload.onprogress = e => { if (e.lengthComputable)
                onProgress?.(e.loaded / e.total * 100); };
            xhr.onload = () => {
                if (xhr.status < 300)
                    resolve(JSON.parse(xhr.responseText));
                else {
                    try {
                        reject(new Error(JSON.parse(xhr.responseText).detail));
                    }
                    catch {
                        reject(new Error(`HTTP ${xhr.status}`));
                    }
                }
            };
            xhr.onerror = () => reject(new Error('Ошибка сети'));
            xhr.send(fd);
        });
    },
    download(zone, path) {
        const token = store.access ?? '';
        // Открываем через fetch чтобы передать токен
        fetch(`/api/${zone === 'personal' ? 'files' : 'shared'}/download?path=${encodeURIComponent(path)}`, {
            headers: { Authorization: `Bearer ${token}` },
        }).then(r => r.blob()).then(blob => {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = path.split('/').pop() ?? 'file';
            a.click();
            URL.revokeObjectURL(url);
        });
    },
    delete(zone, path) {
        const prefix = zone === 'personal' ? 'files' : 'shared';
        return req(`/api/${prefix}/delete?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
    },
    mkdir(zone, path, name) {
        const prefix = zone === 'personal' ? 'files' : 'shared';
        return req(`/api/${prefix}/mkdir?path=${encodeURIComponent(path)}&name=${encodeURIComponent(name)}`, { method: 'POST' });
    },
    rename(zone, path, newName) {
        const prefix = zone === 'personal' ? 'files' : 'shared';
        return req(`/api/${prefix}/rename?path=${encodeURIComponent(path)}&new_name=${encodeURIComponent(newName)}`, { method: 'POST' });
    },
    preview(zone, path) {
        const prefix = zone === 'personal' ? 'files' : 'shared';
        return req(`/api/${prefix}/preview?path=${encodeURIComponent(path)}`);
    },
    // Админ
    admin: {
        listUsers() { return req('/api/admin/users'); },
        createUser(username, password, is_admin) {
            return req('/api/admin/users', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password, is_admin }),
            });
        },
        deleteUser(id) {
            return req(`/api/admin/users/${id}`, { method: 'DELETE' });
        },
        toggleUser(id) {
            return req(`/api/admin/users/${id}`, { method: 'PATCH' });
        },
    },
};
