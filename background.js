// Điều phối: mở bảng điều khiển, bắt đầu / dừng, và giữ nhịp cho tab quét.
// storage.local:
//   status, levelStatus, shopStatus  {state: idle|running|paused|done|error, message, tabId, waiting}
//   progress, shopProgress  {from, to, page, scanned, totalPages, totalPosts, posts, noId, filters}
//                        from–to: khoảng trang cần quét · page: trang vừa xong · scanned: tổng số trang đã đọc
//   results              [{id, followers, page}]
//   shops                [{id, shopId, name, category, sold, gmv, page}]
//   levels               {idThường: {level, gmv, sold, views, engagement}}
//                        level: số | -1 = không có nhãn cấp | null = không tìm thấy
//   levelSource          'list' = quét cấp theo danh sách tự nhập, còn lại là theo ID ở results
//   levelList            [idThường] danh sách tự nhập
const MAX_PAGE = 100;
const NO_PROGRESS = { page: 0, scanned: 0, totalPages: 0, totalPosts: '', posts: 0, noId: 0 };
const JOBS = {
  moss: {
    key: 'status',
    url: 'https://www.fastmoss.com/vi/video-rank',
    opening: 'Đang mở FastMoss…',
    keepPage: true,
    progress: 'progress',
    reset: { results: [], progress: NO_PROGRESS }
  },
  shop: {
    key: 'shopStatus',
    url: 'https://www.fastmoss.com/vi/shop-rank',
    opening: 'Đang mở FastMoss…',
    keepPage: true,
    progress: 'shopProgress',
    reset: { shops: [], shopProgress: NO_PROGRESS }
  },
  level: {
    key: 'levelStatus',
    // Không ghi shop_id: TikTok tự điền shop của tài khoản đang đăng nhập, còn sai shop thì ra trang lỗi.
    url: 'https://affiliate.tiktok.com/affiliate/creator?shop_region=VN',
    opening: 'Đang mở TikTok Shop…'
  }
};

const getStatus = async ({ key }) => (await chrome.storage.local.get(key))[key] || { state: 'idle' };

async function openDashboard() {
  const url = chrome.runtime.getURL('dashboard.html');
  const pages = await chrome.runtime.getContexts?.({ contextTypes: ['TAB'] }) || [];
  const ctx = pages.find((c) => c.documentUrl?.startsWith(url)); // có thể kèm #level
  if (ctx) {
    await chrome.tabs.update(ctx.tabId, { active: true });
    await chrome.windows.update(ctx.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

// fresh: xoá danh sách cũ. range {from, to}: bắt đầu một khoảng trang mới; không có range là quét tiếp khoảng đang dở.
async function start(name, fresh, range) {
  const job = JOBS[name];
  const old = await getStatus(job);
  if (old.state === 'running') return;
  if (fresh) await chrome.storage.local.set(job.reset);
  if (range) {
    const p = (await chrome.storage.local.get(job.progress))[job.progress] || NO_PROGRESS;
    const to = Math.min(range.to, MAX_PAGE);
    await chrome.storage.local.set({ [job.progress]: { ...p, scanned: p.scanned ?? p.page, from: range.from, to, page: range.from - 1 } });
  }

  let tab = null;
  if (old.tabId) tab = await chrome.tabs.get(old.tabId).catch(() => null);
  // Ghi trạng thái TRƯỚC khi mở trang, để content script nhận ra đây là tab quét.
  if (!tab) tab = await chrome.tabs.create({ url: 'about:blank', active: true });
  await chrome.storage.local.set({ [job.key]: { state: 'running', message: job.opening, tabId: tab.id } });
  // Trang FastMoss còn mở thì dùng tiếp, vì tải lại sẽ mất bộ lọc người dùng đã chọn.
  const kept = job.keepPage
    && await chrome.tabs.sendMessage(tab.id, { type: 'continue', job: name, fresh: fresh || !!range }).catch(() => false);
  // Không cho trình duyệt "ngủ" tab đang quét.
  await chrome.tabs.update(tab.id, { active: true, autoDiscardable: false, ...(kept ? {} : { url: job.url }) });
  if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
}

async function pause(job, message) {
  const status = await getStatus(job);
  if (status.state === 'running') {
    await chrome.storage.local.set({ [job.key]: { ...status, state: 'paused', message } });
  }
}

// Vừa cập nhật xong: trang bảng điều khiển đã bị đóng khi tải lại extension, mở lại cho người dùng.
chrome.runtime.onInstalled.addListener(async () => {
  if ((await chrome.storage.local.get('justUpdated')).justUpdated) await openDashboard();
});
chrome.action.onClicked.addListener(openDashboard);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'sleep') {
    // Tab chạy nền bị trình duyệt làm chậm setTimeout; service worker thì không.
    setTimeout(() => reply(true), msg.ms);
    return true;
  }
  (async () => {
    const job = JOBS[msg.job];
    if (msg.type === 'hello') {
      const s = await getStatus(job);
      reply({ run: s.state === 'running' && s.tabId === sender.tab?.id });
      return;
    }
    if (msg.type === 'start') await start(msg.job, msg.fresh, msg.range);
    if (msg.type === 'stop') await pause(job, 'Đã dừng theo yêu cầu.');
    if (msg.type === 'dashboard') await openDashboard();
    reply(true);
  })().catch((e) => reply({ error: String(e) }));
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  for (const job of Object.values(JOBS)) {
    if ((await getStatus(job)).tabId === tabId) await pause(job, 'Tab đang quét đã bị đóng. Bấm “Quét tiếp” để chạy tiếp.');
  }
});
chrome.runtime.onStartup.addListener(async () => {
  for (const job of Object.values(JOBS)) await pause(job, 'Trình duyệt đã đóng khi đang quét. Bấm “Quét tiếp” để chạy tiếp.');
});
