export type ExecutionStatus = "Passed" | "Failed" | "Blocked" | "Timeout";
export type HttpMethod = "GET" | "POST";

export interface TestAssertion {
  status: number;
  jsonPath?: string;
  equals?: string | number | boolean | null;
  contains?: string;
  exists?: boolean;
}

export interface TestHttpRequest {
  method: HttpMethod;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  expect: TestAssertion;
}

export interface TestExecutionPlan {
  requests: TestHttpRequest[];
}

export interface RunnerCaseInput {
  id: string;
  title: string;
  executionPlan?: TestExecutionPlan | null;
}

export interface RequestResult {
  method: HttpMethod;
  path: string;
  statusCode: number;
  expectedStatus: number;
  passed: boolean;
  detail: string;
}

export interface CaseResult {
  id: string;
  title: string;
  status: ExecutionStatus;
  durationMs: number;
  detail: string;
  requests: RequestResult[];
}

export interface SuiteResult {
  status: ExecutionStatus;
  durationMs: number;
  passed: number;
  failed: number;
  blocked: number;
  cases: CaseResult[];
  logs: string[];
  summary: string;
}

interface RunnerEnvironment {
  QA_RUNNER_TARGET_URL?: string;
  QA_RUNNER_ALLOWED_PATH_PREFIXES?: string;
  NODE_ENV?: string;
  [key: string]: string | undefined;
}

export type RunnerTargetProfile = "internal" | "external";

interface RunnerOptions {
  suiteName: string;
  cases: RunnerCaseInput[];
  targetProfile?: RunnerTargetProfile;
  env?: RunnerEnvironment;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const MAX_CASES = 5;
const MAX_REQUESTS_PER_CASE = 10;
const REQUEST_TIMEOUT_MS = 2_500;
const MAX_TOTAL_REQUESTS = 10;
const MAX_REQUEST_BODY_BYTES = 10_000;
const MAX_RESPONSE_BODY_BYTES = 64_000;
const ALLOWED_HEADERS = new Set(["accept", "content-type", "authorization", "x-api-key", "x-autopilot-internal-key"]);
const INTERNAL_ONLY_HEADERS = new Set(["x-autopilot-internal-key"]);
const FORBIDDEN_HEADERS = new Set([
  "cookie", "set-cookie", "host", "content-length", "connection",
  "transfer-encoding", "proxy-authorization", "origin", "referer"
]);
const SECRET_REFERENCE = /^\{\{secret:([A-Z][A-Z0-9_]{1,63})\}\}$/;
const AUTHORIZATION_SECRET_REFERENCE = /^(?:Bearer\s+)?\{\{secret:[A-Z][A-Z0-9_]{1,63}\}\}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getRunnerConfig(env: RunnerEnvironment, profile: RunnerTargetProfile) {
  const profilePrefix = profile === "internal" ? "QA_RUNNER_INTERNAL_" : "QA_RUNNER_EXTERNAL_";
  const rawTarget = env[profilePrefix + "TARGET_URL"]?.trim() ||
    (profile === "external" ? env.QA_RUNNER_TARGET_URL?.trim() : undefined);
  const configuredPrefixes = env[profilePrefix + "ALLOWED_PATH_PREFIXES"] ||
    (profile === "external" ? env.QA_RUNNER_ALLOWED_PATH_PREFIXES : undefined) || "";
  const allowedPrefixes = configuredPrefixes.split(",").map((value) => value.trim()).filter(Boolean);
  const secretPrefix = profilePrefix + "SECRET_";
  const legacySecretPrefix = profile === "external" ? "QA_RUNNER_SECRET_" : undefined;

  if (!rawTarget || allowedPrefixes.length === 0) {
    return {
      error: profile === "internal"
        ? "Internal runner is not configured. Set QA_RUNNER_INTERNAL_TARGET_URL and QA_RUNNER_INTERNAL_ALLOWED_PATH_PREFIXES on the server."
        : "External runner is not configured. Set QA_RUNNER_EXTERNAL_TARGET_URL and QA_RUNNER_EXTERNAL_ALLOWED_PATH_PREFIXES on the server."
    } as const;
  }

  let target: URL;
  try {
    target = new URL(rawTarget);
  } catch {
    return { error: "Runner target must be a valid absolute URL." } as const;
  }

  const isLocalTarget = target.hostname === "localhost" || target.hostname === "127.0.0.1" || target.hostname === "[::1]";
  if (
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    target.pathname !== "/" ||
    (env.NODE_ENV === "production" ? target.protocol !== "https:" : !["https:", "http:"].includes(target.protocol)) ||
    (env.NODE_ENV === "production" && isLocalTarget)
  ) {
    return { error: "Runner target must be a plain HTTPS origin in production, without credentials, a path, query, or fragment." } as const;
  }

  for (const prefix of allowedPrefixes) {
    if (
      !prefix.startsWith("/") ||
      prefix.startsWith("//") ||
      prefix.includes("..") ||
      prefix.includes("?") ||
      prefix.includes("#") ||
      prefix.includes("\\")
    ) {
      return { error: "Runner allowlist contains an invalid path prefix." } as const;
    }
  }

  return { target, allowedPrefixes, secretPrefix, legacySecretPrefix } as const;
}

function isAllowedPath(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((rawPrefix) => {
    const prefix = rawPrefix.endsWith("/") ? rawPrefix.slice(0, -1) : rawPrefix;
    return pathname === prefix || pathname.startsWith(prefix + "/");
  });
}

function resolveSecrets(
  value: unknown,
  env: RunnerEnvironment,
  secretPrefix: string,
  legacySecretPrefix?: string
): unknown {
  if (typeof value === "string") {
    return value.replace(/\{\{secret:([A-Z][A-Z0-9_]{1,63})\}\}/g, (_match, name: string) => {
      const secret = env[secretPrefix + name] ||
        (legacySecretPrefix ? env[legacySecretPrefix + name] : undefined);
      if (typeof secret !== "string" || !secret) {
        throw new Error("A required server-side test secret is not configured: " + name);
      }
      return secret;
    });
  }
  if (Array.isArray(value)) return value.map((item) => resolveSecrets(item, env, secretPrefix, legacySecretPrefix));
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, resolveSecrets(child, env, secretPrefix, legacySecretPrefix)]));
  }
  return value;
}

