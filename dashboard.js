import { toXlsx } from './xlsx.js';
import { ZIP_URL, canWrite, checkUpdate, current, installUpdate } from './updater.js';

const link = (id) => `https://www.tiktok.com/@${id}`;
const num = (n) => n.toLocaleString('vi');
// Các danh sách trong ô chọn ở tab Quét cấp. Nút chép / xuất theo danh sách đang chọn.
const levelRange = (from, to) => ({
  has: (n) => n !== null && n >= from && n <= to,
  name: from === to ? `cấp ${from}` : `cấp ${from}–${to}`,
  file: `id-tiktok-cap-${from}-${to}`
});
const VIEWS = {
  high: levelRange(6, 8),
  low: levelRange(0, 5),
  from5: levelRange(5, 8),
  to4: levelRange(0, 4),
  all: { has: () => true, name: 'tất cả', file: 'id-tiktok-da-kiem-tra' },
  missing: { has: (n) => n === null, name: 'không tìm thấy', file: 'id-tiktok-khong-tim-thay' }
};
let data = {};

// Gom các phần tử data-el trong một tab thành object: el.fresh, el.rows…
const panel = (id) => Object.fromEntries(
  [...document.querySelectorAll(`#${id} [data-el]`)].map((e) => [e.dataset.el, e]));
const moss = panel('moss'), level = panel('level'), shop = panel('shop');

// ---------- Bảng ----------
// cells(r) → nội dung các cột sau cột Link; {href, text} hiện thành link.
const anchor = (href, text) => Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noreferrer', textContent: text });
function matching(el, rows) {
  const query = el.search.value.trim().toLowerCase().replace(/^.*@/, '');
  return rows.filter((r) => r.id.toLowerCase().includes(query));
}
function drawTable(el, rows, cells, emptyText) {
  const shown = matching(el, rows);
  const body = el.rows;
  // Chỉ thay những dòng có thay đổi, để danh sách dài không bị giật.
  shown.forEach((r, i) => {
    const values = cells(r).map((v) => (v?.href ? v : String((v?.text ? '' : v) || '–')));
    const sig = [r.id, ...values.map((v) => v.href || v)].join('|');
    const old = body.rows[i];
    if (old?.sig === sig) return;
    const tr = document.createElement('tr');
    tr.sig = sig;
    for (const v of [String(i + 1), (el.prefix || '') + r.id, anchor(link(r.id), link(r.id)), ...values]) {
      const td = document.createElement('td');
      if (typeof v === 'string' && v.length > 26) Object.assign(td, { className: 'clip', title: v });
      td.append(v.href && !v.nodeType ? anchor(v.href, v.text) : v);
      tr.append(td);
    }
    if (old) old.replaceWith(tr);
    else body.append(tr);
  });
  while (body.rows.length > shown.length) body.lastElementChild.remove();
  el.empty.hidden = shown.length > 0;
  el.empty.textContent = rows.length ? 'Không có ID nào khớp.' : emptyText;
}

function setExport(el, count) {
  for (const k of ['copyIds', 'copyLinks', 'excel']) el[k].disabled = !count;
}

