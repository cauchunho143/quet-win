// Phần dùng chung cho các trình quét: nhịp chờ, khung nhỏ trên trang, trạng thái.
globalThis.ScanKit = (() => {
  class Stopped extends Error {}
  let runId = 0;      // mỗi lần bắt đầu / dừng tăng 1, để vòng quét cũ tự thoát
  let box = null;
  let statusKey = '';

  async function sleep(ms) {
    const mine = runId;
    try {
      await chrome.runtime.sendMessage({ type: 'sleep', ms });
    } catch {
      await new Promise((r) => setTimeout(r, ms));
    }
    if (mine !== runId || !chrome.runtime?.id) throw new Stopped();
  }

  async function waitFor(fn, timeout, step = 250) {
    const end = Date.now() + timeout;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(step);
    }
  }

  // ---------- Khung nhỏ ở góc trang ----------
  const part = (id) => box.getElementById(id);
  function buildBox(job, title) {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647';
    box = host.attachShadow({ mode: 'open' });
    box.innerHTML = `<style>
      [hidden]{display:none!important}
      #card{font:14px/1.45 system-ui,sans-serif;color:#1f283c;background:#fff;border:1px solid #e3e7ee;border-radius:12px;
        padding:14px 16px;width:300px;box-shadow:0 8px 28px rgba(31,40,60,.18)}
      #card.ask{border:2px solid #e0144f;width:340px;padding:18px 20px}
      b{display:block;margin-bottom:4px} .ask b{font-size:17px} p{margin:0 0 12px;color:#57626f;white-space:pre-line}
      button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:8px 12px;cursor:pointer;margin:0 6px 0 0;background:#f0f3f8;color:#1f283c}
      #pages{margin:0 0 14px} label{display:block;font-weight:600}
      select,input{font:inherit;color:inherit;background:#fff;border:1px solid #cfd6e0;border-radius:8px;padding:7px 9px}
      select{display:block;width:100%;margin-top:4px} #custom{display:flex;gap:14px;margin-top:10px} input{width:68px;margin-left:4px}
      #error{color:#c30f43;font-weight:600;margin-top:8px}
      #go,#card:not(.ask) #stop{background:#e0144f;color:#fff}</style>
      <div id="card"><b id="title"></b><p id="text"></p><div id="pages" hidden><label>Số trang muốn quét<select id="range"></select></label><div id="custom" hidden><label>Từ trang<input id="from" type="number" min="1" max="100"></label><label>đến<input id="to" type="number" min="1" max="100"></label></div><div id="error" role="alert"></div></div><button id="go" hidden></button><button id="stop">Dừng</button><button id="open">Bảng điều khiển</button></div>`;
    part('title').textContent = title;
    part('stop').onclick = () => chrome.runtime.sendMessage({ type: 'stop', job });
    part('open').onclick = () => chrome.runtime.sendMessage({ type: 'dashboard' });
    document.documentElement.append(host);
  }
  function say(text) {
    if (box) part('text').textContent = text;
  }
  function plain(title) {
    part('card').className = '';
    part('title').textContent = title;
    part('go').hidden = true;
    part('pages').hidden = true;
  }

  // Ô chọn khoảng trang trong khung, bắt đầu từ khoảng đã chọn ở bảng điều khiển.
  function showPages({ from, to }) {
    const list = part('range');
    list.replaceChildren(new Option('Quét tất cả (tối đa 100 trang)', '1-100'));
    for (let p = 1; p < 100; p += 10) list.append(new Option(`Trang ${p}–${p + 9}`, `${p}-${p + 9}`));
    list.append(new Option('Tự nhập…', ''));
    const preset = `${from}-${to}`;
    list.value = [...list.options].some((o) => o.value === preset) ? preset : '';
    part('from').value = from;
    part('to').value = to;
    list.onchange = () => { part('custom').hidden = !!list.value; part('error').textContent = ''; };
    list.onchange();
    part('pages').hidden = false;
  }
  function readPages() {
    const [from, to] = (part('range').value ? part('range').value.split('-') : [part('from').value, part('to').value]).map(Number);
    const ok = Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= 100 && from <= to;
    part('error').textContent = ok ? '' : 'Nhập số trang từ 1 đến 100, trang đầu không lớn hơn trang cuối.';
    return ok ? { from, to } : null;
  }

  // Hỏi người dùng và đợi đến khi họ bấm nút trong khung.
  // pages {from, to}: cho chọn khoảng trang; trả về khoảng đã chọn.
  async function ask(question, text, button, pages) {
    const title = part('title').textContent;
    let answer = null;
    part('card').className = 'ask';
    part('title').textContent = question;
    say(text);
    if (pages) showPages(pages);
    Object.assign(part('go'), { textContent: button, hidden: false, onclick: () => { answer = pages ? readPages() : {}; } });
    await patchStatus({ waiting: true, message: `${question} (trong tab vừa mở), rồi bấm “${button}”.` });
    await waitFor(() => answer, Infinity, 400);
    await patchStatus({ waiting: false, message: 'Đang quét…' });
    plain(title);
    return answer;
  }

  async function patchStatus(patch) {
    const status = (await chrome.storage.local.get(statusKey))[statusKey];
    if (status?.state === 'running') await chrome.storage.local.set({ [statusKey]: { ...status, ...patch } });
  }
  async function finish(state, message) {
    await patchStatus({ state, message, waiting: false });
    say(message);
    part('stop').hidden = true;
  }

  // canContinue(): trang còn nguyên, có thể quét tiếp mà không phải tải lại.
  async function run({ job, key, title, scan, canContinue = () => false }) {
    statusKey = key;

    async function begin(options) {
      runId++;
      if (!box) buildBox(job, title);
      plain(title);
      part('stop').hidden = false;
      try {
        await scan(options);
      } catch (e) {
        if (e instanceof Stopped) return;
        console.error(`[${title}]`, e);
        await finish('error', e.message);
      }
    }

    chrome.storage.onChanged.addListener((c) => {
      if (!c[key] || c[key].newValue?.state === 'running' || !box) return;
      runId++;
      plain(title);
      say(c[key].newValue?.message || 'Đã dừng.');
      part('stop').hidden = true;
    });
    chrome.runtime.onMessage.addListener((msg, _, reply) => {
      if (msg.type !== 'continue' || msg.job !== job) return;
      const ok = canContinue();
      reply(ok);
      if (ok) begin({ fresh: msg.fresh });
    });

    const { run: mine } = (await chrome.runtime.sendMessage({ type: 'hello', job })) || {};
    if (mine) await begin({});
  }

  return { sleep, waitFor, say, ask, finish, run };
})();