function containsUnreferencedSecret(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => containsUnreferencedSecret(item));
  if (!isRecord(value)) return false;
  for (const [key, child] of Object.entries(value)) {
    if (/password|passwd|token|secret|api[_-]?key|authorization|cookie/i.test(key)) {
      if (typeof child !== "string" || !SECRET_REFERENCE.test(child)) return true;
    }
    if (containsUnreferencedSecret(child)) return true;
  }
  return false;
}

function validatePlan(plan: unknown, profile: RunnerTargetProfile): { valid: true; requests: TestHttpRequest[] } | { valid: false; reason: string } {
  if (!isRecord(plan) || !Array.isArray(plan.requests) || plan.requests.length < 1 || plan.requests.length > MAX_REQUESTS_PER_CASE) {
    return { valid: false, reason: "No valid executable request plan was supplied. Add the exact API method, path, request, and expected response to the specification." };
  }

  for (const [index, item] of plan.requests.entries()) {
    if (!isRecord(item)) return { valid: false, reason: "Request " + (index + 1) + " is not an object." };
    if (item.method !== "GET" && item.method !== "POST") {
      return { valid: false, reason: "Request " + (index + 1) + " uses an unsupported HTTP method. Only GET and POST are allowed." };
    }
    if (
      typeof item.path !== "string" ||
      !item.path.startsWith("/") ||
      item.path.startsWith("//") ||
      item.path.includes("\\") ||
      item.path.includes("?") ||
      item.path.includes("#") ||
      item.path.includes("..") ||
      /%2e|%2f|%5c/i.test(item.path)
    ) {
      return { valid: false, reason: "Request " + (index + 1) + " must use a safe relative API path." };
    }
    if (!isRecord(item.expect) || !Number.isInteger(item.expect.status) || Number(item.expect.status) < 100 || Number(item.expect.status) > 599) {
      return { valid: false, reason: "Request " + (index + 1) + " must define an expected HTTP status." };
    }
    if (item.expect.jsonPath !== undefined) {
      if (typeof item.expect.jsonPath !== "string" || !/^\$?(?:\.[A-Za-z0-9_-]+|\[\d+\])+$/.test(item.expect.jsonPath)) {
        return { valid: false, reason: "Request " + (index + 1) + " contains an unsupported JSON assertion path." };
      }
      if (
        item.expect.equals === undefined &&
        item.expect.contains === undefined &&
        item.expect.exists === undefined
      ) {
        return { valid: false, reason: "A JSON path assertion must include equals, contains, or exists." };
      }
    }
    if (item.expect.contains !== undefined && typeof item.expect.contains !== "string") {
      return { valid: false, reason: "The contains assertion must be a string." };
    }
    if (item.expect.exists !== undefined && typeof item.expect.exists !== "boolean") {
      return { valid: false, reason: "The exists assertion must be a boolean." };
    }
    if (item.headers !== undefined) {
      if (!isRecord(item.headers) || Object.keys(item.headers).length > 8) {
        return { valid: false, reason: "Request headers must be a small object." };
      }
      for (const [name, value] of Object.entries(item.headers)) {
        const lowerName = name.toLowerCase();
        if (
          FORBIDDEN_HEADERS.has(lowerName) ||
          !ALLOWED_HEADERS.has(lowerName) ||
          typeof value !== "string" ||
          value.length > 1000 ||
          /[\r\n]/.test(value)
        ) {
          return { valid: false, reason: "Request contains a disallowed or invalid header: " + name + "." };
        }
        if (INTERNAL_ONLY_HEADERS.has(lowerName) && profile !== "internal") {
          return { valid: false, reason: "The internal API-key header is only allowed for the internal target profile." };
        }
        if (lowerName === "x-autopilot-internal-key" && !SECRET_REFERENCE.test(value)) {
          return { valid: false, reason: "Internal API-key headers must use a server-side {{secret:NAME}} reference." };
        }
        if (
          lowerName === "authorization" &&
          !AUTHORIZATION_SECRET_REFERENCE.test(value)
        ) {
          return { valid: false, reason: "Authorization headers must use a server-side {{secret:NAME}} reference (optionally prefixed with Bearer)." };
        }
        if (lowerName === "x-api-key" && !SECRET_REFERENCE.test(value)) {
          return { valid: false, reason: "API-key headers must use a server-side {{secret:NAME}} reference." };
        }
      }
    }
    if (item.body !== undefined && containsUnreferencedSecret(item.body)) {
      return { valid: false, reason: "Sensitive request fields must use server-side {{secret:NAME}} references." };
    }
    if (item.body !== undefined && item.method === "GET") {
      return { valid: false, reason: "GET requests cannot include a request body." };
    }
    if (item.body !== undefined) {
      try {
        if (new TextEncoder().encode(JSON.stringify(item.body)).byteLength > MAX_REQUEST_BODY_BYTES) {
          return { valid: false, reason: "Request body exceeds the 10 KB limit." };
        }
      } catch {
        return { valid: false, reason: "Request body must be valid JSON data." };
      }
    }
  }

  return { valid: true, requests: plan.requests as unknown as TestHttpRequest[] };
}