// ---------- Quét FastMoss: tab Quét ID và tab Cửa hàng ----------
shop.prefix = '@';
// Link mở cửa hàng trong ứng dụng TikTok, cùng dạng với link gốc của nút Chia sẻ nhưng không kèm mã hoa hồng của ai.
function storeLink({ shopId }) {
  if (!shopId) return '';
  const target = `snssdk1180://ec/store?sellerId=${shopId}&store_page_version=1`;
  return `https://www.tiktok.com/alliance/ecom/fe/h5/default/fe_teu_h5_alliance/link-share/index?scene=shop&share_app_id=1180&share_region=VN&target_url=${encodeURIComponent(target)}`;
}
// Bấm tiêu đề cột: cao → thấp, bấm nữa: thấp → cao, lần ba: về thứ tự của FastMoss.
// Nút chép và Excel cũng theo thứ tự này. Cửa hàng không có số luôn nằm cuối.
const shopSort = { key: '', dir: 'descending' };
function shopRows() {
  const { key, dir } = shopSort;
  if (!key) return data.shops;
  const sign = dir === 'ascending' ? 1 : -1;
  return data.shops.map((r) => ({ r, n: toNumber(r[key]) }))
    .sort((a, b) => (a.n < 0) - (b.n < 0) || sign * (a.n - b.n))
    .map(({ r }) => r);
}
for (const [key, btn] of [['sold', shop.sortSold], ['gmv', shop.sortGmv]]) {
  btn.onclick = () => {
    if (shopSort.key !== key) Object.assign(shopSort, { key, dir: 'descending' });
    else if (shopSort.dir === 'descending') shopSort.dir = 'ascending';
    else shopSort.key = '';
    for (const b of [shop.sortSold, shop.sortGmv]) b.parentElement.removeAttribute('aria-sort');
    if (shopSort.key) btn.parentElement.setAttribute('aria-sort', shopSort.dir);
    drawScan(SCANS.shop);
  };
}
const SCANS = {
  moss: { el: moss, rows: () => data.results, progress: () => data.progress, status: () => data.status,
    cells: (r) => [r.followers, r.page] },
  shop: { el: shop, rows: shopRows, progress: () => data.shopProgress, status: () => data.shopStatus,
    cells: (r) => [{ href: storeLink(r), text: 'Mở cửa hàng' }, r.name, r.gmv, r.sold, r.category, r.page] }
};
function drawScan({ el, rows, progress, status, cells }) {
  const running = status().state === 'running', done = status().state === 'done';
  const { from = 1, to = 100, page = 0, scanned = page, totalPages = 0, posts = 0, noId = 0, filters } = progress();
  const started = page >= from, last = totalPages ? Math.min(to, totalPages) : to;
  el.message.textContent = running && started && !status().waiting
    ? `Đang quét trang ${from}–${to}… đã xong trang ${page}`
    : status().message || 'Sẵn sàng.';
  el.filters.textContent = scanned && filters?.length ? `Bộ lọc: ${filters.join(' · ')}` : '';
  el.bar.value = done ? 1 : started ? (page - from + 1) / Math.max(1, last - from + 1) : 0;
  el.count.textContent = num(rows().length);
  el.page.textContent = num(scanned);
  el.posts.textContent = num(posts);
  if (el.noId) el.noId.textContent = num(noId);
  el.stop.hidden = !running;
  el.fresh.hidden = running;
  el.resume.hidden = running || !started || done;
  el.add.hidden = running || !rows().length;
  el.range.hidden = running;
  setExport(el, rows().length);
  if (el.copyStores) el.copyStores.disabled = !rows().some(storeLink);
  drawTable(el, rows(), cells, 'Chưa có ID nào. Bấm “Quét mới”, chọn bộ lọc trên FastMoss rồi bấm “Bắt đầu quét”.');
}

