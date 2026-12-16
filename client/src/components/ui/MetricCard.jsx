import * as React from 'react';
import { cn } from '../../lib/utils.js';

const VIEW_WIDTH = 1000;
const TOP = 6;

const DAY_FORMAT = {
  weekday: 'short',
  month: 'short',
  day: 'numeric'
};

function RollingNumber({ text, still }) {
  const characters = text.split('');

  return (
    <span aria-hidden="true" className="inline-flex tabular-nums">
      {characters.map((character, index) => {
        const key = characters.length - index;
        if (!/[0-9]/.test(character)) {
          return (
            <span className="inline-block" key={`${key}${character}`}>
              {character}
            </span>
          );
        }
        return (
          <span className="relative inline-block h-[1em] overflow-hidden" key={key}>
            <span className="invisible">0</span>
            <span
              className={cn(
                'absolute inset-x-0 top-0 flex flex-col',
                !still &&
                  'transition-transform duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none'
              )}
              data-digit={character}
              style={{ transform: `translateY(-${Number(character)}em)` }}
            >
              {Array.from({ length: 10 }, (_, digit) => (
                <span className="h-[1em]" key={digit}>
                  {digit}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/**
 * Adapted from 21st.dev (@tinkerers-labs/mischief-metric-card, id 49684)
 * Compact Obsidian-styled metric block with pointer-scrubbable trendline.
 */
export function MetricCard({
  label,
  data = [],
  value,
  subtitle,
  format,
  dateFormat = DAY_FORMAT,
  locale = 'en-US',
  color = '#8b9cf7',
  chartHeight = 40,
  className,
  icon: Icon,
  ...rootProps
}) {
  const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [active, setActive] = React.useState(null);

  const numbers = React.useMemo(() => new Intl.NumberFormat(locale, format), [format, locale]);
  const dates = React.useMemo(
    () => new Intl.DateTimeFormat(locale, { ...dateFormat, timeZone: 'UTC' }),
    [dateFormat, locale]
  );

  const total = value ?? data.reduce((sum, point) => sum + point.value, 0);
  const point = active === null ? undefined : data[active];
  const scrubbing = point !== undefined;
  const headline = scrubbing ? point.value : total;

  const values = data.map((entry) => entry.value);
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const span = max - min || 1;
  const x = (index) => (data.length > 1 ? (index / (data.length - 1)) * VIEW_WIDTH : VIEW_WIDTH / 2);
  const y = (amount) => TOP + ((max - amount) / span) * (chartHeight - TOP - 2);
  const xPercent = (index) => (x(index) / VIEW_WIDTH) * 100;

  const line = data
    .map(
      (entry, index) =>
        `${index === 0 ? 'M' : 'L'}${x(index).toFixed(2)} ${y(entry.value).toFixed(2)}`
    )
    .join(' ');
  const fill = data.length > 1 ? `${line} L${VIEW_WIDTH} ${y(0)} L0 ${y(0)} Z` : '';

  const last = data.length - 1;
  const reading = active ?? last;

  function scrubTo(clientX, element) {
    if (!data.length) return;
    const rect = element.getBoundingClientRect();
    const ratio = rect.width ? (clientX - rect.left) / rect.width : 1;
    setActive(Math.round(Math.min(Math.max(ratio, 0), 1) * last));
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      setActive(null);
      return;
    }
    const steps = {
      ArrowLeft: reading - 1,
      ArrowDown: reading - 1,
      ArrowRight: reading + 1,
      ArrowUp: reading + 1,
      Home: 0,
      End: last
    };
    const next = steps[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(Math.max(next, 0), last));
  }

  const dayText = (index) => {
    const entry = data[index];
    return entry ? dates.format(new Date(entry.date)) : '';
  };

  return (
    <div
      aria-labelledby={`${id}-label`}
      data-slot="metric-card"
      data-animate="card"
      role="group"
      className={cn(
        'w-full min-w-0 rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--border)]',
        className
      )}
      {...rootProps}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]" id={`${id}-label`}>
          {label}
        </p>
        {Icon && <Icon className="h-3.5 w-3.5 text-[var(--text-muted)]" />}
      </div>

      <p
        className="mt-1.5 text-2xl leading-none font-semibold tracking-tight text-[var(--text-primary)]"
        data-slot="metric-card-value"
      >
        <RollingNumber still={scrubbing} text={numbers.format(headline)} />
        <span className="sr-only">{numbers.format(total)}</span>
      </p>

      <div className="mt-1.5 min-h-4 text-[11px] text-[var(--text-muted)]">
        {scrubbing ? (
          <span className="text-[var(--accent)]">{dayText(active ?? 0)}</span>
        ) : (
          <span>{subtitle}</span>
        )}
      </div>

      {data.length > 1 && (
        <div className="relative mt-2.5" style={{ height: chartHeight }}>
          <svg
            aria-hidden="true"
            className="block size-full overflow-visible"
            preserveAspectRatio="none"
            viewBox={`0 0 ${VIEW_WIDTH} ${chartHeight}`}
          >
            <defs>
              <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.18 }} />
                <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
              </linearGradient>
            </defs>
            <line
              stroke="var(--border-subtle)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
              x1="0"
              x2={VIEW_WIDTH}
              y1={y(0)}
              y2={y(0)}
            />
            {fill ? <path d={fill} fill={`url(#${id}-fill)`} /> : null}
            {line ? (
              <path
                d={line}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.75"
                style={{ stroke: color }}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>

          {point ? (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 w-px bg-[var(--border)]"
                style={{ left: `${xPercent(active ?? 0)}%` }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute size-2 -translate-1/2 rounded-full ring-2 ring-[var(--surface)]"
                style={{
                  background: color,
                  left: `${xPercent(active ?? 0)}%`,
                  top: y(point.value)
                }}
              />
            </>
          ) : null}

          <div
            aria-label={`${label} trend`}
            aria-valuemax={last}
            aria-valuemin={0}
            aria-valuenow={reading}
            aria-valuetext={`${dayText(reading)}: ${numbers.format(data[reading]?.value ?? 0)}`}
            className="absolute inset-0 cursor-crosshair touch-pan-y rounded-sm focus-visible:ring-1 focus-visible:ring-[var(--accent)] focus-visible:outline-none"
            onBlur={() => setActive(null)}
            onFocus={() => setActive(last)}
            onKeyDown={handleKeyDown}
            onPointerDown={(e) => scrubTo(e.clientX, e.currentTarget)}
            onPointerLeave={() => setActive(null)}
            onPointerMove={(e) => scrubTo(e.clientX, e.currentTarget)}
            onPointerUp={(e) => {
              if (e.pointerType !== 'mouse') setActive(null);
            }}
            role="slider"
            tabIndex={0}
          />
        </div>
      )}
    </div>
  );
}
