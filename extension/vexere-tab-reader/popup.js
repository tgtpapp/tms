// Popup đăng nhập / đăng xuất tiện ích. Logic đăng nhập nằm trong queue.js.
import { CONFIG } from './config.js';
import { getLastLog, getSession, signIn, signOut } from './queue.js';

const $ = (id) => document.getElementById(id);

function say(text, ok = false) {
  const m = $('msg');
  m.textContent = text;
  m.className = ok ? 'ok' : 'err';
}

async function render() {
  const s = await getSession();
  $('login').hidden = !!s;
  $('in').hidden = !s;
  if (s) $('who').textContent = `Đã đăng nhập: ${s.account}. Tiện ích đang nghe lệnh khi Chrome mở.`;
  const flag = await chrome.storage.local.get('aiReadRealtimeEnabled');
  $('aiReadToggle').checked = flag.aiReadRealtimeEnabled === true;
  $('aiReadToggle').disabled = !s;
  const last = await getLastLog();
  $('log').hidden = !last;
  if (last) $('log').textContent = `Gần nhất: ${last.text}`;
}

$('tenant').value = CONFIG.tenantCode;

$('go').addEventListener('click', async () => {
  const btn = $('go');
  btn.disabled = true;
  say('Đang đăng nhập…');
  try {
    await signIn($('tenant').value, $('account').value, $('pw').value);
    $('pw').value = '';
    say('Đăng nhập thành công.', true);
  } catch (e) {
    say(e instanceof Error ? e.message : 'Không đăng nhập được.');
  } finally {
    btn.disabled = false;
    await render();
  }
});

$('aiReadToggle').addEventListener('change', async () => {
  await chrome.storage.local.set({ aiReadRealtimeEnabled: $('aiReadToggle').checked });
  say($('aiReadToggle').checked ? 'Đã bật AI đọc VeXeRe realtime.' : 'Đã tắt AI đọc VeXeRe realtime.', true);
});

$('out').addEventListener('click', async () => {
  await signOut();
  say('Đã đăng xuất.', true);
  await render();
});

$('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('go').click(); });

void render();
