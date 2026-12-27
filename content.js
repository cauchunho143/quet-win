// Chạy trong trang FastMoss (Video và Cửa hàng). Chỉ hoạt động ở tab do bảng điều khiển mở ra.
// Bộ lọc do người dùng tự chọn; tool chỉ đọc bảng và chuyển trang.
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const visible = (el) => !!el && el.getClientRects().length > 0;

  const { sleep, waitFor, say, ask, finish } = ScanKit;

  // ---------- Đọc trang ----------
  const pageBtn = (label) => $(`main button[aria-label="${label}"]`);
  const loading = () => $$('main .ant-spin-spinning').some(visible);
  const currentPage = () => Number($('main button[aria-current="page"]')?.textContent.trim()) || 0;

  function pagerInfo() {
    const nums = $$('button', pageBtn('Trang sau')?.parentElement)
      .map((b) => Number(b.textContent.trim())).filter(Boolean);
    const text = pageBtn('Trang sau')?.parentElement?.parentElement?.textContent || '';
    return {
      totalPages: nums.length ? Math.max(...nums) : 0,
      totalPosts: (text.match(/trong số\s*([\d.,]+\+?)/) || [])[1] || ''
    };
  }

  // Đọc ô theo tên tiêu đề cột.
  function cellText(tr, name) {
    const th = $$('main th').filter(visible).find((h) => name.test(h.textContent));
    return (tr.cells[th?.cellIndex]?.textContent || '').replace(/\s+/g, ' ').trim();
  }
  const handle = (el) => (el?.textContent || '').trim().replace(/^@/, '');

  // Hai chức năng: khác nhau ở trang, nơi lưu và cách đọc một dòng.
  const SITES = {
    '/video-rank': {
      job: 'moss', title: 'Quét nhà sáng tạo win', keys: { status: 'status', progress: 'progress', results: 'results' },
      read(tr) {
        const link = $$('a[href*="/influencer/detail/"]', tr).find((a) => a.textContent.trim().startsWith('@'));
        return {
          id: handle(link) || ($('img[alt^="@"]', tr)?.alt || '').replace(/^@/, ''),
          followers: ($$('span', tr).map((s) => s.textContent.trim()).find((t) => /^Người theo dõi:/.test(t)) || '').replace(/^[^:]*:\s*/, '')
        };
      }
    },
    '/shop-rank': {
      job: 'shop', title: 'Quét cửa hàng win', keys: { status: 'shopStatus', progress: 'shopProgress', results: 'shops' },
      read(tr) {
        const links = $$('a[href*="/shop-marketing/detail/"]', tr);
        // Một số cửa hàng không có ID TikTok: dòng "@…" không xuất hiện.
        const id = links.flatMap((a) => $$('span', a)).find((s) => /^@\S+$/.test(s.textContent.trim()));
        return {
          id: handle(id),
          shopId: links[0]?.getAttribute('href').match(/detail\/(\d+)/)?.[1] || '', // mã cửa hàng trên TikTok Shop
          name: links[0]?.getAttribute('aria-label') || '',
          category: cellText(tr, /^Loại sản phẩm/i),
          sold: cellText(tr, /^Đã bán/i),
          gmv: cellText(tr, /^GMV/i)
        };
      }
    }
  };
  const path = Object.keys(SITES).find((p) => location.pathname.includes(p));
  if (!path) return;
  const site = SITES[path];

  const readRows = () => $$('main tr.ant-table-row').map((tr) => ({
    key: tr.dataset.rowKey || '',
    rank: Number(tr.cells[1]?.textContent.trim()) || 0,
    mock: /mock_creator|post mock title/i.test(tr.textContent),
    data: site.read(tr)
  }));
  const signature = (rows) => rows.map((r) => r.key).join();

  const loggedOut = () => $$('header button').some((b) => /^đăng nhập$/i.test(b.textContent.trim()));
  // Quá số trang của gói, FastMoss vẫn hiện bảng nhưng là dữ liệu giả bị làm mờ, kèm thông báo này.
  const locked = () => /sau khi nâng cấp thành viên|không đủ quyền hạn/i.test($('main')?.textContent || '');
  const upgradePopup = () => $$('.ant-modal').some((m) => visible(m) && /nâng cấp|quyền hạn|đăng nhập/i.test(m.textContent));

  // Các bộ lọc đang bật, ví dụ ["Quốc gia: Việt nam", "Bài đăng ảnh"]. null nếu cột bộ lọc đang thu gọn.
  function activeFilters() {
    const buttons = $$('main [data-filter-key]');
    if (!buttons.length) return null;
    return buttons.filter((b) => b.getAttribute('role') === 'switch'
      ? b.getAttribute('aria-checked') === 'true'
      : b.className.includes('fff5f8'))
      .map((b) => [...new Set(b.innerText.split('\n').map((t) => t.trim()).filter(Boolean))].join(': '));
  }

  // ---------- Chuyển trang ----------
  // Dữ liệu ổn định: không còn đang tải và danh sách giữ nguyên trong `quiet` ms.
  async function settle(quiet, timeout) {
    let last = null, since = Date.now();
    return waitFor(() => {
      const sig = signature(readRows());
      if (sig !== last || loading()) { last = sig; since = Date.now(); return false; }
      return sig && Date.now() - since >= quiet;
    }, timeout);
  }

  // true: đã sang trang và có dữ liệu mới · 'stuck': web không cho sang · 'empty': sang rồi nhưng không có dữ liệu
  async function goTo(page, act) {
    const before = signature(readRows());
    const loaded = () => {
      const rows = readRows();
      return currentPage() === page && !loading() && rows.length > 0
        && rows[0].rank === (page - 1) * 10 + 1 && signature(rows) !== before;
    };
    for (let i = 0; i < 3; i++) {
      if (currentPage() !== page) act();
      if (await waitFor(() => currentPage() === page, 6000)) {
        if (!(await waitFor(loaded, 25000))) return 'empty';
        await settle(400, 5000);
        return true;
      }
      if (upgradePopup()) break;
    }
    return 'stuck';
  }

  function jumpTo(page) {
    const input = $('main input[role="spinbutton"]');
    if (!input) return;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(page));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true };
    setTimeout(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', key));
      input.dispatchEvent(new KeyboardEvent('keyup', key));
    }, 100);
  }

  // Thử tải lại một trang bị lỗi mà không tải lại web, vì tải lại web sẽ mất bộ lọc đã chọn.
  async function retry(page) {
    for (let i = 1; i <= 3; i++) {
      say(`Trang ${page} chưa có dữ liệu, đang thử lại (${i}/3)…`);
      await sleep(2000 * i);
      if (page > 1) {
        pageBtn('Trang trước')?.click();
        await waitFor(() => currentPage() === page - 1 && !loading(), 8000);
        await sleep(1500);
        if ((await goTo(page, () => pageBtn('Trang sau')?.click())) === true) return true;
      } else {
        pageBtn('Trang sau')?.click();
        await waitFor(() => currentPage() === 2 && !loading(), 8000);
        await sleep(1500);
        if ((await goTo(1, () => pageBtn('Trang trước')?.click())) === true) return true;
      }
    }
    return false;
  }

  // ---------- Vòng quét ----------
  let confirmed = false; // người dùng đã chọn xong bộ lọc trên trang này

  async function scan({ fresh = false }) {
    const { keys } = site;
    const saved = await chrome.storage.local.get([keys.results, keys.progress]);
    const results = saved[keys.results] || [];
    const progress = { from: 1, to: 100, page: 0, posts: 0, noId: 0, ...saved[keys.progress] };
    progress.scanned ??= progress.page;
    let { from, to } = progress;
    const save = () => chrome.storage.local.set({ [keys.results]: results, [keys.progress]: progress });

    say('Đang chờ trang FastMoss…');
    if (!(await waitFor(() => pageBtn('Trang sau'), 40000))) {
      throw new Error(/web security/i.test(document.title)
        ? 'FastMoss đang yêu cầu kiểm tra bảo mật. Hãy tự hoàn tất trong tab FastMoss rồi bấm quét lại.'
        : 'Trang FastMoss chưa tải được danh sách. Kiểm tra tab FastMoss rồi bấm quét lại.');
    }

    if (!confirmed || fresh) {
      const old = progress.filters?.length ? `:\n${progress.filters.join('\n')}` : '.';
      const midway = progress.page >= from; // đang quét dở thì giữ nguyên khoảng trang
      const last = midway ? `\n\nĐang quét dở đến trang ${progress.page}. Hãy chọn lại đúng bộ lọc lần trước${old}`
        : results.length && progress.filters?.length ? `\n\nDanh sách đang có được quét với bộ lọc${old}` : '';
      const picked = await ask('Hãy chọn bộ lọc để tool quét',
        `Chọn bộ lọc ở cột bên trái. Khi danh sách đã đúng ý, bấm “Bắt đầu quét”.${midway ? ` Tool sẽ quét tiếp từ trang ${progress.page + 1} đến ${to}.` : ''}${last}`, 'Bắt đầu quét', midway ? null : { from, to });
      if (!midway) {
        ({ from, to } = picked);
        Object.assign(progress, { from, to, page: from - 1 });
        await save();
      }
      confirmed = true;
    }

    if (!$('main tr.ant-table-row')) pageBtn('Dạng bảng')?.click();
    const filters = activeFilters();
    if (filters) progress.filters = filters;
    const filterKey = JSON.stringify(filters);
    const changed = () => { const now = activeFilters(); return filters && now && JSON.stringify(now) !== filterKey; };

    say('Đang chờ dữ liệu…');
    const first = progress.page + 1; // trang đầu của khoảng, hoặc trang kế tiếp khi quét tiếp
    if (first > to) return finish('done', `Đã quét xong ${rangeText(from, to)}.`);
    const ready = await settle(1500, 30000);
    if (currentPage() !== first) {
      if (pagerInfo().totalPages && first > pagerInfo().totalPages) return finish('done', `Danh sách này chỉ có ${pagerInfo().totalPages} trang, không có trang ${first}.`);
      say(`Đang tới trang ${first}…`);
      const r = await goTo(first, () => jumpTo(first));
      if (r === 'stuck') return finishLimit(from, progress.page);
      if (r === 'empty' && !locked() && !(await retry(first))) return failPage(first);
    } else if (!ready && !(await retry(first))) {
      return failPage(first);
    }

    const known = new Map(results.map((r) => [r.id.toLowerCase(), r]));
    const seenRows = new Set();
    for (;;) {
      const page = currentPage();
      const rows = readRows();
      const repeated = rows.length > 0 && rows.every((r) => seenRows.has(r.key));
      if (!rows.length || repeated || rows.some((r) => r.mock) || (page > 1 && locked())) return finishLimit(from, page - 1);

      for (const { key, data } of rows) {
        seenRows.add(key);
        const id = data.id.toLowerCase();
        if (!/^[\p{L}\p{N}._]+$/u.test(id)) { progress.noId++; continue; }
        const old = known.get(id);
        if (old) { Object.assign(old, { ...data, ...old }); continue; } // chỉ bổ sung thông tin còn thiếu
        const item = { ...data, page };
        known.set(id, item);
        results.push(item);
      }
      Object.assign(progress, pagerInfo(), { page, scanned: progress.scanned + 1, posts: progress.posts + rows.length });
      await save();
      say(`Trang ${page}/${to} – ${results.length} ID không trùng`);
      if (page >= to) return finish('done', `Đã quét xong ${rangeText(from, to)}.`);

      const next = pageBtn('Trang sau');
      if (!next || next.disabled) return finish('done', `Đã quét xong ${rangeText(from, page)} – đây là trang cuối của danh sách.`);

      await sleep(1000 + Math.random() * 1000); // nghỉ giữa các trang để không dồn yêu cầu
      if (changed() || currentPage() !== page) {
        confirmed = false;
        throw new Error('Bộ lọc hoặc trang đã bị đổi khi đang quét nên tool dừng lại, để danh sách không bị lẫn. Bấm “Quét tiếp” hoặc “Quét mới”.');
      }
      const r = await goTo(page + 1, () => pageBtn('Trang sau')?.click());
      if (r === 'stuck') return finishLimit(from, page);
      if (r === 'empty' && !locked() && !(await retry(page + 1))) return failPage(page + 1);
    }
  }

  const rangeText = (from, to) => (from === to ? `trang ${from}` : `trang ${from}–${to}`);

  function finishLimit(from, lastPage) {
    return loggedOut()
      ? finish('paused', `Chưa đăng nhập FastMoss nên chỉ xem được đến trang ${lastPage}. Hãy đăng nhập rồi bấm “Quét tiếp”.`)
      : finish('done', `${lastPage >= from ? `Đã quét xong ${rangeText(from, lastPage)}` : 'Chưa lấy được gì'} – gói FastMoss của bạn không xem được trang ${lastPage + 1} trở đi.`);
  }
  const failPage = (page) => finish('error', `Trang ${page} không tải được dữ liệu. Kiểm tra mạng rồi bấm “Quét tiếp”.`);

  ScanKit.run({
    job: site.job, key: site.keys.status, title: site.title, scan,
    canContinue: () => location.pathname.includes(path)
  });
})();
