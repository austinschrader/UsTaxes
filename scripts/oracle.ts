/**
 * Oracle runner — computes a full federal return for one persona and dumps
 * every form's line values as JSON on stdout.
 *
 * Part of the intent-os oracle bench (see intent-os
 * docs/planning/ORACLE_HARNESS.md): a neutral persona spec is adapted into
 * the `Information` shape this repo defines, this script runs the year's
 * pure `create1040`, and the caller translates the emitted lines into a
 * FiledReturnLines-shaped answer key. This file lives on the local
 * `oracle-harness` branch of the ustaxes clone; it drives the ustaxes
 * engine and never reimplements it.
 *
 * Usage:
 *   npx ts-node -r tsconfig-paths/register scripts/oracle.ts \
 *       <persona.info.json> <year 2020-2025> > out.oracle.json
 *
 * Input: an `Information<string>` JSON (dates as ISO strings — the same
 * serialization the app's save files use). Output shape:
 *   { ustaxes_commit, year, status: "ok"|"refused",
 *     errors: [...], forms: { f1040: { "1": 85000, ... }, ... } }
 *
 * A "refused" run (their validator returned Left) is a finding, not a
 * failure: the persona is reported with the errors and exit code 0 so the
 * bench can log it.
 */
import { readFileSync } from 'fs'
import { execSync } from 'child_process'

import { Information, Asset } from 'ustaxes/core/data'
import { isLeft } from 'ustaxes/core/util'
import Form from 'ustaxes/core/irsForms/Form'
import { stringToDateInfo } from 'ustaxes/redux/data'

import { create1040 as create1040For2020 } from 'ustaxes/forms/Y2020/irsForms/Main'
import { create1040 as create1040For2021 } from 'ustaxes/forms/Y2021/irsForms/Main'
import { create1040 as create1040For2022 } from 'ustaxes/forms/Y2022/irsForms/Main'
import { create1040 as create1040For2023 } from 'ustaxes/forms/Y2023/irsForms/Main'
import { create1040 as create1040For2024 } from 'ustaxes/forms/Y2024/irsForms/Main'
import { create1040 as create1040For2025 } from 'ustaxes/forms/Y2025/irsForms/Main'

const creators: Record<
  string,
  (info: Information, assets: Asset<Date>[]) => unknown
> = {
  '2020': create1040For2020,
  '2021': create1040For2021,
  '2022': create1040For2022,
  '2023': create1040For2023,
  '2024': create1040For2024,
  '2025': create1040For2025
}

const [, , personaPath, year] = process.argv
if (!personaPath || !(year in creators)) {
  process.stderr.write(
    'usage: oracle.ts <persona.info.json> <year 2020-2025>\n'
  )
  process.exit(2)
}

// Line methods are zero-arg methods named like l1, l8b, l16a. Walk the
// prototype chain so methods inherited from base classes are included.
const LINE_RE = /^l(\d+[a-z]{0,2})$/

// Zero-arg = callable with no arguments. The clone compiles to ES5 under
// ts-node, where a defaulted parameter (F6251 l4..l9's `additionalAmount = 0`)
// counts toward Function.length and lowers to `if (x === void 0)`. Counting
// those as args silently dropped 6251 lines 4-9 (intent-os C-7).
const callableBare = (fn: (...a: unknown[]) => unknown): boolean => {
  if (fn.length === 0) return true
  const src = Function.prototype.toString.call(fn)
  const params = /^[^(]*\(([^)]*)\)/.exec(src)?.[1] ?? ''
  return params
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .every((p) => src.includes(`${p} === void 0`) || p.includes('='))
}