function readJsonPath(value: unknown, path: string): { found: boolean; value?: unknown } {
  const normalized = path.startsWith("$") ? path.slice(1) : path;
  const tokens = normalized.match(/\.([A-Za-z0-9_-]+)|\[(\d+)\]/g) || [];
  if (tokens.join("") !== normalized) return { found: false };
  let current: unknown = value;
  for (const token of tokens) {
    if (token.startsWith(".")) {
      const key = token.slice(1);
      if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, key)) return { found: false };
      current = current[key];
    } else {
      const index = Number(token.slice(1, -1));
      if (!Array.isArray(current) || index >= current.length) return { found: false };
      current = current[index];
    }
  }
  return { found: true, value: current };
}

async function readBoundedResponse(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BODY_BYTES) {
        await reader.cancel();
        throw new Error("Target response exceeded the 64 KB limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

async function executeRequest(
  request: TestHttpRequest,
  target: URL,
  allowedPrefixes: string[],
  env: RunnerEnvironment,
  secretPrefix: string,
  legacySecretPrefix: string | undefined,
  fetchImpl: typeof fetch
): Promise<RequestResult> {
  let url: URL;
  try {
    url = new URL(request.path, target);
  } catch {
    return {
      method: request.method,
      path: request.path,
      statusCode: 0,
      expectedStatus: request.expect.status,
      passed: false,
      detail: "Request path is invalid."
    };
  }
  if (url.origin !== target.origin || !isAllowedPath(url.pathname, allowedPrefixes)) {
    return {
      method: request.method,
      path: request.path,
      statusCode: 0,
      expectedStatus: request.expect.status,
      passed: false,
      detail: "Request path is outside the server-configured allowlist; no network request was sent."
    };
  }

  try {
    const resolvedHeaders = resolveSecrets(request.headers || {}, env, secretPrefix, legacySecretPrefix) as Record<string, string>;
    const headers = new Headers(resolvedHeaders);
    let body: string | undefined;
    if (request.body !== undefined) {
      const resolvedBody = resolveSecrets(request.body, env, secretPrefix, legacySecretPrefix);
      body = JSON.stringify(resolvedBody);
      if (new TextEncoder().encode(body).byteLength > MAX_REQUEST_BODY_BYTES) {
        throw new Error("Resolved request body exceeds the 10 KB limit.");
      }
      if (!headers.has("content-type")) headers.set("content-type", "application/json");
    }

    const response = await fetchImpl(url, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    const contentLength = Number(response.headers.get("content-length") || "0");
    if (contentLength > MAX_RESPONSE_BODY_BYTES) {
      throw new Error("Target response exceeded the 64 KB limit.");
    }
    const responseText = await readBoundedResponse(response);
    if (response.status !== request.expect.status) {
      return {
        method: request.method,
        path: request.path,
        statusCode: response.status,
        expectedStatus: request.expect.status,
        passed: false,
        detail: "Expected HTTP " + request.expect.status + " but received HTTP " + response.status + "."
      };
    }
    if (request.expect.jsonPath) {
      const text = responseText;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return {
          method: request.method,
          path: request.path,
          statusCode: response.status,
          expectedStatus: request.expect.status,
          passed: false,
          detail: "Target returned a non-JSON response for a JSON assertion."
        };
      }
      const actual = readJsonPath(parsed, request.expect.jsonPath);
      if (request.expect.exists !== undefined && actual.found !== request.expect.exists) {
        return {
          method: request.method,
          path: request.path,
          statusCode: response.status,
          expectedStatus: request.expect.status,
          passed: false,
          detail: "JSON path existence assertion failed."
        };
      }
      if (!actual.found && (request.expect.equals !== undefined || request.expect.contains !== undefined)) {
        return {
          method: request.method,
          path: request.path,
          statusCode: response.status,
          expectedStatus: request.expect.status,
          passed: false,
          detail: "Expected JSON path was not present in the response."
        };
      }
      if (request.expect.equals !== undefined && actual.value !== request.expect.equals) {
        return {
          method: request.method,
          path: request.path,
          statusCode: response.status,
          expectedStatus: request.expect.status,
          passed: false,
          detail: "JSON value did not match the expected value."
        };
      }
      if (request.expect.contains !== undefined && (typeof actual.value !== "string" || !actual.value.includes(request.expect.contains))) {
        return {
          method: request.method,
          path: request.path,
          statusCode: response.status,
          expectedStatus: request.expect.status,
          passed: false,
          detail: "JSON value did not contain the expected text."
        };
      }
    }

    return {
      method: request.method,
      path: request.path,
      statusCode: response.status,
      expectedStatus: request.expect.status,
      passed: true,
      detail: "HTTP status and configured response assertions matched."
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed.";
    return {
      method: request.method,
      path: request.path,
      statusCode: 0,
      expectedStatus: request.expect.status,
      passed: false,
      detail: message.toLowerCase().includes("timeout") || message.toLowerCase().includes("timed out")
        ? "Request timed out."
        : message.startsWith("A required server-side test secret")
          ? message
          : message
    };
  }
}

export async function executeTestSuite(options: RunnerOptions): Promise<SuiteResult> {
  const now = options.now || Date.now;
  const startedAt = now();
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const targetProfile: RunnerTargetProfile = options.targetProfile || "external";
  const config = getRunnerConfig(env, targetProfile);
  const cases = Array.isArray(options.cases) ? options.cases.slice(0, MAX_CASES) : [];

  const results: CaseResult[] = [];
  const logs: string[] = [];
  let totalRequestsUsed = 0;

  for (const testCase of cases) {
    const caseStartedAt = now();
    const caseId = typeof testCase?.id === "string" ? testCase.id.slice(0, 100) : "unknown";
    const title = typeof testCase?.title === "string" ? testCase.title.slice(0, 300) : "Untitled test";
    if (config.error) {
      results.push({
        id: caseId,
        title,
        status: "Blocked",
        durationMs: 0,
        detail: config.error,
        requests: []
      });
      logs.push("[Blocked] " + title + ": " + config.error);
      continue;
    }

    const plan = validatePlan(testCase?.executionPlan, targetProfile);
    if (plan.valid === false) {
      results.push({
        id: caseId,
        title,
        status: "Blocked",
        durationMs: 0,
        detail: plan.reason,
        requests: []
      });
      logs.push("[Blocked] " + title + ": " + plan.reason);
      continue;
    }

    const requestResults: RequestResult[] = [];
    let caseStatus: ExecutionStatus = "Passed";
    let detail = "All configured API assertions passed.";
    if (plan.requests.length > MAX_TOTAL_REQUESTS - totalRequestsUsed) {
      results.push({
        id: caseId,
        title,
        status: "Blocked",
        durationMs: 0,
        detail: "The suite request budget is exhausted. Split this suite or reduce the number of requests.",
        requests: []
      });
      logs.push("[Blocked] " + title + ": suite request budget exhausted.");
      continue;
    }
    for (const request of plan.requests) {
      totalRequestsUsed += 1;
      const result = await executeRequest(
        request,
        config.target,
        config.allowedPrefixes,
        env,
        config.secretPrefix,
        config.legacySecretPrefix,
        fetchImpl
      );
      requestResults.push(result);
      const requestOutcome = result.passed ? "Passed" :
        result.detail === "Request timed out." ? "Timeout" :
        result.detail.startsWith("Request path is outside") ||
        result.detail.startsWith("A required server-side test secret") ? "Blocked" : "Failed";
      logs.push(
        "[" + requestOutcome + "] " +
        title + ": " + request.method + " " + result.path +
        " -> HTTP " + (result.statusCode || "no response") +
        " (expected " + result.expectedStatus + "). " + result.detail
      );
      if (!result.passed) {
        caseStatus = result.detail === "Request timed out." ? "Timeout" :
          result.detail.startsWith("Request path is outside") ||
          result.detail.startsWith("A required server-side test secret") ? "Blocked" : "Failed";
        detail = result.detail;
        break;
      }
    }

    results.push({
      id: caseId,
      title,
      status: caseStatus,
      durationMs: Math.max(0, now() - caseStartedAt),
      detail,
      requests: requestResults
    });
  }

  const passed = results.filter((item) => item.status === "Passed").length;
  const failed = results.filter((item) => item.status === "Failed" || item.status === "Timeout").length;
  const blocked = results.filter((item) => item.status === "Blocked").length;
  const status: ExecutionStatus = failed > 0
    ? (results.some((item) => item.status === "Timeout") ? "Timeout" : "Failed")
    : blocked > 0
      ? "Blocked"
      : results.length > 0 && passed === results.length
        ? "Passed"
        : "Blocked";
  const durationMs = Math.max(0, now() - startedAt);
  const summary = passed + " passed, " + failed + " failed, " + blocked + " blocked.";
  logs.unshift("> " + summary + " Total duration: " + durationMs + " ms.");
  return { status, durationMs, passed, failed, blocked, cases: results, logs, summary };
}
