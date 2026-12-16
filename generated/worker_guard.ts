// 由 alang 自動產生，請勿手動修改。
// 來源：worker_guard.alang（module worker_guard）
// 此檔已通過 alang 靜態檢查與形式化驗證；零外部依賴。

const codePoints = (s: string): number => Array.from(s).length;

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function dateDiff(a: string, b: string): number {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000);
}

export type RuleResult = { ok: true } | { ok: false; errors: string[] };

// ---------- rule dispatch_guard ----------
export interface DispatchGuardInput {
  is_loopback: boolean;
  is_isolated_profile: boolean;
  is_endpoint_verified: boolean;
  is_allowed_origin: boolean;
  is_confidential_path: boolean;
  prompt_len: number;
  attach_count: number;
  max_attach_mb: number;
  hourly_count: number;
}

export function check_dispatch_guard(input: DispatchGuardInput): RuleResult {
  const errors: string[] = [];
  if (typeof input.is_loopback !== 'boolean') errors.push("is_loopback:not_boolean");
  if (typeof input.is_isolated_profile !== 'boolean') errors.push("is_isolated_profile:not_boolean");
  if (typeof input.is_endpoint_verified !== 'boolean') errors.push("is_endpoint_verified:not_boolean");
  if (typeof input.is_allowed_origin !== 'boolean') errors.push("is_allowed_origin:not_boolean");
  if (typeof input.is_confidential_path !== 'boolean') errors.push("is_confidential_path:not_boolean");
  if (typeof input.prompt_len !== 'number' || !Number.isInteger(input.prompt_len)) errors.push("prompt_len:not_integer");
  else if (input.prompt_len < 0 || input.prompt_len > 100000) errors.push("prompt_len:out_of_range");
  if (typeof input.attach_count !== 'number' || !Number.isInteger(input.attach_count)) errors.push("attach_count:not_integer");
  else if (input.attach_count < 0 || input.attach_count > 20) errors.push("attach_count:out_of_range");
  if (typeof input.max_attach_mb !== 'number' || !Number.isInteger(input.max_attach_mb)) errors.push("max_attach_mb:not_integer");
  else if (input.max_attach_mb < 0 || input.max_attach_mb > 200) errors.push("max_attach_mb:out_of_range");
  if (typeof input.hourly_count !== 'number' || !Number.isInteger(input.hourly_count)) errors.push("hourly_count:not_integer");
  else if (input.hourly_count < 0 || input.hourly_count > 1000) errors.push("hourly_count:out_of_range");
  if (errors.length > 0) return { ok: false, errors };
  if (!input.is_loopback) errors.push("E_NON_LOOPBACK_CDP");
  if (!input.is_isolated_profile) errors.push("E_SHARED_CHROME_PROFILE");
  if (!input.is_endpoint_verified) errors.push("E_CDP_IDENTITY_MISMATCH");
  if (!input.is_allowed_origin) errors.push("E_DISALLOWED_ORIGIN");
  if (!(!input.is_confidential_path)) errors.push("E_CONFIDENTIAL_WORKSPACE");
  if (!((input.prompt_len >= 1) && (input.prompt_len <= 32000))) errors.push("E_PROMPT_LEN_OUT_OF_RANGE");
  if (!(input.attach_count <= 5)) errors.push("E_TOO_MANY_ATTACHMENTS");
  if (!(input.max_attach_mb <= 10)) errors.push("E_ATTACHMENT_TOO_LARGE");
  if (!(input.hourly_count < 30)) errors.push("E_HOURLY_RATE_LIMIT");
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

// ---------- rule output_guard ----------
export interface OutputGuardInput {
  is_sanitized: boolean;
  is_out_dir_safe: boolean;
  out_bytes: number;
}

export function check_output_guard(input: OutputGuardInput): RuleResult {
  const errors: string[] = [];
  if (typeof input.is_sanitized !== 'boolean') errors.push("is_sanitized:not_boolean");
  if (typeof input.is_out_dir_safe !== 'boolean') errors.push("is_out_dir_safe:not_boolean");
  if (typeof input.out_bytes !== 'number' || !Number.isInteger(input.out_bytes)) errors.push("out_bytes:not_integer");
  else if (input.out_bytes < 0 || input.out_bytes > 50000000) errors.push("out_bytes:out_of_range");
  if (errors.length > 0) return { ok: false, errors };
  if (!input.is_sanitized) errors.push("E_UNSANITIZED_OUTPUT");
  if (!input.is_out_dir_safe) errors.push("E_UNSAFE_OUT_DIR");
  if (!(input.out_bytes <= 10485760)) errors.push("E_OUTPUT_TOO_LARGE");
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

// ---------- memory worker_policy ----------
export interface WorkerPolicyInput {
  prompt_max_chars: number;
  max_attachments: number;
  max_attach_mb: number;
  max_hourly_dispatches: number;
  max_output_bytes: number;
}

export function check_worker_policy(input: WorkerPolicyInput): RuleResult {
  const errors: string[] = [];
  if (typeof input.prompt_max_chars !== 'number' || !Number.isInteger(input.prompt_max_chars)) errors.push("prompt_max_chars:not_integer");
  else if (input.prompt_max_chars < 1 || input.prompt_max_chars > 100000) errors.push("prompt_max_chars:out_of_range");
  if (typeof input.max_attachments !== 'number' || !Number.isInteger(input.max_attachments)) errors.push("max_attachments:not_integer");
  else if (input.max_attachments < 0 || input.max_attachments > 20) errors.push("max_attachments:out_of_range");
  if (typeof input.max_attach_mb !== 'number' || !Number.isInteger(input.max_attach_mb)) errors.push("max_attach_mb:not_integer");
  else if (input.max_attach_mb < 1 || input.max_attach_mb > 200) errors.push("max_attach_mb:out_of_range");
  if (typeof input.max_hourly_dispatches !== 'number' || !Number.isInteger(input.max_hourly_dispatches)) errors.push("max_hourly_dispatches:not_integer");
  else if (input.max_hourly_dispatches < 1 || input.max_hourly_dispatches > 1000) errors.push("max_hourly_dispatches:out_of_range");
  if (typeof input.max_output_bytes !== 'number' || !Number.isInteger(input.max_output_bytes)) errors.push("max_output_bytes:not_integer");
  else if (input.max_output_bytes < 1024 || input.max_output_bytes > 50000000) errors.push("max_output_bytes:out_of_range");
  if (errors.length > 0) return { ok: false, errors };
  if (!(input.prompt_max_chars <= 32000)) errors.push("E_POLICY_PROMPT_CAP");
  if (!(input.max_attachments <= 5)) errors.push("E_POLICY_ATTACH_COUNT_CAP");
  if (!(input.max_attach_mb <= 10)) errors.push("E_POLICY_ATTACH_SIZE_CAP");
  if (!(input.max_hourly_dispatches <= 30)) errors.push("E_POLICY_HOURLY_RATE_CAP");
  if (!(input.max_output_bytes <= 10485760)) errors.push("E_POLICY_OUTPUT_CAP");
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

// ---------- flow worker_lifecycle ----------
export type WorkerLifecycleState = "idle" | "prechecked" | "awaiting_human_auth" | "dispatching" | "sanitized" | "completed";

export interface WorkerLifecycleContext {
  state: WorkerLifecycleState;
  passedGates: string[];
  passedRules: string[];
  loopCounts: Record<string, number>;
  history: { from: WorkerLifecycleState; to: WorkerLifecycleState; action: string; effects: string[] }[];
}

interface WorkerLifecycleEdge {
  from: WorkerLifecycleState;
  to: WorkerLifecycleState;
  action: string;
  passes: string[];
  clearsGates: string[];
  clearsRules: string[];
  effects: string[];
  requiresRules: string[];
  usesBudgets: string[];
  maxLoops: number | null;
}

const WORKER_LIFECYCLE_EDGES: WorkerLifecycleEdge[] = [
  {"action":"precheck","clearsGates":[],"clearsRules":[],"effects":[],"from":"idle","maxLoops":null,"passes":[],"requiresRules":["dispatch_guard"],"to":"prechecked","usesBudgets":[]},
  {"action":"pause_for_human_auth","clearsGates":[],"clearsRules":[],"effects":[],"from":"prechecked","maxLoops":null,"passes":[],"requiresRules":[],"to":"awaiting_human_auth","usesBudgets":[]},
  {"action":"resume_after_human_auth","clearsGates":[],"clearsRules":[],"effects":[],"from":"awaiting_human_auth","maxLoops":2,"passes":["human_auth"],"requiresRules":[],"to":"prechecked","usesBudgets":[]},
  {"action":"dispatch","clearsGates":[],"clearsRules":[],"effects":["cdp_dispatch"],"from":"prechecked","maxLoops":null,"passes":[],"requiresRules":["dispatch_guard"],"to":"dispatching","usesBudgets":[]},
  {"action":"pause_on_challenge","clearsGates":[],"clearsRules":[],"effects":[],"from":"dispatching","maxLoops":null,"passes":[],"requiresRules":[],"to":"awaiting_human_auth","usesBudgets":[]},
  {"action":"sanitize","clearsGates":[],"clearsRules":[],"effects":[],"from":"dispatching","maxLoops":null,"passes":[],"requiresRules":[],"to":"sanitized","usesBudgets":[]},
  {"action":"write_output","clearsGates":[],"clearsRules":[],"effects":["write_artifact"],"from":"sanitized","maxLoops":null,"passes":[],"requiresRules":["output_guard"],"to":"completed","usesBudgets":[]},
];

const WORKER_LIFECYCLE_BUDGETS: Record<string, number> = {};
const WORKER_LIFECYCLE_EFFECT_GATES: Record<string, string[]> = {};
const WORKER_LIFECYCLE_EFFECT_RULES: Record<string, string[]> = {"cdp_dispatch":["dispatch_guard"],"write_artifact":["output_guard"]};
const WORKER_LIFECYCLE_RULE_CHECKERS: Record<string, (input: never) => { ok: boolean; errors?: string[] }> = {
  "dispatch_guard": check_dispatch_guard as (input: never) => { ok: boolean; errors?: string[] },
  "output_guard": check_output_guard as (input: never) => { ok: boolean; errors?: string[] },
};

export type WorkerLifecycleStep = { ok: true; ctx: WorkerLifecycleContext; effects: string[] } | { ok: false; error: string; ruleErrors?: string[] };

export function create_worker_lifecycle(): WorkerLifecycleContext {
  return { state: "idle", passedGates: [], passedRules: [], loopCounts: {}, history: [] };
}

export function step_worker_lifecycle(ctx: WorkerLifecycleContext, action: string, ruleInputs?: Record<string, unknown>): WorkerLifecycleStep {
  const edge = WORKER_LIFECYCLE_EDGES.find((e) => e.from === ctx.state && e.action === action);
  if (!edge) return { ok: false, error: 'illegal_transition' };
  const key = edge.from + '->' + edge.to + ':' + edge.action;
  const used = ctx.loopCounts[key] ?? 0;
  if (edge.maxLoops !== null && used >= edge.maxLoops) return { ok: false, error: 'loop_limit_exceeded' };
  for (const b of edge.usesBudgets) {
    if ((ctx.loopCounts['budget:' + b] ?? 0) >= (WORKER_LIFECYCLE_BUDGETS[b] ?? 0)) return { ok: false, error: 'loop_limit_exceeded' };
  }
  for (const rn of edge.requiresRules) {
    const fn = WORKER_LIFECYCLE_RULE_CHECKERS[rn];
    const raw = ruleInputs?.[rn];
    if (!fn || raw === null || typeof raw !== 'object') return { ok: false, error: 'rule_failed:' + rn, ruleErrors: ['missing_rule_input'] };
    const res = fn(raw as never);
    if (!res.ok) return { ok: false, error: 'rule_failed:' + rn, ruleErrors: res.errors ?? [] };
  }
  const clearedGates = new Set(edge.clearsGates);
  const clearedRules = new Set(edge.clearsRules);
  const gates = Array.from(new Set([...ctx.passedGates.filter((g) => !clearedGates.has(g)), ...edge.passes]));
  const rules = Array.from(new Set([...ctx.passedRules.filter((r) => !clearedRules.has(r)), ...edge.requiresRules]));
  for (const effect of edge.effects) {
    for (const gate of WORKER_LIFECYCLE_EFFECT_GATES[effect] ?? []) {
      if (!gates.includes(gate)) return { ok: false, error: 'gate_missing:' + gate };
    }
    for (const rn of WORKER_LIFECYCLE_EFFECT_RULES[effect] ?? []) {
      if (!rules.includes(rn)) return { ok: false, error: 'rule_missing:' + rn };
    }
  }
  const nextLoops: Record<string, number> = { ...ctx.loopCounts, [key]: used + 1 };
  for (const b of edge.usesBudgets) nextLoops['budget:' + b] = (ctx.loopCounts['budget:' + b] ?? 0) + 1;
  return {
    ok: true,
    ctx: {
      state: edge.to,
      passedGates: gates,
      passedRules: rules,
      loopCounts: nextLoops,
      history: [...ctx.history, { from: edge.from, to: edge.to, action: edge.action, effects: edge.effects }],
    },
    effects: edge.effects,
  };
}
