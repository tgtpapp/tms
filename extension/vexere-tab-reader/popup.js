// Popup đăng nhập / đăng xuất tiện ích. Logic đăng nhập nằm trong queue.js.
import { CONFIG } from './config.js';
import { getAutoLastLog, getLastLog, getSession, signIn, signOut } from './queue.js';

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
  const [last, auto] = await Promise.all([getLastLog(), getAutoLastLog()]);
  $('log').hidden = !last && !auto;
  $('log').textContent = [auto && `Tự động: ${auto.text}`, last && `Thủ công/hàng đợi: ${last.text}`].filter(Boolean).join(' | ');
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

$('out').addEventListener('click', async () => {
  await signOut();
  say('Đã đăng xuất.', true);
  await render();
});

$('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('go').click(); });

void render();
