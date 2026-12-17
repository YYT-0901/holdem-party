import { useEffect, useState } from 'react';
import { createRoom, joinRoom, loadName, loadSettings, loadUseHost, saveName, saveSettings, saveUseHost, type Session } from './util';
import { PCard, SettingsForm } from './components';
import { sanitizeSettings } from '../shared/protocol';

export function Home({ onCreate, onJoin, notice }: { onCreate: () => void; onJoin: () => void; notice: string | null }) {
  return (
    <div className="app-dark flex min-h-full flex-col items-center px-6 pb-10 pt-16">
      <div className="flex flex-col items-center gap-2">
        <div className="flex">
          <PCard code="As" w={58} className="rot-l" />
          <PCard code="Kh" w={58} className="rot-r" />
        </div>
        <div className="mt-3 text-3xl font-black tracking-wider">
          HOLD'EM <span className="text-amber-300">PARTY</span>
        </div>
        <div className="text-sm opacity-60">面对面的德州扑克 · 一块大屏 + 每人一部手机</div>
      </div>
      {notice && <div className="mt-8 rounded-xl border border-amber-300/40 bg-amber-300/10 px-4 py-2 text-sm text-amber-200">{notice}</div>}
      <div className="flex-1" />
      <div className="w-full max-w-sm space-y-3">
        <button className="bigbtn gold !h-16 flex-col leading-tight" onClick={onCreate}>
          创建房间
          <span className="text-xs font-semibold opacity-70">可选：本设备当牌桌大屏，或自己也下场当房主</span>
        </button>
        <button className="bigbtn ghost !h-16 flex-col leading-tight" onClick={onJoin}>
          加入房间
          <span className="text-xs font-semibold opacity-60">作为玩家（竖屏）</span>
        </button>
      </div>
      <div className="mt-5 text-center text-xs opacity-50">有大屏更有氛围；没有也能玩（关闭“启用主机”） · 2–10 名玩家</div>
    </div>
  );
}

export function HostSetup({ onBack, onCreated }: { onBack: () => void; onCreated: (s: Session) => void }) {
  const [settings, setSettings] = useState(loadSettings);
  const [useHost, setUseHost] = useState(loadUseHost);
  const [name, setName] = useState(loadName);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const canSubmit = useHost || name.trim().length > 0;
  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setErr('');
    try {
      const clean = sanitizeSettings(settings);
      saveSettings(clean);
      saveUseHost(useHost);
      if (useHost) {
        const r = await createRoom(clean);
        onCreated({ role: 'host', code: r.code, token: r.hostToken });
      } else {
        const n = name.trim();
        saveName(n);
        const r = await createRoom(clean, { hostless: true, name: n });
        onCreated({ role: 'player', code: r.code, token: r.token!, playerId: r.playerId, name: n });
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="app-dark min-h-full px-5 py-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <button className="text-sm opacity-70" onClick={onBack}>
            ‹ 返回
          </button>
          <div className="text-right text-xs opacity-60">{useHost ? '本设备将作为牌桌主机 · 不参与游戏' : '无主机模式 · 本设备作为玩家并担任房主'}</div>
        </div>
        <div className="text-2xl font-bold">牌局设置</div>
        <SettingsForm value={settings} onChange={setSettings} />
        {err && <div className="text-sm text-rose-300">{err}</div>}
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="hpanel flex flex-col gap-3 md:max-w-md">
            <div className="flex cursor-pointer select-none items-center gap-3" onClick={() => setUseHost((v) => !v)}>
              <button
                type="button"
                role="switch"
                aria-checked={useHost}
                className={`relative h-7 w-12 flex-none rounded-full transition ${useHost ? 'bg-amber-400' : 'bg-white/20'}`}
              >
                <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${useHost ? 'left-[22px]' : 'left-0.5'}`} />
              </button>
              <span>
                <span className="block text-sm font-bold">启用主机（牌桌大屏）</span>
                <span className="block text-xs opacity-60">
                  {useHost ? '本设备横屏显示公共牌与所有人状态，不参与游戏' : '不用大屏：本设备也下场打牌，并作为房主控制开局、下一手、暂停与结算'}
                </span>
              </span>
            </div>
            {!useHost && (
              <div>
                <div className="mb-1.5 text-xs opacity-60">你的昵称</div>
                <input className="field" maxLength={12} value={name} placeholder="例如：小帅" onChange={(e) => setName(e.target.value)} />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <button className="bigbtn ghost !w-32" onClick={onBack}>
              取消
            </button>
            <button className={`bigbtn !w-48 ${canSubmit ? 'gold' : 'disabled-btn'}`} disabled={busy || !canSubmit} onClick={submit}>
              {busy ? '创建中…' : '创建房间'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function JoinScreen({ initialCode, onBack, onJoined }: { initialCode: string; onBack: () => void; onJoined: (s: Session) => void }) {
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => setCode(initialCode), [initialCode]);
  const valid = name.trim().length > 0 && /^\d{6}$/.test(code);
  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    setErr('');
    try {
      const n = name.trim();
      saveName(n);
      const r = await joinRoom(code, n);
      onJoined({ role: 'player', code, token: r.token, playerId: r.playerId, name: n });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="app-dark flex min-h-full flex-col px-6 pb-8 pt-6">
      <button className="self-start text-sm opacity-70" onClick={onBack}>
        ‹ 返回
      </button>
      <div className="mt-4 text-2xl font-bold">加入房间</div>
      <label className="mb-2 mt-6 text-xs opacity-60">你的昵称</label>
      <input className="field" maxLength={12} value={name} placeholder="例如：小美" onChange={(e) => setName(e.target.value)} />
      <div className="mt-1 text-xs opacity-40">最多 12 个字符，将显示在牌桌大屏上</div>
      <label className="mb-2 mt-6 text-xs opacity-60">房间码</label>
      <input
        className="field text-center text-3xl font-black tracking-[0.4em]"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        value={code}
        placeholder="------"
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
      <div className="mt-2 text-xs opacity-50">也可以用手机相机扫描大屏上的二维码直接进入</div>
      {err && <div className="mt-4 text-sm text-rose-300">{err}</div>}
      <div className="flex-1" />
      <button className={`bigbtn mt-6 ${valid ? 'gold' : 'disabled-btn'}`} disabled={!valid || busy} onClick={submit}>
        {busy ? '加入中…' : '加入'}
      </button>
    </div>
  );
}
