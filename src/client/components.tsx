import { SUIT_SYMBOL } from '../shared/cards';
import type { Settings } from '../shared/protocol';

export function PCard({ code, w = 44, className = '', style }: { code?: string | 'back' | 'slot'; w?: number; className?: string; style?: React.CSSProperties }) {
  const st = { '--w': `${w}px`, ...style } as React.CSSProperties;
  if (!code || code === 'slot') return <div className={`pcard slot ${className}`} style={st} />;
  if (code === 'back') return <div className={`pcard back ${className}`} style={st} />;
  const r = code[0] === 'T' ? '10' : code[0];
  const s = code[1];
  const red = s === 'h' || s === 'd';
  return (
    <div className={`pcard ${red ? 'red' : ''} ${className}`} style={st}>
      <span className="r">{r}</span>
      <span className="s1">{SUIT_SYMBOL[s]}</span>
      <span className="s">{SUIT_SYMBOL[s]}</span>
    </div>
  );
}

export function Toast({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="toast fixed left-1/2 top-4 z-[100] -translate-x-1/2 rounded-xl border border-white/15 bg-[#1e293b] px-4 py-2 text-sm shadow-xl">
      {text}
    </div>
  );
}

export function RotateHint({ to }: { to: 'landscape' | 'portrait' }) {
  return (
    <div className="rotate-hint fixed inset-0 z-[200] flex-col items-center justify-center gap-4 bg-[#0a1420] text-center">
      <div className="text-6xl">{to === 'landscape' ? '📱↻' : '↺📱'}</div>
      <div className="text-lg font-bold">{to === 'landscape' ? '请将设备横屏使用' : '请将手机竖屏使用'}</div>
      <div className="text-sm opacity-60">{to === 'landscape' ? '主机是公共牌桌，横屏显示效果最佳' : '玩家端为竖屏设计'}</div>
    </div>
  );
}

export function OfflineBanner({ connected }: { connected: boolean }) {
  if (connected) return null;
  return (
    <div className="fixed left-1/2 top-2 z-[90] -translate-x-1/2 rounded-full bg-rose-600/90 px-4 py-1 text-xs font-semibold shadow">
      连接中断，正在重连…
    </div>
  );
}

function Seg<T extends string | number | boolean>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <span className="seg">
      {options.map(([v, label]) => (
        <button key={String(v)} type="button" className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </span>
  );
}

function NumField({ value, onChange, min = 1 }: { value: number; onChange: (v: number) => void; min?: number }) {
  return (
    <input
      className="field !w-28 !py-1.5 text-right tabular-nums"
      type="number"
      inputMode="numeric"
      min={min}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

const Row = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
  <div className="flex items-center justify-between gap-3 border-b border-dashed border-white/10 py-2 last:border-none">
    <div>
      <div className="text-sm">{label}</div>
      {hint && <div className="text-xs opacity-50">{hint}</div>}
    </div>
    {children}
  </div>
);

export function SettingsForm({ value, onChange }: { value: Settings; onChange: (s: Settings) => void }) {
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <div className="hpanel">
        <div className="mb-2 text-sm font-bold text-amber-300">基础 · 现金局</div>
        <Row label="买入筹码" hint={`= ${Math.round(value.buyIn / Math.max(1, value.bb))} 个大盲`}>
          <NumField value={value.buyIn} onChange={(v) => set('buyIn', v)} />
        </Row>
        <Row label="小盲">
          <NumField value={value.sb} onChange={(v) => set('sb', v)} />
        </Row>
        <Row label="大盲">
          <NumField value={value.bb} onChange={(v) => set('bb', v)} />
        </Row>
        <Row label="下注规则">
          <span className="text-sm opacity-70">无限注</span>
        </Row>
      </div>
      <div className="hpanel">
        <div className="mb-2 text-sm font-bold text-amber-300">节奏</div>
        <Row label="行动时间">
          <Seg
            value={value.actionTime}
            options={[
              [15, '15s'],
              [20, '20s'],
              [30, '30s'],
              [0, '不限'],
            ]}
            onChange={(v) => set('actionTime', v)}
          />
        </Row>
        <Row label="时间银行" hint="超时后启用，每手+2s">
          <Seg
            value={value.timeBank}
            options={[
              [0, '关'],
              [30, '30s'],
              [60, '60s'],
              [120, '120s'],
            ]}
            onChange={(v) => set('timeBank', v)}
          />
        </Row>
        <Row label="超时动作">
          <span className="text-sm opacity-70">能过则过，否则弃</span>
        </Row>
        <Row label="允许补码" hint="输光后可再次买入">
          <Seg
            value={value.allowRebuy}
            options={[
              [true, '开'],
              [false, '关'],
            ]}
            onChange={(v) => set('allowRebuy', v)}
          />
        </Row>
      </div>
      <div className="hpanel">
        <div className="mb-2 text-sm font-bold text-amber-300">辅助</div>
        <Row label="牌力提示" hint="玩家手机显示当前牌型">
          <Seg
            value={value.handHint}
            options={[
              [true, '开'],
              [false, '关'],
            ]}
            onChange={(v) => set('handHint', v)}
          />
        </Row>
        <Row label="全下胜率" hint="全下摊牌时大屏显示胜率">
          <Seg
            value={value.showEquity}
            options={[
              [true, '开'],
              [false, '关'],
            ]}
            onChange={(v) => set('showEquity', v)}
          />
        </Row>
        <Row label="摊牌">
          <span className="text-sm opacity-70">自动亮出所有手牌</span>
        </Row>
      </div>
    </div>
  );
}
