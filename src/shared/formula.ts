import { dateValueParts, fieldDateParts, isTimestampField, timestampParts } from './dateValues.ts'
import { dayOf, localToday } from './relativeDates.ts'
import type { Field, RecordRow, SelectChoice, Table } from './types'

/**
 * Safe, zero-dependency Airtable/Feishu-style formula parser and evaluator.
 *
 * Syntax:
 *   - Field references: `{Field Name}` (exact match, then case-insensitive), with
 *     a `}` or `\` in the name written `\}` or `\\`
 *   - Literals: numbers (`42`, `3.14`), strings (`"hi"`, `'hi'`), booleans (`true`/`false`)
 *   - Operators: `+`, `-`, `*`, `/`, `%`, `&` (string concat),
 *     `=`, `==`, `!=`, `<>`, `<`, `<=`, `>`, `>=`, `&&`, `||`, `!`
 *   - Functions (case-insensitive):
 *     Logic: IF, IFS, SWITCH, AND, OR, NOT, ISBLANK, BLANK, COALESCE, IFERROR, ERROR
 *     Math:  SUM, AVERAGE/AVG, MIN, MAX, ROUND, ROUNDUP, ROUNDDOWN, FLOOR,
 *            CEILING/CEIL, ABS, MOD, POWER/POW, SQRT, INT, VALUE, COUNT
 *     Text:  CONCAT/CONCATENATE, LEN, LOWER, UPPER, TRIM, LEFT, RIGHT, MID,
 *            FIND, SEARCH, CONTAINS, STARTSWITH, ENDSWITH, SUBSTITUTE, REPLACE,
 *            REPT, TEXT
 *     Date:  TODAY, NOW, YEAR, MONTH, DAY, WEEKDAY, DATEADD, DATETIME_DIFF/DATEDIF,
 *            DAYS, DATESTART, DATEEND
 */

export type FormulaValue = number | string | boolean | undefined

const FORMULA_ERRORS = new Set([
  '#SYNTAX!',
  '#FIELD!',
  '#CYCLE!',
  '#DIV/0!',
  '#VALUE!',
  '#NAME?',
  '#ERROR!'
])

export function isFormulaError(value: unknown): value is string {
  return typeof value === 'string' && (FORMULA_ERRORS.has(value) || value.startsWith('#ERROR:'))
}

// --- Lexer ------------------------------------------------------------------

type TokenKind =
  | 'number'
  | 'string'
  | 'ident'
  | 'field'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'eof'

interface Token {
  kind: TokenKind
  value: string
  pos: number
  /** Where a field reference ends. Only set on those. */
  end?: number
}

const TWO_CHAR_OPS = new Set(['<=', '>=', '!=', '<>', '==', '&&', '||'])
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '&', '=', '<', '>', '!'])

function tokenize(source: string): { tokens: Token[]; error?: string } {
  const tokens: Token[] = []
  let i = 0
  const len = source.length

  while (i < len) {
    const ch = source[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: ch, pos: i++ })
      continue
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ch, pos: i++ })
      continue
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', value: ch, pos: i++ })
      continue
    }
    if (ch === '{') {
      const start = i
      i++
      let name = ''
      let closed = false
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          name += source[i + 1]
          i += 2
          continue
        }
        if (source[i] === '}') {
          i++
          closed = true
          break
        }
        name += source[i++]
      }
      if (!closed) return { tokens, error: 'Unclosed field reference' }
      const trimmed = name.trim()
      if (!trimmed) return { tokens, error: 'Empty field reference' }
      tokens.push({ kind: 'field', value: trimmed, pos: start, end: i })
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      const start = i++
      let text = ''
      let closed = false
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          const esc = source[i + 1]
          text +=
            esc === 'n' ? '\n' : esc === 't' ? '\t' : esc === 'r' ? '\r' : esc
          i += 2
          continue
        }
        if (source[i] === quote) {
          i++
          closed = true
          break
        }
        text += source[i++]
      }
      if (!closed) return { tokens, error: 'Unclosed string literal' }
      tokens.push({ kind: 'string', value: text, pos: start })
      continue
    }
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < len && /[0-9]/.test(source[i + 1]))) {
      const start = i
      let hasDot = ch === '.'
      i++
      while (i < len) {
        const next = source[i]
        if (/[0-9]/.test(next)) {
          i++
        } else if (next === '.' && !hasDot) {
          hasDot = true
          i++
        } else {
          break
        }
      }
      tokens.push({ kind: 'number', value: source.slice(start, i), pos: start })
      continue
    }
    const two = source.slice(i, i + 2)
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ kind: 'op', value: two, pos: i })
      i += 2
      continue
    }
    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ kind: 'op', value: ch, pos: i++ })
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i++
      while (i < len && /[A-Za-z0-9_]/.test(source[i])) i++
      tokens.push({ kind: 'ident', value: source.slice(start, i), pos: start })
      continue
    }
    return { tokens, error: `Unexpected character "${ch}"` }
  }

  tokens.push({ kind: 'eof', value: '', pos: len })
  return { tokens }
}

