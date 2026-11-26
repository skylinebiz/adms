const BASE = "/api/admin";

export class ApiError extends Error {
  status: number;
  details?: unknown;
  // Machine-readable reason some endpoints add (e.g. EMAIL_NOT_VERIFIED).
  code?: string;
  constructor(status: number, message: string, details?: unknown, code?: string) {
    super(message);
    this.status = status;
    this.details = details;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new ApiError(res.status, body?.error ?? res.statusText, body?.details, body?.code);
  }
  return body as T;
}

const get = <T>(path: string) => request<T>(path);
const post = <T>(path: string, data?: unknown) =>
  request<T>(path, { method: "POST", body: data ? JSON.stringify(data) : undefined });
const patch = <T>(path: string, data?: unknown) =>
  request<T>(path, { method: "PATCH", body: data ? JSON.stringify(data) : undefined });
const del = <T>(path: string) => request<T>(path, { method: "DELETE" });

function buildQuery(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== "") as [string, string][]
  ).toString();
  return q ? `?${q}` : "";
}

export interface PageParams {
  page?: number;
  pageSize?: number;
}

// Server-side datatable query: pagination + sort + free-text search. The
// backend ignores a sortBy it doesn't recognise (see src/utils/datatable.ts).
export interface TableParams extends PageParams {
  sortBy?: string;
  sortDir?: "asc" | "desc";
  search?: string;
}

// Public - no session required, so the login/signup screens can show it too.
export function getVersion() {
  return get<{ version: string }>("/version");
}