// ---------- Tab Quét cấp ----------
const byList = () => data.levelSource === 'list';
// Các ID cần quét cấp: danh sách tự nhập, hoặc ID đã quét từ FastMoss.
function levelIds() {
  if (!byList()) return data.results;
  const known = new Map(data.results.map((r) => [r.id.toLowerCase(), r]));
  return data.levelList.map((id) => known.get(id) || { id });
}
// Tách danh sách người dùng dán vào: ID, @ID hoặc link tiktok.com/@ID, cách nhau bằng xuống dòng, dấu cách, phẩy.
function parseList(text) {
  const ids = new Set(), bad = [];
  let repeated = 0;
  for (const line of text.replace(/%40/g, '@').split(/\n/)) {
    let words = line.replace(/^\s*\d+[.)]\s+/, '').split(/[\s,;]+/).filter(Boolean);
    // Dòng dán từ Excel có cả link thì chỉ lấy link, bỏ các cột khác.
    if (line.includes('\t') && words.some((w) => w.includes('/@'))) words = words.filter((w) => w.includes('/@'));
    for (const word of words) {
      const id = word.replace(/^(?:(?:https?:\/\/)?(?:[\w-]+\.)*tiktok\.com\/)?@/i, '').replace(/[/?#].*$/, '').replace(/\.+$/, '').toLowerCase();
      const plain = !word.includes('/') || /tiktok\.com\/@/i.test(word);
      if (!plain || !/^[a-z0-9_.]{2,24}$/.test(id) || /^\d+$/.test(id) || /^(?:www\.)?tiktok\.com$/.test(id)) bad.push(word);
      else if (ids.has(id)) repeated++;
      else ids.add(id);
    }
  }
  return { ids: [...ids], bad, repeated };
}
const checkedRows = () => levelIds()
  .filter((r) => r.id.toLowerCase() in data.levels)
  .map((r) => ({ ...r, ...data.levels[r.id.toLowerCase()] }));
// "297,1Tr ₫" → 297100000 · "1,8K" → 1800 · "1T ₫" → 1 tỷ · không có số → -1
const UNITS = { k: 1e3, tr: 1e6, m: 1e6, t: 1e9, 'tỷ': 1e9, b: 1e9 };
function toNumber(text) {
  const m = (text || '').toLowerCase().match(/(\d[\d.,]*)\s*(k|tr|tỷ|m|t|b)?/);
  if (!m) return -1;
  // Không có đơn vị thì dấu chấm / phẩy theo sau 3 chữ số là phân cách hàng nghìn.
  const digits = !m[2] && /^\d{1,3}([.,]\d{3})+$/.test(m[1]) ? m[1].replace(/[.,]/g, '') : m[1].replace(',', '.');
  return parseFloat(digits) * (UNITS[m[2]] || 1);
}
// Cấp cao trước → số món bán ra → lượt xem trung bình → GMV.
// GMV xếp cuối vì nhiều kênh không chia sẻ (TikTok chỉ hiện "1M₫+").
function byRank(a, b) {
  return (b.level ?? -2) - (a.level ?? -2)
    || toNumber(b.sold) - toNumber(a.sold)
    || toNumber(b.views) - toNumber(a.views)
    || toNumber(b.gmv) - toNumber(a.gmv);
}
const inView = (key) => checkedRows().filter((r) => VIEWS[key].has(r.level)).sort(byRank);
// Đọc khoảng cấp tự nhập; nhập sai thì danh sách trống. Trả về câu báo lỗi hoặc ''.
function readLevels() {
  const custom = level.view.value === 'custom';
  const boxes = [level.levelFrom, level.levelTo];
  const [from, to] = boxes.map((b) => (b.value.trim() ? Number(b.value) : NaN));
  const good = (n) => Number.isInteger(n) && n >= 0 && n <= 8;
  const ok = good(from) && good(to) && from <= to;
  VIEWS.custom = ok ? levelRange(from, to) : { has: () => false, name: '', file: '' };
  level.levels.hidden = !custom;
  boxes.forEach((b) => b.setAttribute('aria-invalid', !ok));
  return ok || !custom ? '' : 'Nhập cấp từ 0 đến 8, cấp đầu không lớn hơn cấp cuối.';
}
const levelText = (r) => r.level === null ? 'Không tìm thấy' : r.level < 0 ? 'Không có cấp' : `Cấp ${r.level}`;
const levelCells = (r) => [r.followers, levelText(r), r.gmv, r.sold, r.views, r.engagement];

function drawLevel() {
  const { levelStatus } = data, results = levelIds();
  const running = levelStatus.state === 'running';
  const rows = checkedRows();
  const missing = rows.filter((r) => r.level === null);
  const left = results.length - rows.length;
  // ID quét bằng bản cũ: đã có cấp nhưng chưa có GMV, số món bán ra…
  const noStats = rows.filter((r) => r.level !== null && !('gmv' in r)).length;

  level.message.textContent = running
    ? (rows.length ? `Đang quét… đã kiểm tra ${num(rows.length)}/${num(results.length)} ID` : levelStatus.message)
    : !results.length ? (byList() ? 'Nhập danh sách ở trên rồi bấm “Quét theo danh sách”.' : 'Chưa có ID để kiểm tra. Hãy chạy tab “Quét ID” trước, hoặc chọn “Danh sách tự nhập”.')
    : levelStatus.state === 'done' && left ? `Còn ${num(left)} ID chưa kiểm tra cấp.`
    : levelStatus.message || `Sẵn sàng kiểm tra ${num(results.length)} ID.`;
  level.bar.value = results.length ? rows.length / results.length : 0;
  level.checked.textContent = `${num(rows.length)} / ${num(results.length)}`;
  level.missing.textContent = num(missing.length);

  level.stop.hidden = !running;
  // Danh sách tự nhập chưa quét ID nào thì đã có nút “Quét theo danh sách”.
  level.resume.hidden = running || !(left || noStats) || (byList() && !rows.length);
  level.source.disabled = level.list.disabled = running;
  level.source.querySelector(`[value="${byList() ? 'list' : 'moss'}"]`).checked = true;
  level.listBox.hidden = !byList();
  level.scanList.hidden = running;
  level.resume.textContent = !rows.length ? 'Bắt đầu quét cấp' : left ? 'Quét tiếp' : `Lấy số liệu còn thiếu (${num(noStats)})`;
  level.fresh.hidden = running || !rows.length;
  level.retry.hidden = running || !missing.length;
  level.retry.textContent = `Tìm lại ID chưa thấy (${missing.length})`;
  level.lowCount.textContent = num(inView('low').length);
  level.highCount.textContent = num(inView('high').length);

  const levelError = readLevels();
  const view = VIEWS[level.view.value];
  const list = inView(level.view.value);
  // Nút đang báo "Đã chép…" sẽ tự trở về nhãn mới này.
  for (const [key, text] of [['copyIds', 'Chép ID'], ['copyLinks', 'Chép link'], ['excel', 'Xuất Excel']]) {
    const btn = level[key];
    btn.label = `${text} ${view.name}`;
    if (!btn.busy) btn.textContent = btn.label;
  }
  setExport(level, list.length);
  drawTable(level, list, levelCells, levelError || `Chưa có ID nào trong mục “${view.name}”.`);
}

// ---------- Nút bấm ----------
const send = (type, job, fresh, range) => chrome.runtime.sendMessage({ type, job, fresh, range });

async function copy(btn, lines) {
  await navigator.clipboard.writeText(lines.join('\n'));
  btn.label ??= btn.textContent;
  btn.textContent = `Đã chép ${lines.length}`;
  clearTimeout(btn.busy);
  btn.busy = setTimeout(() => { btn.busy = 0; btn.textContent = btn.label; }, 1500);
}
function download(file, prefix) {
  const url = URL.createObjectURL(file);
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const name = `${prefix}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.xlsx`;
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
// Ô chọn chép bao nhiêu dòng, đặt trước các nút chép: tất cả, N dòng đầu, hoặc từ dòng … đến dòng …
function addPicker(el) {
  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  const box = (value) => make('input', { type: 'number', min: 1, value });
  const label = (text, input) => { const l = make('label', { textContent: text }); l.append(input); return l; };
  el.pick = make('select', { ariaLabel: 'Số dòng cần chép' });
  el.pick.append(new Option('Chép tất cả', 'all'), ...[10, 20, 50, 100].map((n) => new Option(`Chép ${n} dòng đầu`, n)), new Option('Chép từ dòng…', ''));
  el.pickFrom = box(1);
  el.pickTo = box(10);
  const range = make('span', { className: 'pick', hidden: true });
  range.append(label('Từ dòng ', el.pickFrom), label('đến dòng ', el.pickTo));
  el.pickError = make('span', { className: 'error', role: 'alert' });
  el.copyIds.before(el.pick, range);
  el.copyIds.parentElement.append(el.pickError);
  const clear = () => {
    el.pickError.textContent = '';
    for (const b of [el.pickFrom, el.pickTo]) b.removeAttribute('aria-invalid');
  };
  el.pick.onchange = () => { range.hidden = !!el.pick.value; clear(); };
  el.pickFrom.oninput = el.pickTo.oninput = clear;
}
// Các dòng cần chép, đếm theo cột # đang hiện trong bảng. Trả về null (kèm báo lỗi) nếu không có dòng nào.
function picked(el, rows) {
  const shown = matching(el, rows), choice = el.pick.value;
  const [from, to] = choice === 'all' ? [1, Infinity] : choice ? [1, Number(choice)] : [Number(el.pickFrom.value), Number(el.pickTo.value)];
  const ok = choice || (Number.isInteger(from) && Number.isInteger(to) && from >= 1 && from <= to);
  const list = ok ? shown.slice(from - 1, to) : [];
  el.pickError.textContent = !ok ? 'Nhập số dòng từ 1 trở lên, dòng đầu không lớn hơn dòng cuối.'
    : list.length ? '' : `Không có dòng nào để chép: bảng đang có ${num(shown.length)} dòng.`;
  for (const b of [el.pickFrom, el.pickTo]) b.setAttribute('aria-invalid', !list.length);
  return list.length ? list : null;
}
// text(dòng) → nội dung cần chép; dòng không có nội dung thì bỏ qua.
function wireCopy(el, btn, rows, text) {
  btn.onclick = () => {
    const list = picked(el, rows());
    if (list) copy(btn, list.map(text).filter(Boolean));
  };
}
function wireExport(el, rows, file, prefix) {
  addPicker(el);
  wireCopy(el, el.copyIds, rows, (r) => (el.prefix || '') + r.id);
  wireCopy(el, el.copyLinks, rows, (r) => link(r.id));
  el.excel.onclick = () => download(file(), prefix());
}
const ID_COLUMNS = [{ title: 'ID TikTok', width: 28 }, { title: 'Link TikTok', width: 50, link: true }];
const LEVEL_COLUMNS = [...ID_COLUMNS,
  { title: 'Theo dõi', width: 12 }, { title: 'Cấp', width: 14 }, { title: 'GMV', width: 14 },
  { title: 'Số món bán ra', width: 15 }, { title: 'Lượt xem video trung bình', width: 25 }, { title: 'Tỷ lệ tương tác', width: 16 }];
wireExport(moss, () => data.results,
  () => toXlsx(ID_COLUMNS, data.results.map((r) => [r.id, link(r.id)])), () => 'id-tiktok');
const SHOP_COLUMNS = [...ID_COLUMNS, { title: 'Link cửa hàng', width: 50, link: true },
  { title: 'Tên cửa hàng', width: 36 }, { title: 'GMV', width: 15 }, { title: 'Đã bán', width: 13 }, { title: 'Loại sản phẩm', width: 30 }];
wireExport(shop, shopRows,
  () => toXlsx(SHOP_COLUMNS, shopRows().map((r) => [`@${r.id}`, link(r.id), storeLink(r), r.name, r.gmv, r.sold, r.category])),
  () => 'cua-hang-win');
wireCopy(shop, shop.copyStores, shopRows, storeLink);
wireExport(level, () => inView(level.view.value),
  () => toXlsx(LEVEL_COLUMNS, inView(level.view.value).map((r) => [r.id, link(r.id), ...levelCells(r)])),
  () => VIEWS[level.view.value].file);

for (const [job, { el, rows }] of Object.entries(SCANS)) {
  el.pages.append(new Option('Quét tất cả (tối đa 100 trang)', '1-100'));
  for (let p = 1; p < 100; p += 10) el.pages.append(new Option(`Trang ${p}–${p + 9}`, `${p}-${p + 9}`));
  el.pages.append(new Option('Tự nhập…', ''));
  el.pages.onchange = () => { el.custom.hidden = !!el.pages.value; el.rangeError.textContent = ''; };
  // Khoảng trang đang chọn, hoặc null (kèm báo lỗi) nếu nhập sai.
  const range = () => {
    const [from, to] = (el.pages.value ? el.pages.value.split('-') : [el.from.value, el.to.value]).map(Number);
    const ok = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= 100 && from <= to;
    el.rangeError.textContent = ok ? '' : 'Nhập số trang từ 1 đến 100, trang đầu không lớn hơn trang cuối.';
    return ok ? { from, to } : null;
  };
  el.add.onclick = () => { const r = range(); if (r) send('start', job, false, r); };
  el.fresh.onclick = () => {
    const pages = range();
    if (!pages) return;
    const n = rows().length;
    const extra = job === 'moss' ? ', kể cả danh sách cấp của các ID đó' : '';
    if (n && !confirm(`Quét mới sẽ xoá ${n} ID đang có${extra}. Muốn giữ lại thì bấm Huỷ rồi chọn “Quét thêm”. Tiếp tục?`)) return;
    send('start', job, true, pages);
  };
  el.resume.onclick = () => send('start', job, false);
  el.stop.onclick = () => send('stop', job);
  el.search.oninput = () => drawScan(SCANS[job]);
}

level.resume.onclick = () => send('start', 'level', false);
level.stop.onclick = () => send('stop', 'level');
// Quên kết quả của các ID thoả điều kiện (chỉ trong nguồn đang chọn) để quét lại chúng.
async function forget(rows, extra = {}) {
  const drop = new Set(rows.map((r) => r.id.toLowerCase()));
  const levels = Object.fromEntries(Object.entries(data.levels).filter(([id]) => !drop.has(id)));
  await chrome.storage.local.set({ levels, ...extra });
}
level.fresh.onclick = async () => {
  const what = byList() ? 'của danh sách tự nhập' : 'của các ID ở tab Quét ID';
  if (!confirm(`Xoá kết quả cấp ${what} và kiểm tra lại từ ID đầu tiên?`)) return;
  await forget(levelIds());
  send('start', 'level', false);
};
level.retry.onclick = async () => {
  await forget(checkedRows().filter((r) => r.level === null));
  send('start', 'level', false);
};
level.source.onchange = (e) => chrome.storage.local.set({ levelSource: e.target.value });

function describeList() {
  const { ids, bad, repeated } = parseList(level.list.value);
  level.listInfo.className = 'muted';
  level.listInfo.textContent = !level.list.value.trim() ? '' : [
    `${num(ids.length)} ID`,
    repeated && `bỏ ${num(repeated)} ID trùng`,
    bad.length && `không đọc được ${num(bad.length)} mục: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}`
  ].filter(Boolean).join(' · ');
  return ids;
}
level.list.oninput = describeList;
level.scanList.onclick = async () => {
  const ids = describeList();
  if (!ids.length) {
    level.listInfo.className = 'error';
    level.listInfo.textContent = 'Chưa có ID nào hợp lệ. Nhập ID (lemonbyme) hoặc link (https://www.tiktok.com/@lemonbyme).';
    level.list.focus();
    return;
  }
  // ID đã biết cấp thì dùng lại kết quả; ID lần trước không tìm thấy thì tìm lại.
  const known = ids.filter((id) => data.levels[id] && data.levels[id].level !== null);
  const missed = ids.filter((id) => data.levels[id]?.level === null).map((id) => ({ id }));
  level.view.value = 'all';
  await forget(missed, { levelSource: 'list', levelList: ids });
  if (known.length) level.listInfo.textContent += ` · ${num(known.length)} ID đã có cấp từ trước, muốn kiểm tra lại thì bấm “Quét lại từ đầu”`;
  if (known.every((id) => 'gmv' in data.levels[id]) && known.length === ids.length) {
    await chrome.storage.local.set({ levelStatus: { ...data.levelStatus, state: 'done', message: 'Đã kiểm tra cấp của tất cả ID.' } });
    return;
  }
  send('start', 'level', false);
};

level.search.oninput = level.view.onchange = level.levelFrom.oninput = level.levelTo.oninput = drawLevel;

// ---------- Tab: chức năng chính và các bước bên trong ----------
function selectTab(tab) {
  for (const t of tab.parentElement.children) {
    t.setAttribute('aria-selected', t === tab);
    t.tabIndex = t === tab ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = t !== tab;
  }
}
for (const list of document.querySelectorAll('[role="tablist"]')) {
  const tabs = [...list.children];
  const pick = (tab) => {
    selectTab(tab);
    const id = tab.getAttribute('aria-controls');
    location.replace(`#${id === 'creators' ? 'moss' : id}`);
    if (id === 'creators') selectTab(document.getElementById('tab-moss'));
    scrollTo(0, 0);
  };
  tabs.forEach((t, i) => {
    t.onclick = () => pick(t);
    t.onkeydown = (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const other = tabs[(i + 1) % tabs.length]; // mỗi hàng có đúng 2 tab
      pick(other);
      other.focus();
    };
  });
}
selectTab(document.getElementById(location.hash === '#shop' ? 'tab-shop' : 'tab-creators'));
selectTab(document.getElementById(location.hash === '#level' ? 'tab-level' : 'tab-moss'));

async function load() {
  const s = await chrome.storage.local.get(null);
  data = {
    results: s.results || [], progress: s.progress || {}, status: s.status || { state: 'idle' },
    shops: s.shops || [], shopProgress: s.shopProgress || {}, shopStatus: s.shopStatus || { state: 'idle' },
    levels: s.levels || {}, levelSource: s.levelSource, levelList: s.levelList || [], levelStatus: s.levelStatus || { state: 'idle' }
  };
  Object.values(SCANS).forEach(drawScan);
  drawLevel();
}
chrome.storage.onChanged.addListener(load);
load().then(() => {
  level.list.value = data.levelList.join('\n');
  describeList();
});

// ---------- Cập nhật ----------
const $id = (id) => document.getElementById(id);
$id('version').textContent = current;
$id('update-zip').href = ZIP_URL;
function showUpdate(title, text, update) {
  $id('update').hidden = false;
  $id('update-title').textContent = title;
  $id('update-text').textContent = text;
  $id('update-now').hidden = !update || !canWrite;
  $id('update-zip').hidden = !update;
}
async function lookForUpdate(manual) {
  // Tự kiểm tra nhiều nhất 1 lần mỗi giờ; bấm nút thì kiểm tra ngay.
  if (!manual && Date.now() - Number(localStorage.checkedAt || 0) < 3600e3) return;
  try {
    const update = await checkUpdate();
    if (!update) {
      localStorage.checkedAt = Date.now();
      if (manual) showUpdate('Bạn đang dùng bản mới nhất.', '');
      return;
    }
    const how = canWrite
      ? 'Bấm “Cập nhật ngay”. Nếu trình duyệt hỏi, hãy chọn thư mục extension trên máy này và cho phép ghi. Dữ liệu đã quét được giữ nguyên.'
      : 'Tải .zip, giải nén, chép đè lên thư mục extension cũ rồi bấm ↻ ở trang Tiện ích. Dữ liệu đã quét được giữ nguyên.';
    showUpdate(`Có bản mới ${update.version}`, [update.notes, how].filter(Boolean).join('\n'), update);
    $id('update-now').onclick = async () => {
      if ([data.status, data.levelStatus, data.shopStatus].some((s) => s.state === 'running')) {
        $id('update-text').textContent = 'Tool đang quét. Hãy bấm “Dừng” trước rồi cập nhật.';
        return;
      }
      $id('update-now').disabled = true;
      try {
        await installUpdate(update, (t) => { $id('update-text').textContent = t; });
      } catch (e) {
        $id('update-text').textContent = e.name === 'AbortError' ? how : e.message;
      }
      $id('update-now').disabled = false;
    };
  } catch (e) {
    if (manual) showUpdate('Chưa kiểm tra được bản mới', e.message);
  }
}
$id('check-update').onclick = () => lookForUpdate(true);
chrome.storage.local.get('justUpdated').then(({ justUpdated }) => {
  if (justUpdated) {
    chrome.storage.local.remove('justUpdated');
    showUpdate(`Đã cập nhật lên bản ${current}.`, 'Nếu trang FastMoss hoặc TikTok Shop đang mở, hãy tải lại trang đó trước khi quét.');
  } else {
    lookForUpdate(false);
  }
});