// --- AST & Parser -----------------------------------------------------------

export type Expr =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'field'; name: string }
  | { kind: 'unary'; op: string; arg: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'call'; name: string; args: Expr[] }

class Parser {
  private pos = 0
  private readonly tokens: Token[]

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  private peek(): Token {
    return this.tokens[this.pos]
  }

  private next(): Token {
    return this.tokens[this.pos++]
  }

  private matchOp(...ops: string[]): string | null {
    const tok = this.peek()
    if (tok.kind === 'op' && ops.includes(tok.value)) {
      this.pos++
      return tok.value
    }
    return null
  }

  parse(): Expr {
    const expr = this.parseOr()
    if (this.peek().kind !== 'eof') {
      throw new Error(`Unexpected "${this.peek().value}"`)
    }
    return expr
  }

  private parseOr(): Expr {
    let left = this.parseAnd()
    while (this.matchOp('||')) {
      left = { kind: 'binary', op: '||', left, right: this.parseAnd() }
    }
    return left
  }

  private parseAnd(): Expr {
    let left = this.parseComparison()
    while (this.matchOp('&&')) {
      left = { kind: 'binary', op: '&&', left, right: this.parseComparison() }
    }
    return left
  }

  private parseComparison(): Expr {
    let left = this.parseConcat()
    let op: string | null
    while ((op = this.matchOp('=', '==', '!=', '<>', '<', '<=', '>', '>='))) {
      left = { kind: 'binary', op, left, right: this.parseConcat() }
    }
    return left
  }

  private parseConcat(): Expr {
    let left = this.parseAdditive()
    while (this.matchOp('&')) {
      left = { kind: 'binary', op: '&', left, right: this.parseAdditive() }
    }
    return left
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative()
    let op: string | null
    while ((op = this.matchOp('+', '-'))) {
      left = { kind: 'binary', op, left, right: this.parseMultiplicative() }
    }
    return left
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary()
    let op: string | null
    while ((op = this.matchOp('*', '/', '%'))) {
      left = { kind: 'binary', op, left, right: this.parseUnary() }
    }
    return left
  }

  private parseUnary(): Expr {
    const op = this.matchOp('-', '+', '!')
    if (op) return { kind: 'unary', op, arg: this.parseUnary() }
    return this.parsePrimary()
  }

  private parsePrimary(): Expr {
    const tok = this.peek()
    if (tok.kind === 'number') {
      this.next()
      return { kind: 'number', value: Number(tok.value) }
    }
    if (tok.kind === 'string') {
      this.next()
      return { kind: 'string', value: tok.value }
    }
    if (tok.kind === 'field') {
      this.next()
      return { kind: 'field', name: tok.value }
    }
    if (tok.kind === 'ident') {
      this.next()
      if (this.peek().kind === 'lparen') {
        this.next()
        const args: Expr[] = []
        if (this.peek().kind !== 'rparen') {
          args.push(this.parseOr())
          while (this.peek().kind === 'comma') {
            this.next()
            args.push(this.parseOr())
          }
        }
        if (this.peek().kind !== 'rparen') throw new Error(`Expected ")" after ${tok.value}(...)`)
        this.next()
        return { kind: 'call', name: tok.value.toUpperCase(), args }
      }
      const upper = tok.value.toUpperCase()
      if (upper === 'TRUE') return { kind: 'boolean', value: true }
      if (upper === 'FALSE') return { kind: 'boolean', value: false }
      throw new Error(`Unknown identifier "${tok.value}" (wrap field names in {…})`)
    }
    if (tok.kind === 'lparen') {
      this.next()
      const inner = this.parseOr()
      if (this.peek().kind !== 'rparen') throw new Error('Expected ")"')
      this.next()
      return inner
    }
    throw new Error(tok.kind === 'eof' ? 'Unexpected end of formula' : `Unexpected "${tok.value}"`)
  }
}