const extractLines = (
  form: Form,
  columns: Record<string, Array<number | null>> = {}
): Record<string, number | string | boolean> => {
  const lines: Record<string, number | string | boolean> = {}
  const names = new Set<string>()
  let proto = Object.getPrototypeOf(form) as object | null
  while (proto !== null && proto !== Object.prototype) {
    Object.getOwnPropertyNames(proto).forEach((n) => names.add(n))
    proto = Object.getPrototypeOf(proto)
  }
  // Arrow-function line methods are instance properties, not prototype ones.
  Object.getOwnPropertyNames(form).forEach((n) => names.add(n))

  // Some forms compute a whole Part in one method returning {l16a, l17, ...}
  // (Schedule 8812 part2a/part2b, F6251 part3) — the PDF filler prints those
  // keys, so they are lines. A directly-named line method wins on collision.
  const partLines: Record<string, number | boolean> = {}
  Array.from(names)
    .sort()
    .forEach((name) => {
      if (!/^part\w+$/.test(name)) return
      const member = (form as unknown as Record<string, unknown>)[name]
      if (typeof member !== 'function' || !callableBare(member as never)) return
      try {
        const v = (member as () => unknown).call(form)
        if (v === null || typeof v !== 'object' || Array.isArray(v)) return
        Object.entries(v as Record<string, unknown>).forEach(([k, x]) => {
          const m = LINE_RE.exec(k)
          if (m === null) return
          if (typeof x === 'number' && Number.isFinite(x)) {
            partLines[m[1]] = Math.round(x * 100) / 100
          } else if (typeof x === 'boolean') {
            partLines[m[1]] = x
          }
        })
      } catch {
        // same rule as line methods: a throwing Part asserts nothing
      }
    })
  Object.assign(lines, partLines)

  Array.from(names)
    .sort()
    .forEach((name) => {
      const m = LINE_RE.exec(name)
      if (m === null) return
      const member = (form as unknown as Record<string, unknown>)[name]
      if (typeof member !== 'function' || !callableBare(member as never)) return
      try {
        const v = (member as () => unknown).call(form)
        if (typeof v === 'number' && Number.isFinite(v)) {
          // Dollars, rounded to cents — grading happens at whole dollars
          // on the intent-os side; keep precision here.
          lines[m[1]] = Math.round(v * 100) / 100
        } else if (typeof v === 'string' && v !== '') {
          lines[m[1]] = v
        } else if (typeof v === 'boolean') {
          lines[m[1]] = v
        }
        else if (
          Array.isArray(v) &&
          v.length > 0 &&
          v.every((x) => x === undefined || (typeof x === 'number' && Number.isFinite(x)))
        ) {
          // A MatrixRow (Schedule E Part I: one cell per property column,
          // undefined = an unused column). Emitted as its own per-column
          // record, never folded here: the caller decides what a column
          // sum means (intent-os 10-13, BACKLOG_RENTAL_LOSSES ring 0).
          columns[m[1]] = (v as Array<number | undefined>).map((x) =>
            x === undefined ? null : Math.round(x * 100) / 100
          )
        }
        // undefined / objects are asserted by other lines; skip rather
        // than guess.
      } catch {
        // A line whose inputs this persona lacks may throw; that line
        // simply is not asserted by the oracle.
      }
    })
  return lines
}

const raw = JSON.parse(readFileSync(personaPath, 'utf8')) as Information<string>
const info = stringToDateInfo(raw)

let commit = 'unknown'
try {
  commit = execSync('git rev-parse HEAD', { cwd: __dirname })
    .toString()
    .trim()
} catch {
  /* leave unknown */
}

const result = creators[year](info, []) as
  | { _tag: 'left'; left: unknown[] }
  | { _tag: 'right'; right: [Form, Form[]] }

if (isLeft(result as never)) {
  const errors = (result as { left: unknown[] }).left
  process.stdout.write(
    JSON.stringify(
      { ustaxes_commit: commit, year, status: 'refused', errors, forms: {} },
      null,
      1
    )
  )
  process.exit(0)
}

const [f1040, schedules] = (result as { right: [Form, Form[]] }).right
const allForms = [f1040, ...schedules.filter((f) => f !== f1040)]

const forms: Record<string, Record<string, number | string | boolean>> = {}
const columns: Record<string, Record<string, Array<number | null>>> = {}
allForms.forEach((f) => {
  const cols: Record<string, Array<number | null>> = {}
  const lines = extractLines(f, cols)
  // Schedule E Part I lines 5-18 have no per-line methods: allExpenses()
  // returns one MatrixRow per line, in the printed order (the form's own
  // PDF fill spreads l3, l4, ...allExpenses(), l19 — advertising = 5 ...
  // depreciation = 18). Label them so the rows grade (intent-os 10-13).
  const se = f as unknown as { allExpenses?: () => Array<Array<number | undefined>> }
  if (f.tag === 'f1040se' && typeof se.allExpenses === 'function') {
    try {
      se.allExpenses().forEach((row, i) => {
        const ln = String(5 + i)
        if (cols[ln] === undefined)
          cols[ln] = row.map((x) =>
            x === undefined ? null : Math.round(x * 100) / 100
          )
      })
    } catch {
      // asserts nothing, like a throwing line method
    }
  }
  if (Object.keys(lines).length > 0) forms[f.tag] = lines
  if (Object.keys(cols).length > 0) columns[f.tag] = cols
})

process.stdout.write(
  JSON.stringify(
    { ustaxes_commit: commit, year, status: 'ok', errors: [], forms, columns },
    null,
    1
  )
)