export interface Paginated<T> {
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminUserSummary {
  id: string;
  email: string;
  role: "SUPER_ADMIN" | "COMPANY_ADMIN";
  companyId: string | null;
  mustChangePassword: boolean;
  // Only on the admin-users list; null until the email is verified.
  emailVerifiedAt?: string | null;
  createdAt?: string;
}

export interface Company {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
  _count?: { devices: number; adminUsers: number };
}

export interface CompanyOption {
  id: string;
  name: string;
  slug: string;
}

export interface Device {
  id: string;
  companyId: string;
  serialNumber: string;
  label: string | null;
  status: "UNKNOWN" | "ONLINE" | "OFFLINE";
  lastSeenAt: string | null;
  webhookUrl?: string | null;
  webhookUrlMasked?: string | null;
  webhookSecret?: string | null;
  webhookEnabled: boolean;
  webhookHeaders?: Record<string, string> | null;
  webhookBodyTemplate?: unknown | null;
  // Absent in list responses (masked out); when present (detail view),
  // always a real string - mandatory on every device now.
  deviceSecret?: string;
  // Mandatory on every device now - always a real IANA zone name.
  timezone: string;
  createdAt: string;
  company?: { id: string; name: string; slug: string };
}

export interface DeviceOption {
  id: string;
  serialNumber: string;
  label: string | null;
  companyId: string;
}

export interface DeviceCommandLog {
  id: string;
  command: string;
  status: "PENDING" | "SENT" | "ACKED" | "FAILED";
  response: string | null;
  createdAt: string;
  sentAt: string | null;
  ackedAt: string | null;
}

export interface DeviceRawLog {
  id: string;
  deviceId: string;
  endpoint: string;
  method: string;
  table: string | null;
  query: string | null;
  headers: string | null;
  createdAt: string;
  bodySize: number;
}

// Single-entry fetch includes the (potentially large) body, which the list omits.
export type DeviceRawLogDetail = Omit<DeviceRawLog, "bodySize"> & { rawBody: string | null };

export interface RawRequestLog {
  id: string;
  serialNumber: string | null;
  endpoint: string;
  method: string;
  query: string | null;
  headers: string | null;
  createdAt: string;
  bodySize: number;
}

// Single-entry fetch includes the (potentially large) body, which the list omits.
export type RawRequestLogDetail = Omit<RawRequestLog, "bodySize"> & { rawBody: string | null };

export interface PlatformSettings {
  id: string;
  dataRetentionDays: number;
  webhookMaxAttempts: number;
  webhookTimeoutMs: number;
  signupsEnabled: boolean;
  publicBaseUrl: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpSecurity: SmtpSecurity | null;
  smtpUser: string | null;
  smtpFromEmail: string | null;
  smtpFromName: string | null;
  // Secrets are never returned, only whether they're set.
  smtpPasswordSet: boolean;
  turnstileSiteKey: string | null;
  turnstileSecretKeySet: boolean;
  // SMTP and public URL both set - required for public signups.
  mailConfigured: boolean;
  updatedAt: string;
}

export type SmtpSecurity = "ssl" | "starttls" | "none";

export interface SmtpFields {
  smtpHost: string | null;
  smtpPort: number | null;
  smtpSecurity: SmtpSecurity | null;
  smtpUser: string | null;
  // Omit to keep the stored password; null clears it.
  smtpPassword?: string | null;
  smtpFromEmail: string | null;
  smtpFromName: string | null;
}

export interface SettingsUpdate extends Partial<SmtpFields> {
  dataRetentionDays?: number;
  webhookMaxAttempts?: number;
  webhookTimeoutMs?: number;
  signupsEnabled?: boolean;
  publicBaseUrl?: string | null;
  turnstileSiteKey?: string | null;
  // Omit to keep the stored key; null clears it.
  turnstileSecretKey?: string | null;
}

export interface WebhookTemplate {
  id: string;
  name: string;
  description: string;
  urlPlaceholder: string;
  headers: Record<string, string>;
  bodyTemplate: unknown;
  helpText: string;
}

export interface TestWebhookResult {
  sentBody: unknown;
  sentHeaders: Record<string, string>;
  result: {
    success: boolean;
    statusCode: number | null;
    responseBody: string | null;
    error: string | null;
  };
}

export interface PunchRecord {
  id: string;
  deviceId: string;
  devicePin: string;
  punchTime: string;
  punchTimeUtc: string | null;
  status: number;
  verifyMode: number;
  workCode: string | null;
  rawLine: string;
  receivedAt: string;
  webhookDelivered: boolean;
  webhookAttempts: number;
  nextAttemptAt: string;
  lastWebhookError: string | null;
  webhookDeliveredAt: string | null;
  webhookHeld: boolean;
  webhookStatus: "delivered" | "pending" | "failed" | "not_applicable";
  // Whether the owning device currently has an active (enabled + URL set)
  // webhook - drives whether "Retry now" is clickable, since retrying
  // without one just queues the record without the worker ever picking it
  // back up.
  canRetry: boolean;
  device?: { id: string; serialNumber: string; label: string | null; companyId: string };
}

export interface WebhookDelivery {
  id: string;
  punchRecordId: string;
  url: string;
  attempt: number;
  statusCode: number | null;
  responseBody: string | null;
  delivered: boolean;
  error: string | null;
  // Null on deliveries recorded before this was captured - nothing to
  // backfill them with, the request they made is simply gone.
  requestBody: string | null;
  requestHeaders: string | null;
  createdAt: string;
}

export const api = {
  login: (email: string, password: string) => post<{ user: AdminUserSummary }>("/auth/login", { email, password }),
  // Public - no session required.
  getSignupStatus: () => get<{ signupsEnabled: boolean; turnstileSiteKey: string | null; passwordResetEnabled: boolean }>(
      "/auth/signup-status"
    ),
  signup: (data: {
    companyName: string;
    slug: string;
    email: string;
    password: string;
    turnstileToken?: string;
    website?: string;
  }) => post<{ verificationRequired: true; email: string }>("/auth/signup", data),
  verifyEmail: (token: string) => post<{ user: AdminUserSummary }>("/auth/verify-email", { token }),
  resendVerification: (email: string, password: string) =>
    post<{ ok: true }>("/auth/resend-verification", { email, password }),
  forgotPassword: (email: string) => post<{ ok: true; message: string }>("/auth/forgot-password", { email }),
  resetPassword: (token: string, password: string) =>
    post<{ user: AdminUserSummary }>("/auth/reset-password", { token, password }),
  logout: () => post<{ ok: true }>("/auth/logout"),
  me: () => get<{ user: AdminUserSummary }>("/auth/me"),
  changePassword: (currentPassword: string, newPassword: string) =>
    patch<{ ok: true }>("/auth/me/password", { currentPassword, newPassword }),

  listCompanies: (params: TableParams = {}) =>
    get<{ companies: Company[] } & Paginated<Company>>(`/companies${buildQuery({ ...params })}`),
  listCompanyOptions: () => get<{ companies: CompanyOption[] }>("/companies/options"),
  createCompany: (data: { name: string; slug: string }) => post<{ company: Company }>("/companies", data),
  // slug is fixed at creation - changing it would orphan every device
  // already pointed at that URL - so only `name` can be patched.
  updateCompany: (id: string, data: { name: string }) => patch<{ company: Company }>(`/companies/${id}`, data),
  deleteCompany: (id: string) => del<{ ok: true }>(`/companies/${id}`),

  listAdminUsers: (params: { companyId?: string; role?: string } & TableParams = {}) =>
    get<{ adminUsers: AdminUserSummary[] } & Paginated<AdminUserSummary>>(`/admin-users${buildQuery({ ...params })}`),
  createAdminUser: (data: { email: string; password: string; role: string; companyId: string | null }) =>
    post<{ adminUser: AdminUserSummary }>("/admin-users", data),
  updateAdminUser: (id: string, data: Partial<{ email: string; role: string; companyId: string | null }>) =>
    patch<{ adminUser: AdminUserSummary }>(`/admin-users/${id}`, data),
  deleteAdminUser: (id: string) => del<{ ok: true }>(`/admin-users/${id}`),
  resetAdminUserPassword: (id: string, newPassword: string) =>
    post<{ ok: true }>(`/admin-users/${id}/reset-password`, { newPassword }),

  listDevices: (params: { companyId?: string; status?: string } & TableParams = {}) =>
    get<{ devices: Device[] } & Paginated<Device>>(`/devices${buildQuery({ ...params })}`),
  listDeviceOptions: (companyId?: string) =>
    get<{ devices: DeviceOption[] }>(`/devices/options${buildQuery({ companyId })}`),
  getDevice: (id: string) => get<{ device: Device }>(`/devices/${id}`),
  updateDevice: (
    id: string,
    data: Partial<{
      label: string;
      deviceSecret: string;
      timezone: string;
      webhookUrl: string | null;
      webhookEnabled: boolean;
      webhookHeaders: Record<string, string> | null;
      webhookBodyTemplate: unknown | null;
      regenerateSecret: boolean;
    }>
  ) => patch<{ device: Device }>(`/devices/${id}`, data),
  deleteDevice: (id: string) => del<{ ok: true }>(`/devices/${id}`),
  testWebhook: (
    id: string,
    overrides: {
      url?: string;
      secret?: string | null;
      headers?: Record<string, string> | null;
      bodyTemplate?: unknown | null;
    }
  ) => post<TestWebhookResult>(`/devices/${id}/test-webhook`, overrides),
  listUnregisteredPings: (params: TableParams = {}) =>
    get<
      {
        pings: {
          serialNumber: string;
          pingCount: number;
          lastSeenAt: string;
          secret: string | null;
          companyId: string | null;
          company: { id: string; name: string; slug: string } | null;
        }[];
      } & Paginated<unknown>
    >(`/devices/unregistered-pings${buildQuery({ ...params })}`),
  claimDevice: (data: { serialNumber: string; companyId: string; label?: string; timezone: string }) =>
    post<{ device: Device }>("/devices/claim", data),
  deleteUnregisteredPing: (serialNumber: string) =>
    del<{ ok: true; deleted: number }>(`/devices/unregistered-pings/${encodeURIComponent(serialNumber)}`),
  deleteUnregisteredPingsBulk: (serialNumbers: string[]) =>
    post<{ ok: true; deleted: number }>("/devices/unregistered-pings/delete-bulk", { serialNumbers }),
  getDeviceRawLogs: (deviceId: string, params: { table?: string } & TableParams = {}) =>
    get<{ logs: DeviceRawLog[] } & Paginated<DeviceRawLog>>(
      `/devices/${deviceId}/raw-logs${buildQuery({ ...params })}`
    ),
  getDeviceRawLog: (deviceId: string, logId: string) =>
    get<{ log: DeviceRawLogDetail }>(`/devices/${deviceId}/raw-logs/${logId}`),
  sendDeviceCommand: (deviceId: string, command: string) =>
    post<{ command: DeviceCommandLog }>(`/devices/${deviceId}/commands`, { command }),
  listDeviceCommands: (deviceId: string) => get<{ commands: DeviceCommandLog[] }>(`/devices/${deviceId}/commands`),
  listWebhookTemplates: () => get<{ templates: WebhookTemplate[] }>("/webhook-templates"),

  listRawRequests: (params: { serialNumber?: string; endpoint?: string } & TableParams = {}) =>
    get<{ requests: RawRequestLog[] } & Paginated<RawRequestLog>>(`/raw-requests${buildQuery({ ...params })}`),

  getRawRequest: (id: string) => get<{ request: RawRequestLogDetail }>(`/raw-requests/${id}`),

  listPunchRecords: (params: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return get<{ records: PunchRecord[]; total: number; page: number; pageSize: number }>(
      `/punch-records${q ? `?${q}` : ""}`
    );
  },
  listFailedPunchRecords: (params: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return get<{ records: PunchRecord[]; total: number; page: number; pageSize: number }>(
      `/punch-records/failed${q ? `?${q}` : ""}`
    );
  },
  getDeliveries: (punchRecordId: string, params: PageParams = {}) =>
    get<{ punchRecord: PunchRecord; deliveries: WebhookDelivery[] } & Paginated<WebhookDelivery>>(
      `/punch-records/${punchRecordId}/deliveries${buildQuery({ page: params.page, pageSize: params.pageSize })}`
    ),
  retryPunchRecord: (id: string) => post<{ ok: true }>(`/punch-records/${id}/retry`),
  retryBulk: (ids: string[]) => post<{ ok: true; retried: number }>("/punch-records/retry-bulk", { ids }),
  deletePunchRecord: (id: string) => del<{ ok: true }>(`/punch-records/${id}`),
  deletePunchRecordsBulk: (ids: string[]) =>
    post<{ ok: true; deleted: number }>("/punch-records/delete-bulk", { ids }),

  deleteDeviceRawLog: (deviceId: string, logId: string) =>
    del<{ ok: true }>(`/devices/${deviceId}/raw-logs/${logId}`),
  deleteDeviceRawLogsBulk: (deviceId: string, ids: string[]) =>
    post<{ ok: true; deleted: number }>(`/devices/${deviceId}/raw-logs/delete-bulk`, { ids }),

  deleteRawRequest: (id: string) => del<{ ok: true }>(`/raw-requests/${id}`),
  deleteRawRequestsBulk: (ids: string[]) =>
    post<{ ok: true; deleted: number }>("/raw-requests/delete-bulk", { ids }),

  getSettings: () => get<{ settings: PlatformSettings }>("/settings"),
  updateSettings: (data: SettingsUpdate) => patch<{ settings: PlatformSettings }>("/settings", data),
  // Sends a real email with unsaved SMTP values (to the signed-in super admin by default).
  testSmtp: (data: SmtpFields & { smtpHost: string; smtpPort: number; to?: string }) =>
    post<{ ok: true; to: string }>("/settings/smtp/test", data),
};
