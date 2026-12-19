// Cầu nối an toàn giữa giao diện và tiến trình chính: chỉ phơi các hàm được liệt kê, không phơi ipcRenderer.
import { contextBridge, ipcRenderer } from 'electron';

const api = {
  getState: () => ipcRenderer.invoke('state:get'),
  saveConfig: (input: { tenantId: string; port?: number }) => ipcRenderer.invoke('config:save', input),
  openVexere: () => ipcRenderer.invoke('vexere:open'),
  diagnose: () => ipcRenderer.invoke('vexere:diagnose'),
  readCalendar: (date: string) => ipcRenderer.invoke('vexere:read', date),
  revokeSessions: () => ipcRenderer.invoke('sessions:revoke'),
  restartAgent: () => ipcRenderer.invoke('agent:restart'),
  exportLogs: () => ipcRenderer.invoke('logs:export'),
  openLogFolder: () => ipcRenderer.invoke('logs:open-folder'),
  setAutostart: (enabled: boolean) => ipcRenderer.invoke('autostart:set', enabled),
  onState: (cb: (s: unknown) => void) => {
    const listener = (_e: unknown, s: unknown) => cb(s);
    ipcRenderer.on('state:changed', listener);
    return () => ipcRenderer.removeListener('state:changed', listener);
  },
};

contextBridge.exposeInMainWorld('tmsBrowser', api);
