import type { ReactNode } from 'react'
import type { EndeavorCost } from '../../../shared/api-types'

const money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

/**
 * An endeavor's cost so far, for the side pane its card's cost figure opens (planning/agents.md,
 * What the UI shows): the total over this node and every node under it, then by agent, then by
 * task with the outcomes that explain a cost (submits until it passed, review rounds,
 * escalations). Each row's bar is its share of the total.
 *
 * @example
 * ```tsx
 * sidePane.show({ id: `cost:${id}`, title: 'Cost', content: <EndeavorStats cost={cost} /> })
 * ```
 */
export function EndeavorStats({ cost }: { cost: EndeavorCost }) {
  return (
    <div className="flex flex-col gap-5 px-4 py-3 text-sm">
      <p>
        <span className="text-lg font-semibold">{money.format(cost.totalUsd)}</span>
        <span className="text-text-muted">
          {' '}
          over {cost.runs} runs, {cost.nodesBelow > 0 ? `this node and the ${cost.nodesBelow} under it` : 'this node'}
        </span>
      </p>

      <Table
        heading="By agent"
        columns={['Agent', 'Runs', 'Turns', 'Cost']}
        rows={cost.byAgent.map((row) => ({ key: row.agent, cells: [row.agent, row.runs, row.turns], costUsd: row.costUsd }))}
        total={cost.totalUsd}
      />

      {cost.byTask.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="font-medium">By task</h3>
          <ul className="flex flex-col">
            {cost.byTask.map((row) => (
              <li key={row.id} className="flex flex-row items-start gap-3 border-t border-trim py-1.5 text-xs">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span>{row.label}</span>
                  <span className="text-text-muted">
                    {row.runs} runs · {row.submits} submit{row.submits === 1 ? '' : 's'} · {row.reviewRounds} review round{row.reviewRounds === 1 ? '' : 's'}
                    {row.escalations > 0 && <span className="text-warning"> · escalated {row.escalations === 1 ? 'once' : `${row.escalations} times`}</span>}
                  </span>
                </span>
                <CostCell usd={row.costUsd} total={cost.byTask.reduce((sum, task) => sum + task.costUsd, 0)} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-text-muted">No tasks yet: nothing here has been built.</p>
      )}
    </div>
  )
}

type Row = { key: string; cells: ReactNode[]; costUsd: number }

/** A small table whose last column is the cost, with a bar showing each row's share of `total`. */
function Table({ heading, columns, rows, total }: { heading: string; columns: string[]; rows: Row[]; total: number }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="font-medium">{heading}</h3>
      <table className="w-full text-xs">
        <thead className="text-text-muted">
          <tr className="text-left">
            {columns.map((column, i) => (
              <th key={column} className={`py-1 font-normal ${i === 0 ? 'w-full pr-3' : 'whitespace-nowrap px-2 text-right'}`}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-trim align-top">
              {row.cells.map((cell, i) => (
                <td key={i} className={`py-1.5 ${i === 0 ? 'w-full pr-3' : 'whitespace-nowrap px-2 text-right'}`}>
                  {cell}
                </td>
              ))}
              <td className="whitespace-nowrap py-1.5 pl-2 text-right">
                <CostCell usd={row.costUsd} total={total} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A cost, with a bar under it showing its share of `total`. */
function CostCell({ usd, total }: { usd: number; total: number }) {
  return (
    <span className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
      {money.format(usd)}
      <span className="h-1 w-16 rounded-full bg-hover-1">
        <span className="block h-1 rounded-full bg-primary" style={{ width: `${total ? Math.round((usd / total) * 100) : 0}%` }} />
      </span>
    </span>
  )
}
