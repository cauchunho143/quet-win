// Cập nhật từ GitHub: đọc phiên bản mới nhất, ghi đè file trong thư mục extension rồi tải lại.
const REPO = 'cauchunho143/quet-win';
export const ZIP_URL = `https://github.com/${REPO}/archive/refs/heads/main.zip`;
const RAW = `https://raw.githubusercontent.com/${REPO}`;
export const current = chrome.runtime.getManifest().version;

async function get(url) {
  const r = await fetch(url, { cache: 'no-store' }).catch(() => null);
  if (!r) throw new Error('Không kết nối được GitHub. Kiểm tra mạng rồi thử lại.');
  if (r.status === 403 || r.status === 429) throw new Error('GitHub đang giới hạn số lần kiểm tra. Hãy thử lại sau khoảng 1 giờ.');
  if (!r.ok) throw new Error(`GitHub trả về lỗi ${r.status}. Hãy thử lại sau.`);
  return r;
}
const api = async (path) => (await get(`https://api.github.com/repos/${REPO}/${path}`)).json();

function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

// → {version, notes, sha} nếu có bản mới, ngược lại null.
export async function checkUpdate() {
  const { sha, commit } = await api('commits/main');
  // Đọc theo mã commit để mọi file luôn thuộc cùng một bản.
  const { version } = await (await get(`${RAW}/${sha}/manifest.json`)).json();
  return isNewer(version, current) ? { version, sha, notes: commit.message.split('\n').slice(1).filter((l) => !/^co-authored-by:/i.test(l)).join('\n').trim() } : null;
}

async function gitHash(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Tải đủ và kiểm tra từng file trước khi ghi, để mạng đứt giữa chừng không làm hỏng extension.
async function downloadAll({ sha }) {
  const { tree } = await api(`git/trees/${sha}?recursive=1`);
  const files = tree.filter((f) => f.type === 'blob' && !/^\.|\.md$/i.test(f.path));
  if (!files.some((f) => f.path === 'manifest.json')) throw new Error('Bản mới trên GitHub bị thiếu file. Chưa thay đổi gì.');
  return Promise.all(files.map(async (f) => {
    const bytes = new Uint8Array(await (await get(`${RAW}/${sha}/${f.path}`)).arrayBuffer());
    if (await gitHash(bytes) !== f.sha) throw new Error('File tải về bị lỗi. Chưa thay đổi gì, hãy thử lại.');
    return { path: f.path, bytes };
  }));
}

// ---------- Thư mục extension ----------
async function write(dir, path, bytes) {
  const parts = path.split('/');
  const name = parts.pop();
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
  const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await out.write(bytes);
  await out.close();
}

// Đúng thư mục trình duyệt đang chạy: file thử vừa ghi phải đọc lại được qua địa chỉ của extension.
async function isOurFolder(dir) {
  const name = 'cap-nhat-thu.txt', mark = String(Math.random());
  const hasManifest = await dir.getFileHandle('manifest.json').then(() => true, () => false);
  if (!hasManifest) return false;
  await write(dir, name, new TextEncoder().encode(mark));
  try {
    return await fetch(chrome.runtime.getURL(name), { cache: 'no-store' }).then((r) => r.text(), () => '') === mark;
  } finally {
    await dir.removeEntry(name).catch(() => {});
  }
}

// Nhớ thư mục đã chọn cho lần cập nhật sau.
function store(mode, act) {
  return new Promise((ok, fail) => {
    const open = indexedDB.open('updater', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      try {
        const req = act(open.result.transaction('kv', mode).objectStore('kv'));
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      } catch (e) {
        fail(e);
      }
    };
  });
}

export const canWrite = 'showDirectoryPicker' in window;

async function pickFolder() {
  const saved = await store('readonly', (s) => s.get('folder')).catch(() => null);
  if (saved && await saved.requestPermission({ mode: 'readwrite' }).catch(() => '') === 'granted'
    && await isOurFolder(saved).catch(() => false)) return saved;

  const dir = await window.showDirectoryPicker({ id: 'extension', mode: 'readwrite' });
  if (!(await isOurFolder(dir))) {
    throw new Error('Đây không phải thư mục extension đang chạy. Hãy chọn đúng thư mục bạn đã dùng khi “Tải tiện ích đã giải nén” (bên trong có file manifest.json).');
  }
  await store('readwrite', (s) => s.put(dir, 'folder')).catch(() => {});
  return dir;
}

export async function installUpdate(update, say) {
  const dir = await pickFolder();
  say('Đang tải bản mới…');
  const files = await downloadAll(update);
  say('Đang cập nhật…');
  // manifest.json ghi sau cùng: nếu bị ngắt giữa chừng, tool vẫn báo có bản mới để làm lại.
  files.sort((a, b) => (a.path === 'manifest.json') - (b.path === 'manifest.json'));
  for (const f of files) await write(dir, f.path, f.bytes);
  await chrome.storage.local.set({ justUpdated: update.version });
  chrome.runtime.reload();
}