export interface ParsedFormula {
  ast?: Expr
  error?: string
  fields: string[]
  /** True when the expression calls `NOW()`, whose output changes over time
   *  even if the record's inputs stay identical. */
  hasNow?: boolean
}

const parseCache = new Map<string, ParsedFormula>()

function inspectAst(expr: Expr, out: Set<string>): boolean {
  switch (expr.kind) {
    case 'field':
      out.add(expr.name)
      return false
    case 'unary':
      return inspectAst(expr.arg, out)
    case 'binary': {
      const l = inspectAst(expr.left, out)
      const r = inspectAst(expr.right, out)
      return l || r
    }
    case 'call': {
      let hasNow = expr.name === 'NOW'
      for (const arg of expr.args) {
        if (inspectAst(arg, out)) hasNow = true
      }
      return hasNow
    }
    default:
      return false
  }
}

export function parseFormula(expression: string): ParsedFormula {
  const cached = parseCache.get(expression)
  if (cached) return cached
  const trimmed = expression.trim()
  if (!trimmed) {
    return { fields: [], hasNow: false }
  }
  const { tokens, error } = tokenize(trimmed)
  if (error) {
    const result: ParsedFormula = { error, fields: [], hasNow: false }
    cacheParsed(expression, result)
    return result
  }
  try {
    const ast = new Parser(tokens).parse()
    const refs = new Set<string>()
    const hasNow = inspectAst(ast, refs)
    const result: ParsedFormula = { ast, fields: [...refs], hasNow }
    cacheParsed(expression, result)
    return result
  } catch (err) {
    const result: ParsedFormula = {
      error: err instanceof Error ? err.message : 'Invalid formula',
      fields: [],
      hasNow: false
    }
    cacheParsed(expression, result)
    return result
  }
}

function cacheParsed(key: string, value: ParsedFormula): void {
  if (parseCache.size > 500) parseCache.clear()
  parseCache.set(key, value)
}

export interface FieldNameIndex {
  exact: Map<string, Field>
  lower: Map<string, Field>
}

const fieldNameIndexes = new WeakMap<Field[], FieldNameIndex>()

/** O(1) lookup table for `{Field Name}` references within a table's fields. */
export function fieldNameIndex(fields: Field[]): FieldNameIndex {
  let idx = fieldNameIndexes.get(fields)
  if (!idx) {
    const exact = new Map<string, Field>()
    const lower = new Map<string, Field>()
    for (const f of fields) {
      if (!exact.has(f.name)) exact.set(f.name, f)
      const lc = f.name.toLowerCase()
      if (!lower.has(lc)) lower.set(lc, f)
    }
    idx = { exact, lower }
    fieldNameIndexes.set(fields, idx)
  }
  return idx
}

/** Resolves a `{Field Name}` reference against a table's fields. */
export function resolveFormulaField(name: string, fields: Field[]): Field | undefined {
  const idx = fieldNameIndex(fields)
  return idx.exact.get(name) ?? idx.lower.get(name.toLowerCase())
}

export function validateFormula(
  expression: string,
  fields: Field[],
  selfFieldId?: string
): { valid: boolean; error?: string } {
  const trimmed = expression.trim()
  if (!trimmed) return { valid: false, error: 'Enter a formula expression' }
  const parsed = parseFormula(trimmed)
  if (parsed.error || !parsed.ast) return { valid: false, error: parsed.error ?? 'Invalid syntax' }
  for (const name of parsed.fields) {
    const target = resolveFormulaField(name, fields)
    if (!target) return { valid: false, error: `Unknown field "{${name}}"` }
    if (selfFieldId && target.id === selfFieldId) {
      return { valid: false, error: `Field "{${name}}" cannot reference itself` }
    }
  }
  return { valid: true }
}

/** A field's name as a formula refers to it. */
export function formulaFieldRef(name: string): string {
  return `{${name.replace(/[\\}]/g, '\\$&')}}`
}

/** Rewrites `{Old Name}` references to `{New Name}` when a field is renamed.
 *  `renamed` says which field that is, among the table's from before: with it,
 *  a reference that goes to another field of a similar name is left alone. */
