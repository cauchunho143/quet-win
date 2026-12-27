// Chạy trong TikTok Shop › Tìm nhà sáng tạo: tìm từng ID và đọc nhãn "Cấp N".
// Nhận diện bằng chữ hiện trên trang, không dựa vào tên class (TikTok hay đổi).
(() => {
  const { sleep, waitFor, say, finish } = ScanKit;
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const visible = (el) => !!el && el.getClientRects().length > 0;
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();

  const LEVEL = /^(?:cấp|level|lv\.?|l)\s*(\d{1,2})$/i;
  const EMPTY = /không tìm thấy|không có (?:kết quả|dữ liệu|nhà sáng tạo)|no (?:results?|data|creators?)|chưa có dữ liệu/i;
  const MISS_LIMIT = 15;
  const NO_BADGE = -1; // "Cấp 0" là cấp thật nên không dùng số 0 ở đây

  const searchBox = () => {
    const inputs = $$('input').filter((i) => visible(i) && /tìm kiếm|search/i.test(i.placeholder));
    return inputs.find((i) => /tên|name/i.test(i.placeholder)) || inputs[0];
  };
  // `want`: ID đang tìm, để ID kiểu "lv6" không bị coi là nhãn cấp.
  const badges = (root, want) => $$('span,div,p', root).filter((e) => !e.childElementCount || e.childElementCount < 4)
    .filter((e) => LEVEL.test(norm(e.textContent)) && norm(e.textContent) !== want);
  // Chỉ giữ phần tử trong cùng, để một nhãn không bị đếm nhiều lần.
  const levelBadges = (root, want) => badges(root, want).filter((e, _, all) => !all.some((o) => o !== e && e.contains(o)));

  function rowOf(el, want) {
    const tr = el.closest('tr,[role="row"]');
    if (tr) return tr;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const checks = p.querySelectorAll('input[type="checkbox"]').length;
      if (checks > 1 || levelBadges(p, want).length > 1 || p.contains(searchBox())) return null;
      if (checks === 1) return p;
    }
    return null;
  }

  function textBefore(row, el) {
    const range = document.createRange();
    range.setStart(row, 0);
    range.setEndBefore(el);
    return norm(range.toString()).replace(/^@$/, '');
  }

  // Số liệu của dòng, tìm cột theo tên tiêu đề (tiêu đề nằm ở một <table> riêng).
  const COLUMNS = {
    gmv: /gmv/i,
    sold: /món bán|(?:items?|units?) sold/i,
    views: /lượt xem|views/i,
    engagement: /tương tác|engagement/i
  };
  function readStats(row) {
    const heads = $$('th').filter(visible);
    return Object.fromEntries(Object.entries(COLUMNS).map(([key, name]) => {
      const cell = row.cells?.[heads.find((th) => name.test(th.textContent))?.cellIndex];
      return [key, (cell?.textContent || '').replace(/\s+/g, ' ').trim()];
    }));
  }

  // → {level, gmv, sold, views, engagement} nếu có đúng ID này trong bảng kết quả, ngược lại null.
  function findCreator(id) {
    const want = norm(id);
    for (const el of $$('span,div,p,a')) {
      if (el.childElementCount > 4 || norm(el.textContent).replace(/^@/, '') !== want || !visible(el)) continue;
      const row = rowOf(el, want);
      if (!row) continue;
      const badge = levelBadges(row, want)[0];
      // Tên hiển thị của người khác có thể trùng ID. ID thật đứng trước nhãn cấp;
      // kênh không có nhãn thì ID là chữ đầu tiên của dòng.
      const isUsername = badge
        ? !!(el.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING)
        : textBefore(row, el) === '';
      if (isUsername) {
        return { level: badge ? Number(norm(badge.textContent).match(LEVEL)[1]) : NO_BADGE, ...readStats(row) };
      }
    }
    return null;
  }

  const tableText = () => {
    const rows = $$('tbody tr,[role="row"]').filter(visible);
    return (rows.length ? rows.map((r) => r.textContent) : $$('main, #root, body').slice(0, 1).map((r) => r.innerText)).join('|');
  };
  const busy = () => $$('[class*="spin-loading"],[class*="spinning"],[class*="skeleton"],[aria-busy="true"]').some(visible);
  const captcha = () => $$('[id*="captcha" i],[class*="captcha" i]').some((e) => visible(e) && e.offsetHeight > 80);

  // Đếm số lần trang gọi máy chủ tìm nhà sáng tạo xong.
  let searches = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.name.includes('/creator/marketplace/find')) searches++;
  }).observe({ type: 'resource', buffered: true });

  function pressSearch(input) {
    const key = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true };
    for (const t of ['keydown', 'keypress', 'keyup']) input.dispatchEvent(new KeyboardEvent(t, key));
  }
  function clickSearchIcon(input) {
    let icon = null;
    for (let p = input.parentElement, i = 0; p && i < 4 && !icon; p = p.parentElement, i++) icon = [...p.querySelectorAll('svg')].pop();
    icon?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }

  // → {level, …số liệu} | null (không tìm thấy) | undefined (trang không phản hồi)
  async function lookup(id) {
    const input = searchBox();
    if (!input) return undefined;
    const before = tableText();
    const asked = searches;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, id);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(200);
    pressSearch(input);

    const responded = () => searches > asked || tableText() !== before || busy();
    // Không thấy trang gửi tìm kiếm sau khi nhấn Enter thì bấm biểu tượng kính lúp.
    if (!(await waitFor(() => findCreator(id) || searches > asked || busy(), 2500))) {
      clickSearchIcon(input);
      if (!(await waitFor(() => findCreator(id) || responded(), 8000))) return undefined;
    }

    // Đợi đến khi thấy đúng ID, hoặc bảng đứng yên mà vẫn không có.
    let last = '', since = Date.now(), hit = null;
    await waitFor(() => {
      hit = findCreator(id);
      if (hit && hit.level !== NO_BADGE && hit.gmv) return true;
      const now = tableText();
      if (now !== last || busy()) { last = now; since = Date.now(); return false; }
      const quiet = Date.now() - since;
      return quiet > (hit || searches > asked || EMPTY.test(now) ? 1500 : 3500);
    }, 20000);
    if (captcha()) return undefined;
    if (hit) return hit;
    // Bảng y nguyên và máy chủ chưa trả lời: chưa tìm được gì, không kết luận "không tìm thấy".
    const now = tableText();
    if (searches === asked && now === before && !EMPTY.test(now)) return undefined;
    return null;
  }

  async function waitCaptcha() {
    if (!captcha()) return;
    say('TikTok đang yêu cầu xác minh. Bạn hãy tự hoàn tất, tool sẽ chạy tiếp ngay sau đó.');
    if (!(await waitFor(() => !captcha(), 600000, 1000))) throw new Error('TikTok đang yêu cầu xác minh. Hoàn tất xong hãy bấm “Quét tiếp”.');
    await sleep(2000);
  }

  async function scan() {
    say('Đang chờ trang Tìm nhà sáng tạo…');
    const errorPage = () => location.pathname.includes('/errorpage');
    const ready = await waitFor(() => errorPage() || (location.hostname.startsWith('affiliate') && searchBox()), 40000, 500);
    if (errorPage()) {
      throw new Error('TikTok Shop báo lỗi với tài khoản này. Hãy mở affiliate.tiktok.com, kiểm tra đã đăng nhập đúng tài khoản có shop Việt Nam và vào được mục Tìm nhà sáng tạo, rồi bấm “Quét tiếp”.');
    }
    if (!ready) {
      throw new Error('Không thấy ô tìm kiếm nhà sáng tạo. Hãy đăng nhập TikTok Shop trong trình duyệt này rồi bấm “Quét tiếp”.');
    }
    // Đợi danh sách mặc định tải xong rồi mới bắt đầu tìm.
    await waitFor(() => searches > 0 && !busy(), 15000);
    await sleep(2000);

    let misses = 0, failures = 0;
    for (;;) {
      await waitCaptcha();
      const s = await chrome.storage.local.get(['results', 'levels', 'status', 'levelSource', 'levelList']);
      const { levels = {}, status } = s;
      const byList = s.levelSource === 'list';
      const results = byList ? (s.levelList || []).map((id) => ({ id })) : s.results || [];
      // ID quét bằng bản cũ đã có cấp nhưng chưa có số liệu: cấp 6–8 lấy trước, còn lại sau ID mới.
      const saved = (r) => levels[r.id.toLowerCase()];
      const noStats = (r) => saved(r) && saved(r).level !== null && !('gmv' in saved(r));
      const next = results.find((r) => noStats(r) && saved(r).level >= 6)
        || results.find((r) => !saved(r))
        || results.find(noStats);
      if (!next) {
        if (byList || status?.state !== 'running') return finish('done', 'Đã kiểm tra cấp của tất cả ID.');
        say('Đang chờ thêm ID mới từ FastMoss…');
        await sleep(5000);
        continue;
      }

      say(`Đang kiểm tra @${next.id} (${Math.min(results.filter(saved).length + 1, results.length)}/${results.length})`);
      const found = await lookup(next.id);
      if (found === undefined) {
        if (captcha()) continue; // giải xong sẽ tìm lại ID này
        if (++failures >= 3) throw new Error('Trang TikTok Shop không phản hồi khi tìm kiếm. Kiểm tra tab TikTok rồi bấm “Quét tiếp”.');
        await sleep(5000);
        continue;
      }
      failures = 0;
      // Lần này không thấy nhưng trước đó đã biết cấp thì giữ cấp cũ.
      levels[next.id.toLowerCase()] = found || (saved(next) ? { ...saved(next), gmv: '' } : { level: null });
      await chrome.storage.local.set({ levels });

      misses = found ? 0 : misses + 1;
      if (misses >= MISS_LIMIT) {
        return finish('paused', `${MISS_LIMIT} ID liên tiếp không tìm thấy – có thể TikTok đang giới hạn tìm kiếm. Hãy tìm thử bằng tay một ID, sau đó bấm “Tìm lại ID chưa thấy” hoặc “Quét tiếp”.`);
      }
      await sleep(1500 + Math.random() * 1500);
    }
  }

  ScanKit.run({ job: 'level', key: 'levelStatus', title: 'Quét cấp nhà sáng tạo', scan });
})();
