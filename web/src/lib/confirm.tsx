import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Modal } from '../components/Modal';

type DialogProps = {
  title: string;
  message: string;
  kind: 'confirm' | 'prompt';
  initialValue?: string;
  onResolve: (value: boolean | string | null) => void;
};

function AppDialog({ title, message, kind, initialValue = '', onResolve }: DialogProps) {
  const [value, setValue] = useState(initialValue);
  const [done, setDone] = useState(false);
  const finish = (result: boolean | string | null) => {
    if (done) return;
    setDone(true);
    onResolve(result);
  };
  return (
    <Modal title={title} onClose={() => finish(kind === 'confirm' ? false : null)} cls="tms-confirm-modal">
      <div className="form">
        <p style={{ whiteSpace: 'pre-line', margin: '0 0 16px' }}>{message}</p>
        {kind === 'prompt' && <label>Lý do
          <textarea autoFocus value={value} onChange={(e) => setValue(e.target.value)} rows={3} />
        </label>}
        <div className="actions" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={() => finish(kind === 'confirm' ? false : null)}>Hủy</button>
          <button type="button" className="btn primary" onClick={() => finish(kind === 'confirm' ? true : value)}>Xác nhận</button>
        </div>
      </div>
    </Modal>
  );
}

function openAppDialog(props: Omit<DialogProps, 'onResolve'>): Promise<boolean | string | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    host.dataset.tmsDialog = 'true';
    document.body.appendChild(host);
    const root = createRoot(host);
    const cleanup = (value: boolean | string | null) => {
      resolve(value);
      queueMicrotask(() => { root.unmount(); host.remove(); });
    };
    root.render(<AppDialog {...props} onResolve={cleanup} />);
  });
}

/** Xác nhận bằng popup thống nhất của TMS, không dùng hộp thoại trình duyệt/Chrome. */
export async function confirmInApp(message: string, title = 'Xác nhận thao tác'): Promise<boolean> {
  return (await openAppDialog({ title, message, kind: 'confirm' })) === true;
}

/** Nhập lý do bằng popup thống nhất của TMS. Trả null khi người dùng hủy. */
export async function promptInApp(message: string, initialValue = '', title = 'Nhập thông tin'): Promise<string | null> {
  const result = await openAppDialog({ title, message, kind: 'prompt', initialValue });
  return typeof result === 'string' ? result : null;
}