export function renameFormulaFieldRefs(
  expression: string,
  oldName: string,
  newName: string,
  renamed?: { id: string; fields: Field[] }
): string {
  if (!expression || oldName === newName) return expression
  const isRenamed = (ref: string): boolean =>
    ref.toLowerCase() === oldName.trim().toLowerCase() &&
    (!renamed || resolveFormulaField(ref, renamed.fields)?.id === renamed.id)
  let result = ''
  let copied = 0
  for (const token of tokenize(expression).tokens) {
    if (token.kind !== 'field' || token.end === undefined || !isRenamed(token.value)) continue
    result += expression.slice(copied, token.pos) + formulaFieldRef(newName)
    copied = token.end
  }
  return result + expression.slice(copied)
}

// --- Evaluator --------------------------------------------------------------

const tidy = (n: number): number => {
  if (!Number.isFinite(n)) return n
  if (Number.isInteger(n) && n > -1e12 && n < 1e12) return n
  return Number(n.toPrecision(12))
}

/** `n` moved `factor` along, ready to be rounded there: 4.35 * 100 comes out a
 *  hair under 435, which rounding down would take for 434. */
const scaled = (n: number, factor: number): number => {
  const moved = n * factor
  return Number.isFinite(moved) ? Number(moved.toPrecision(15)) : moved
}

function isBlank(v: FormulaValue): boolean {
  return v === undefined || v === ''
}

function toBool(v: FormulaValue): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v)
  if (typeof v === 'string') return v.length > 0
  return false
}

function toStringVal(v: FormulaValue): string {
  if (v === undefined) return ''
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  return String(v)
}

function toNumberVal(v: FormulaValue): number | null {
  if (v === undefined || v === '') return 0
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return v ? 1 : 0
  const num = Number(v.trim())
  return Number.isFinite(num) ? num : null
}

