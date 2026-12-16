// 由 alang --emit-tests 自動產生，請勿手動修改。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as mod from "./worker_guard.ts";

// ---------- dispatch_guard ----------
test("dispatch_guard：Z3 見證輸入通過驗證", () => {
  const res = mod.check_dispatch_guard({"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1});
  assert.equal(res.ok, true, JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_ATTACHMENT_TOO_LARGE", () => {
  const res = mod.check_dispatch_guard({"attach_count":5,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":11,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_ATTACHMENT_TOO_LARGE"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_CDP_IDENTITY_MISMATCH", () => {
  const res = mod.check_dispatch_guard({"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":false,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_CDP_IDENTITY_MISMATCH"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_CONFIDENTIAL_WORKSPACE", () => {
  const res = mod.check_dispatch_guard({"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":true,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_CONFIDENTIAL_WORKSPACE"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_DISALLOWED_ORIGIN", () => {
  const res = mod.check_dispatch_guard({"attach_count":0,"hourly_count":0,"is_allowed_origin":false,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_DISALLOWED_ORIGIN"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_HOURLY_RATE_LIMIT", () => {
  const res = mod.check_dispatch_guard({"attach_count":5,"hourly_count":30,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":10,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_HOURLY_RATE_LIMIT"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_NON_LOOPBACK_CDP", () => {
  const res = mod.check_dispatch_guard({"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":false,"max_attach_mb":0,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_NON_LOOPBACK_CDP"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_PROMPT_LEN_OUT_OF_RANGE", () => {
  const res = mod.check_dispatch_guard({"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":0});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_PROMPT_LEN_OUT_OF_RANGE"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_SHARED_CHROME_PROFILE", () => {
  const res = mod.check_dispatch_guard({"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":false,"is_loopback":true,"max_attach_mb":0,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_SHARED_CHROME_PROFILE"), JSON.stringify(res));
});

test("dispatch_guard：Z3 反例觸發錯誤碼 E_TOO_MANY_ATTACHMENTS", () => {
  const res = mod.check_dispatch_guard({"attach_count":6,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_TOO_MANY_ATTACHMENTS"), JSON.stringify(res));
});

test("dispatch_guard：型別邊界攔截 prompt_len:out_of_range", () => {
  const bad = { ...{"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1}, prompt_len: 100001 };
  const res = mod.check_dispatch_guard(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("prompt_len:out_of_range"), JSON.stringify(res));
});

test("dispatch_guard：型別邊界攔截 attach_count:out_of_range", () => {
  const bad = { ...{"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1}, attach_count: 21 };
  const res = mod.check_dispatch_guard(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("attach_count:out_of_range"), JSON.stringify(res));
});

test("dispatch_guard：型別邊界攔截 max_attach_mb:out_of_range", () => {
  const bad = { ...{"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1}, max_attach_mb: 201 };
  const res = mod.check_dispatch_guard(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("max_attach_mb:out_of_range"), JSON.stringify(res));
});

test("dispatch_guard：型別邊界攔截 hourly_count:out_of_range", () => {
  const bad = { ...{"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1}, hourly_count: 1001 };
  const res = mod.check_dispatch_guard(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("hourly_count:out_of_range"), JSON.stringify(res));
});

// ---------- output_guard ----------
test("output_guard：Z3 見證輸入通過驗證", () => {
  const res = mod.check_output_guard({"is_out_dir_safe":true,"is_sanitized":true,"out_bytes":0});
  assert.equal(res.ok, true, JSON.stringify(res));
});

test("output_guard：Z3 反例觸發錯誤碼 E_OUTPUT_TOO_LARGE", () => {
  const res = mod.check_output_guard({"is_out_dir_safe":true,"is_sanitized":true,"out_bytes":10485761});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_OUTPUT_TOO_LARGE"), JSON.stringify(res));
});

test("output_guard：Z3 反例觸發錯誤碼 E_UNSAFE_OUT_DIR", () => {
  const res = mod.check_output_guard({"is_out_dir_safe":false,"is_sanitized":true,"out_bytes":0});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_UNSAFE_OUT_DIR"), JSON.stringify(res));
});

test("output_guard：Z3 反例觸發錯誤碼 E_UNSANITIZED_OUTPUT", () => {
  const res = mod.check_output_guard({"is_out_dir_safe":true,"is_sanitized":false,"out_bytes":0});
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("E_UNSANITIZED_OUTPUT"), JSON.stringify(res));
});

test("output_guard：型別邊界攔截 out_bytes:out_of_range", () => {
  const bad = { ...{"is_out_dir_safe":true,"is_sanitized":true,"out_bytes":0}, out_bytes: 50000001 };
  const res = mod.check_output_guard(bad);
  assert.equal(res.ok, false);
  assert.ok(res.errors.includes("out_bytes:out_of_range"), JSON.stringify(res));
});

// ---------- flow worker_lifecycle ----------
test("worker_lifecycle：合法路徑從 idle 走到終點", () => {
  let ctx = mod.create_worker_lifecycle();
  {
    const r = mod.step_worker_lifecycle(ctx, "precheck", {"dispatch_guard":{"attach_count":0,"hourly_count":0,"is_allowed_origin":true,"is_confidential_path":false,"is_endpoint_verified":true,"is_isolated_profile":true,"is_loopback":true,"max_attach_mb":0,"prompt_len":1}});
    assert.equal(r.ok, true, JSON.stringify(r));
    ctx = r.ctx;
  }
  {
    const r = mod.step_worker_lifecycle(ctx, "pause_for_human_auth");
    assert.equal(r.ok, true, JSON.stringify(r));
    ctx = r.ctx;
  }
  assert.equal(ctx.state, "awaiting_human_auth");
});

test("worker_lifecycle：非法動作被拒", () => {
  const ctx = mod.create_worker_lifecycle();
  const r = mod.step_worker_lifecycle(ctx, '__illegal_action__');
  assert.deepEqual(r, { ok: false, error: 'illegal_transition' });
});
