import type { StockSeries } from '../../lib/api'
import { NVDA_COLOR } from '../../lib/nvda'

/** Pill that shows the live NVDA price and toggles the stock line on a chart */
export function NvdaToggle({ on, onToggle, data, error }: {
  on: boolean
  onToggle: () => void
  data: StockSeries | null
  error: boolean
}) {
  const change = data ? ((data.price - data.previousClose) / data.previousClose) * 100 : null
  return (
    <button
      onClick={onToggle}
      disabled={error}
      title={error ? 'Stock price unavailable right now' : 'Show NVIDIA share price on the chart'}
      className={`flex items-center gap-1.5 px-3 py-1 text-xs rounded-lg border transition-colors disabled:opacity-40 ${
        on ? 'text-white' : 'bg-background border-transparent text-gray-400 hover:text-white'
      }`}
      style={on ? { borderColor: NVDA_COLOR, backgroundColor: 'rgba(118, 185, 0, 0.15)' } : undefined}
    >
      <span className="font-bold" style={{ color: NVDA_COLOR }}>NVDA</span>
      {data && (
        <>
          <span className="text-white">${data.price.toFixed(2)}</span>
          {change !== null && (
            <span className={change >= 0 ? 'text-success' : 'text-error'}>
              {change >= 0 ? '▲' : '▼'}{Math.abs(change).toFixed(1)}%
            </span>
          )}
        </>
      )}
    </button>
  )
}