function parseDateArg(v: FormulaValue): Date | null {
  if (typeof v !== 'string' || !v.trim()) return null
  const parts = dateValueParts(v)
  if (parts) {
    const [y, m, d] = parts.date.split('-').map(Number)
    if (parts.time) {
      const [h, min] = parts.time.split(':').map(Number)
      return new Date(y, m - 1, d, h, min)
    }
    return new Date(y, m - 1, d, 12, 0, 0)
  }
  const parsed = new Date(v)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatIsoDay(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** Whether a date a formula was given says what time it is, too. */
function hasTime(v: FormulaValue): boolean {
  const parts = dateValueParts(v)
  return parts ? parts.time !== undefined : typeof v === 'string' && /\d:\d/.test(v)
}

/** The same day `count` months on, or the last of a month too short for it. */
function addMonths(date: Date, count: number): void {
  const day = date.getDate()
  date.setDate(1)
  date.setMonth(date.getMonth() + count)
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0, 12).getDate()
  date.setDate(Math.min(day, last))
}

export interface EvalContext {
  resolveField: (name: string) => FormulaValue
  today: string
}

class EvalError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

function checkErr(v: FormulaValue): FormulaValue {
  if (isFormulaError(v)) throw new EvalError(v)
  return v
}

function evalNode(node: Expr, ctx: EvalContext): FormulaValue {
  switch (node.kind) {
    case 'number':
      return node.value
    case 'string':
      return node.value
    case 'boolean':
      return node.value
    case 'field':
      return checkErr(ctx.resolveField(node.name))
    case 'unary': {
      const val = checkErr(evalNode(node.arg, ctx))
      if (node.op === '!') return !toBool(val)
      const num = toNumberVal(val)
      if (num === null) throw new EvalError('#VALUE!')
      return node.op === '-' ? tidy(-num) : tidy(num)
    }
    case 'binary': {
      if (node.op === '&&') {
        const left = checkErr(evalNode(node.left, ctx))
        return toBool(left) ? toBool(checkErr(evalNode(node.right, ctx))) : false
      }
      if (node.op === '||') {
        const left = checkErr(evalNode(node.left, ctx))
        return toBool(left) ? true : toBool(checkErr(evalNode(node.right, ctx)))
      }
      const left = checkErr(evalNode(node.left, ctx))
      const right = checkErr(evalNode(node.right, ctx))

      if (node.op === '&') return toStringVal(left) + toStringVal(right)

      if (node.op === '=' || node.op === '==' || node.op === '!=' || node.op === '<>') {
        const eq = compareEqual(left, right)
        return node.op === '=' || node.op === '==' ? eq : !eq
      }
      if (node.op === '<' || node.op === '<=' || node.op === '>' || node.op === '>=') {
        const cmp = compareOrdered(left, right)
        if (cmp === null) return false
        if (node.op === '<') return cmp < 0
        if (node.op === '<=') return cmp <= 0
        if (node.op === '>') return cmp > 0
        return cmp >= 0
      }

      if (node.op === '+' && (typeof left === 'string' || typeof right === 'string')) {
        // If either side is a non-empty string that doesn't parse as a number, concatenate.
        const ln = toNumberVal(left)
        const rn = toNumberVal(right)
        if (ln === null || rn === null || (typeof left === 'string' && typeof right === 'string')) {
          return toStringVal(left) + toStringVal(right)
        }
        return tidy(ln + rn)
      }

      const ln = toNumberVal(left)
      const rn = toNumberVal(right)
      if (ln === null || rn === null) throw new EvalError('#VALUE!')
      switch (node.op) {
        case '+':
          return tidy(ln + rn)
        case '-':
          return tidy(ln - rn)
        case '*':
          return tidy(ln * rn)
        case '/':
          if (rn === 0) throw new EvalError('#DIV/0!')
          return tidy(ln / rn)
        case '%':
          if (rn === 0) throw new EvalError('#DIV/0!')
          return tidy(ln % rn)
      }
      throw new EvalError('#ERROR!')
    }
    case 'call':
      return evalCall(node.name, node.args, ctx)
  }
}

function compareEqual(a: FormulaValue, b: FormulaValue): boolean {
  if (isBlank(a) && isBlank(b)) return true
  if (typeof a === 'number' && typeof b === 'number') return a === b
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b
  return toStringVal(a) === toStringVal(b)
}

function compareOrdered(a: FormulaValue, b: FormulaValue): number | null {
  if (isBlank(a) || isBlank(b)) return null
  if (typeof a === 'number' && typeof b === 'number') return a - b
  const an = typeof a === 'number' ? a : Number(a)
  const bn = typeof b === 'number' ? b : Number(b)
  if (
    typeof a !== 'boolean' &&
    typeof b !== 'boolean' &&
    !Number.isNaN(an) &&
    !Number.isNaN(bn) &&
    String(a).trim() !== '' &&
    String(b).trim() !== ''
  ) {
    return an - bn
  }
  const as = toStringVal(a)
  const bs = toStringVal(b)
  return as < bs ? -1 : as > bs ? 1 : 0
}

function evalCall(name: string, argNodes: Expr[], ctx: EvalContext): FormulaValue {
  // Short-circuiting / error-catching functions first
  switch (name) {
    case 'IF': {
      const cond = checkErr(evalNode(argNodes[0], ctx))
      if (toBool(cond)) return argNodes[1] ? evalNode(argNodes[1], ctx) : true
      return argNodes[2] ? evalNode(argNodes[2], ctx) : undefined
    }
    case 'IFS': {
      for (let i = 0; i + 1 < argNodes.length; i += 2) {
        if (toBool(checkErr(evalNode(argNodes[i], ctx)))) {
          return evalNode(argNodes[i + 1], ctx)
        }
      }
      return undefined
    }
    case 'SWITCH': {
      if (argNodes.length < 3) return undefined
      const target = checkErr(evalNode(argNodes[0], ctx))
      let i = 1
      for (; i + 1 < argNodes.length; i += 2) {
        const candidate = checkErr(evalNode(argNodes[i], ctx))
        if (compareEqual(target, candidate)) return evalNode(argNodes[i + 1], ctx)
      }
      return i < argNodes.length ? evalNode(argNodes[i], ctx) : undefined
    }
    case 'AND': {
      for (const node of argNodes) {
        if (!toBool(checkErr(evalNode(node, ctx)))) return false
      }
      return argNodes.length > 0
    }
    case 'OR': {
      for (const node of argNodes) {
        if (toBool(checkErr(evalNode(node, ctx)))) return true
      }
      return false
    }
    case 'IFERROR': {
      if (argNodes.length === 0) return undefined
      try {
        const val = evalNode(argNodes[0], ctx)
        if (isFormulaError(val)) return argNodes[1] ? evalNode(argNodes[1], ctx) : undefined
        return val
      } catch {
        return argNodes[1] ? evalNode(argNodes[1], ctx) : undefined
      }
    }
    case 'COALESCE': {
      for (const node of argNodes) {
        const val = checkErr(evalNode(node, ctx))
        if (!isBlank(val)) return val
      }
      return undefined
    }
  }

  const args = argNodes.map((node) => checkErr(evalNode(node, ctx)))

  const nums = (): number[] => {
    const out: number[] = []
    for (const a of args) {
      if (isBlank(a)) continue
      const n = toNumberVal(a)
      if (n === null) throw new EvalError('#VALUE!')
      out.push(n)
    }
    return out
  }

  const reqNum = (index: number, fallback?: number): number => {
    const v = args[index]
    if (v === undefined && fallback !== undefined) return fallback
    const n = toNumberVal(v)
    if (n === null) throw new EvalError('#VALUE!')
    return n
  }

  switch (name) {
    case 'NOT':
      return !toBool(args[0])
    case 'ISBLANK':
      return isBlank(args[0])
    case 'BLANK':
      return undefined
    case 'ERROR':
      throw new EvalError(args[0] ? `#ERROR: ${toStringVal(args[0])}` : '#ERROR!')

    // Math
    case 'SUM':
      return tidy(nums().reduce((a, b) => a + b, 0))
    case 'AVERAGE':
    case 'AVG': {
      const list = nums()
      return list.length === 0 ? undefined : tidy(list.reduce((a, b) => a + b, 0) / list.length)
    }
    case 'MIN': {
      const list = nums()
      return list.length === 0 ? undefined : Math.min(...list)
    }
    case 'MAX': {
      const list = nums()
      return list.length === 0 ? undefined : Math.max(...list)
    }
    case 'COUNT':
      return args.filter((a) => !isBlank(a)).length
    case 'ROUND': {
      const n = reqNum(0)
      const digits = reqNum(1, 0)
      const factor = 10 ** digits
      return tidy(Math.round(scaled(n, factor)) / factor)
    }
    case 'ROUNDUP': {
      const n = reqNum(0)
      const digits = reqNum(1, 0)
      const factor = 10 ** digits
      const moved = scaled(n, factor)
      return tidy((n >= 0 ? Math.ceil(moved) : Math.floor(moved)) / factor)
    }
    case 'ROUNDDOWN': {
      const n = reqNum(0)
      const digits = reqNum(1, 0)
      const factor = 10 ** digits
      return tidy(Math.trunc(scaled(n, factor)) / factor)
    }
    case 'FLOOR':
      return Math.floor(reqNum(0))
    case 'CEILING':
    case 'CEIL':
      return Math.ceil(reqNum(0))
    case 'INT':
      return Math.floor(reqNum(0))
    case 'ABS':
      return tidy(Math.abs(reqNum(0)))
    case 'MOD': {
      const a = reqNum(0)
      const b = reqNum(1)
      if (b === 0) throw new EvalError('#DIV/0!')
      return tidy(a % b)
    }
    case 'POWER':
    case 'POW':
      return tidy(Math.pow(reqNum(0), reqNum(1)))
    case 'SQRT': {
      const n = reqNum(0)
      if (n < 0) throw new EvalError('#VALUE!')
      return tidy(Math.sqrt(n))
    }
    case 'VALUE': {
      if (isBlank(args[0])) return undefined
      const cleaned = toStringVal(args[0]).trim().replace(/^[$€£¥]\s?/, '').replaceAll(',', '')
      if (cleaned.endsWith('%')) {
        const pct = Number(cleaned.slice(0, -1))
        if (!Number.isFinite(pct)) throw new EvalError('#VALUE!')
        return tidy(pct / 100)
      }
      const n = Number(cleaned)
      if (!Number.isFinite(n)) throw new EvalError('#VALUE!')
      return n
    }

    // Text
    case 'CONCAT':
    case 'CONCATENATE':
      return args.map(toStringVal).join('')
    case 'TEXT':
      return toStringVal(args[0])
    case 'LEN':
      return toStringVal(args[0]).length
    case 'LOWER':
      return toStringVal(args[0]).toLowerCase()
    case 'UPPER':
      return toStringVal(args[0]).toUpperCase()
    case 'TRIM':
      return toStringVal(args[0]).trim()
    case 'LEFT':
      return toStringVal(args[0]).slice(0, Math.max(0, Math.trunc(reqNum(1, 1))))
    case 'RIGHT': {
      const s = toStringVal(args[0])
      const n = Math.max(0, Math.trunc(reqNum(1, 1)))
      return n === 0 ? '' : s.slice(-n)
    }
    case 'MID': {
      const s = toStringVal(args[0])
      const start = Math.max(1, Math.trunc(reqNum(1, 1))) - 1
      const count = Math.max(0, Math.trunc(reqNum(2, s.length)))
      return s.slice(start, start + count)
    }
    case 'FIND': {
      const needle = toStringVal(args[0])
      const haystack = toStringVal(args[1])
      const start = Math.max(1, Math.trunc(reqNum(2, 1))) - 1
      const idx = haystack.indexOf(needle, start)
      return idx === -1 ? 0 : idx + 1
    }
    case 'SEARCH': {
      const needle = toStringVal(args[0]).toLowerCase()
      const haystack = toStringVal(args[1]).toLowerCase()
      const start = Math.max(1, Math.trunc(reqNum(2, 1))) - 1
      const idx = haystack.indexOf(needle, start)
      return idx === -1 ? 0 : idx + 1
    }
    case 'CONTAINS':
      return toStringVal(args[0]).toLowerCase().includes(toStringVal(args[1]).toLowerCase())
    case 'STARTSWITH':
      return toStringVal(args[0]).toLowerCase().startsWith(toStringVal(args[1]).toLowerCase())
    case 'ENDSWITH':
      return toStringVal(args[0]).toLowerCase().endsWith(toStringVal(args[1]).toLowerCase())
    case 'SUBSTITUTE':
      return toStringVal(args[0]).replaceAll(toStringVal(args[1]), toStringVal(args[2]))
    case 'REPLACE': {
      const s = toStringVal(args[0])
      const start = Math.max(1, Math.trunc(reqNum(1, 1))) - 1
      const count = Math.max(0, Math.trunc(reqNum(2, 0)))
      const replacement = toStringVal(args[3])
      return s.slice(0, start) + replacement + s.slice(start + count)
    }
    case 'REPT': {
      const count = Math.min(1000, Math.max(0, Math.trunc(reqNum(1, 0))))
      return toStringVal(args[0]).repeat(count)
    }

    // Date
    case 'TODAY':
      return ctx.today
    case 'NOW': {
      const d = new Date()
      return `${dayOf(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    }
    case 'DATESTART': {
      const parts = dateValueParts(args[0])
      if (!parts) return undefined
      return parts.time ? `${parts.date}T${parts.time}` : parts.date
    }
    case 'DATEEND': {
      const parts = dateValueParts(args[0])
      if (!parts) return undefined
      if (parts.endDate) return parts.endTime ? `${parts.endDate}T${parts.endTime}` : parts.endDate
      return parts.time ? `${parts.date}T${parts.time}` : parts.date
    }
    case 'YEAR': {
      const d = parseDateArg(args[0])
      return d ? d.getFullYear() : undefined
    }
    case 'MONTH': {
      const d = parseDateArg(args[0])
      return d ? d.getMonth() + 1 : undefined
    }
    case 'DAY': {
      const d = parseDateArg(args[0])
      return d ? d.getDate() : undefined
    }
    case 'WEEKDAY': {
      const d = parseDateArg(args[0])
      return d ? d.getDay() : undefined
    }
    case 'DATEADD': {
      const d = parseDateArg(args[0])
      if (!d) return undefined
      const count = Math.trunc(reqNum(1))
      const unit = toStringVal(args[2] ?? 'days').toLowerCase()
      const next = new Date(d.getTime())
      if (unit === 'day' || unit === 'days' || unit === 'd') next.setDate(next.getDate() + count)
      else if (unit === 'week' || unit === 'weeks' || unit === 'w')
        next.setDate(next.getDate() + count * 7)
      else if (unit === 'month' || unit === 'months' || unit === 'm')
        addMonths(next, count)
      else if (unit === 'year' || unit === 'years' || unit === 'y')
        addMonths(next, count * 12)
      else throw new EvalError('#VALUE!')
      const day = formatIsoDay(next)
      return hasTime(args[0])
        ? `${day}T${pad2(next.getHours())}:${pad2(next.getMinutes())}`
        : day
    }
    case 'DATETIME_DIFF':
    case 'DATEDIF':
    case 'DAYS': {
      const d1 = parseDateArg(args[0])
      const d2 = parseDateArg(args[1])
      if (!d1 || !d2) return undefined
      const unit = name === 'DAYS' ? 'days' : toStringVal(args[2] ?? 'days').toLowerCase()
      const diffMs = d1.getTime() - d2.getTime()
      if (unit === 'day' || unit === 'days' || unit === 'd') {
        const s1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate())
        const s2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate())
        return Math.round((s1 - s2) / 86_400_000)
      }
      if (unit === 'week' || unit === 'weeks' || unit === 'w') {
        const s1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate())
        const s2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate())
        return Math.trunc(Math.round((s1 - s2) / 86_400_000) / 7)
      }
      if (unit === 'month' || unit === 'months' || unit === 'm') {
        return (d1.getFullYear() - d2.getFullYear()) * 12 + (d1.getMonth() - d2.getMonth())
      }
      if (unit === 'year' || unit === 'years' || unit === 'y') {
        return d1.getFullYear() - d2.getFullYear()
      }
      if (unit === 'hour' || unit === 'hours' || unit === 'h') {
        return Math.trunc(diffMs / 3_600_000)
      }
      if (unit === 'minute' || unit === 'minutes' || unit === 'min') {
        return Math.trunc(diffMs / 60_000)
      }
      throw new EvalError('#VALUE!')
    }
    default:
      throw new EvalError('#NAME?')
  }
}

const choiceNameMaps = new WeakMap<SelectChoice[], Map<string, string>>()

function choiceNameMap(field: Field): Map<string, string> | undefined {
  const choices = field.options?.choices
  if (!choices || choices.length === 0) return undefined
  let map = choiceNameMaps.get(choices)
  if (!map || map.size !== choices.length) {
    map = new Map<string, string>()
    for (const c of choices) map.set(c.id, c.name)
    choiceNameMaps.set(choices, map)
  }
  return map
}

/** Converts a field's raw or computed value into the primitive a formula reads. */
export function fieldValueForFormula(
  field: Field,
  record: RecordRow,
  tables: Table[],
  textOf: (field: Field, record: RecordRow, tables: Table[]) => string
): FormulaValue {
  if (isTimestampField(field.type)) {
    // Stored as an instant in UTC, but read as the local time it was, like
    // every other date in a formula.
    const parts = timestampParts(
      field.type === 'createdTime' ? record.createdAt : (record.updatedAt ?? record.createdAt)
    )
    return parts && `${parts.date}T${parts.time}`
  }
  const raw = record.values[field.id]
  if (raw === null || raw === undefined) return undefined
  switch (field.type) {
    case 'number':
    case 'rating':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
    case 'checkbox':
      return raw === true
    case 'select': {
      return typeof raw === 'string' ? choiceNameMap(field)?.get(raw) : undefined
    }
    case 'multiSelect': {
      if (!Array.isArray(raw)) return undefined
      const map = choiceNameMap(field)
      if (!map) return undefined
      const names: string[] = []
      for (let i = 0; i < raw.length; i++) {
        const name = map.get(raw[i] as string)
        if (name) names.push(name)
      }
      return names.length > 0 ? names.join(', ') : undefined
    }
    case 'date': {
      const parts = fieldDateParts(field, raw)
      return parts ? String(raw) : undefined
    }
    case 'rollup':
    case 'formula':
      if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') {
        return raw
      }
      return undefined
    case 'lookup':
      return typeof raw === 'string' ? raw : undefined
    case 'relation':
    case 'attachment': {
      const text = textOf(field, record, tables)
      return text || undefined
    }
    case 'text':
    case 'url':
      return typeof raw === 'string' ? raw : undefined
    default:
      return typeof raw === 'string' ? raw : undefined
  }
}

export function evaluateParsedFormula(parsed: ParsedFormula, ctx: EvalContext): FormulaValue {
  if (parsed.error || !parsed.ast) return '#SYNTAX!'
  try {
    return evalNode(parsed.ast, ctx)
  } catch (err) {
    if (err instanceof EvalError) return err.code
    return '#ERROR!'
  }
}

export function evaluateFormula(
  expression: string | undefined,
  resolveField: (name: string) => FormulaValue,
  today: string = localToday()
): FormulaValue {
  if (!expression || !expression.trim()) return undefined
  return evaluateParsedFormula(parseFormula(expression), { resolveField, today })
}
