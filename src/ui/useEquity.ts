import { useEffect, useMemo, useRef, useState } from 'react'
import type { Card } from '../engine/cards.ts'
import type { EquityRequest } from '../engine/equity.ts'
import { deckFor } from '../engine/variants.ts'
import { type CompiledSpot, type Spot, compileSpot, usedCards } from '../state/spot.ts'
import { EquityPool, type EquityUpdate, type Job, type WorkerLike, defaultPoolSize } from '../worker/pool.ts'
import EquityWorker from '../worker/equity.worker.ts?worker'

export type Precision = 'fast' | 'standard' | 'fine'

/** 95% interval half-width targets in percentage points. */
export const PRECISION_HALF_WIDTH: Record<Precision, number> = { fast: 0.5, standard: 0.1, fine: 0.02 }
const Z95 = 1.959964

export type LiveJob = Pick<EquityUpdate, 'method' | 'progress'>

export interface EquityState {
  compiled: CompiledSpot
  status: 'idle' | 'running' | 'done' | 'error' | 'invalid'
  /** While running this stays the previous spot's answer until the current job has one of its own. */
  result?: EquityUpdate
  /** What the current job last reported; undefined until its first update. */
  live?: LiveJob
  error?: string
  /** Hero-perspective next-card equities by card, for flop and turn spots. */
  nextCards: Map<Card, number[] | undefined>
  nextStatus: 'idle' | 'running' | 'done' | 'error'
  nextTotal: number
  /** Largest standard error among the next-card numbers, 0 while all of them are exact. */
  nextStdErr: number
  /** Stop the current Monte Carlo run and keep what it has so far. Does nothing before its first update. */
  stop: () => void
  rerun: () => void
}

let sharedPool: EquityPool | undefined
function pool(): EquityPool {
  if (!sharedPool) {
    const size = defaultPoolSize(typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined)
    sharedPool = new EquityPool(() => new EquityWorker() as unknown as WorkerLike, size)
  }
  return sharedPool
}

const DEBOUNCE_MS = 140
const TIME_LIMIT_MS = 45_000

export function useEquity(spot: Spot, precision: Precision): EquityState {
  const compiled = useMemo(() => compileSpot(spot), [spot])
  const [runKey, setRunKey] = useState(0)
  const [status, setStatus] = useState<EquityState['status']>('idle')
  const [result, setResult] = useState<EquityUpdate>()
  const [live, setLive] = useState<LiveJob>()
  const [error, setError] = useState<string>()
  const [nextCards, setNextCards] = useState<Map<Card, number[] | undefined>>(new Map())
  const [nextStatus, setNextStatus] = useState<EquityState['nextStatus']>('idle')
  const [nextTotal, setNextTotal] = useState(0)
  const [nextStdErr, setNextStdErr] = useState(0)
  const jobs = useRef<{ main?: Job; next?: Job }>({})
  const stopJob = useRef<(() => void) | undefined>(undefined)

  const requestKey = compiled.request ? JSON.stringify(compiled.request) : ''

  useEffect(() => {
    const running = jobs.current
    running.main?.cancel()
    running.next?.cancel()
    setLive(undefined)
    const request = compiled.request
    if (!request) {
      setStatus('invalid')
      setResult(undefined)
      setNextCards(new Map())
      setNextStatus('idle')
      return
    }
    setStatus('running')
    setError(undefined)
    setNextCards(new Map())
    setNextStatus('idle')

    let latest: EquityUpdate | undefined
    const timer = setTimeout(() => {
      const targetStdErr = PRECISION_HALF_WIDTH[precision] / 100 / Z95
      running.main = pool().run(
        request,
        { targetStdErr, timeLimitMs: TIME_LIMIT_MS },
        {
          onUpdate: (r) => {
            setLive({ method: r.method, progress: r.progress })
            // Enumeration visits deals in deck order, so a partial exact total is skewed, not just imprecise.
            if (r.method === 'exact') return
            latest = r
            setResult(r)
          },
          onDone: (r) => {
            setResult(r)
            setStatus('done')
            startNextCards(request)
          },
          onError: (message) => {
            setError(message)
            setStatus('error')
            setResult(undefined)
          },
        },
      )
    }, DEBOUNCE_MS)

    const startNextCards = (req: EquityRequest) => {
      const boardLength = req.board?.length ?? 0
      if (boardLength !== 3 && boardLength !== 4) return
      const used = usedCards(spot)
      const cards = deckFor(req.variant).filter((c) => !used.has(c))
      setNextTotal(cards.length)
      setNextStdErr(0)
      setNextStatus('running')
      const collected = new Map<Card, number[] | undefined>()
      let worstStdErr = 0
      let flushTimer: ReturnType<typeof setTimeout> | undefined
      const flush = () => {
        flushTimer = undefined
        setNextCards(new Map(collected))
        setNextStdErr(worstStdErr)
      }
      running.next = pool().nextCards(req, cards, {
        onCard: (r) => {
          collected.set(r.card, r.equity)
          worstStdErr = Math.max(worstStdErr, r.stdErr)
          flushTimer ??= setTimeout(flush, 80)
        },
        onDone: () => {
          if (flushTimer) clearTimeout(flushTimer)
          flush()
          setNextStatus('done')
        },
        onError: () => setNextStatus('error'),
      })
    }

    stopJob.current = () => {
      if (!latest) return
      running.main?.cancel()
      setResult({ ...latest, done: true, progress: 1 })
      setStatus('done')
      startNextCards(request)
    }

    return () => {
      stopJob.current = undefined
      clearTimeout(timer)
      running.main?.cancel()
      running.next?.cancel()
    }
    // requestKey captures every input that changes the calculation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, precision, runKey])

  return {
    compiled,
    status,
    result,
    live,
    error,
    nextCards,
    nextStatus,
    nextTotal,
    nextStdErr,
    stop: () => {
      if (status === 'running') stopJob.current?.()
    },
    rerun: () => setRunKey((k) => k + 1),
  }
}
