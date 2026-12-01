/**
 * Partner application API service.
 * Connects to the RAG backend API (gomzi-nutrition-rag-api), storing applications
 * in both the New RAG Admin Pro-Partner Portal and the Old Admin inquiry panel,
 * with Email OTP verification via `/public/v1/inquiry-otp/*`.
 */

const DEFAULT_TIMEOUT_MS = 20000;

export function getApiBaseUrl() {
  const configured = (
    import.meta.env?.VITE_API_URL ||
    import.meta.env?.VITE_API_BASE_URL ||
    ""
  ).trim();
  if (configured) return configured.replace(/\/+$/, "");
  const isLocalHost =
    typeof window !== "undefined" &&
    ["localhost", "127.0.0.1"].includes(window.location.hostname);
  return isLocalHost ? "http://localhost:3005" : "https://api.ragnutrition.in";
}

export function normalizePhoneInput(raw) {
  let digits = String(raw || "").replace(/\D+/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

/**
 * Resolves a sales/partner referral code (?ref=...) for attribution display.
 */
export async function fetchReferrer(refCode, options = {}) {
  const cleanRef = String(refCode || "").trim();
  if (!cleanRef) return null;
  const apiBase = (options.apiBaseUrl || getApiBaseUrl()).replace(/\/+$/, "");

  try {
    const res = await fetch(
      `${apiBase}/pro-partner/v1/apply?ref=${encodeURIComponent(cleanRef)}`
    );
    if (!res.ok) return null;
    const json = await res.json();
    return json?.referrer || null;
  } catch {
    return null;
  }
}

/**
 * Sends a 6-digit verification OTP to the applicant's email before final submission.
 */
export async function sendInquiryOtp({ email, name }, options = {}) {
  const apiBase = (options.apiBaseUrl || getApiBaseUrl()).replace(/\/+$/, "");
  const res = await fetch(`${apiBase}/public/v1/inquiry-otp/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: String(email || "").trim().toLowerCase(),
      name: String(name || "").trim() || "Applicant",
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || Number(json?.status) >= 400) {
    throw new Error(
      json?.message || `Failed to send verification OTP (HTTP ${res.status})`
    );
  }
  const data = json?.data || json || {};
  return {
    verification_id: data.verification_id || "",
    dev_otp: data.dev_otp || "",
    message: json?.message || "",
  };
}

/**
 * Verifies the 6-digit OTP entered by the applicant.
 */
export async function verifyInquiryOtp({ verification_id, otp }, options = {}) {
  const apiBase = (options.apiBaseUrl || getApiBaseUrl()).replace(/\/+$/, "");
  const res = await fetch(`${apiBase}/public/v1/inquiry-otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      verification_id: String(verification_id || "").trim(),
      otp: String(otp || "").trim(),
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || Number(json?.status) >= 400) {
    throw new Error(json?.message || "Invalid or expired OTP. Please try again.");
  }
  return json;
}

/**
 * Submits short Pro-Partner application data to `/pro-partner/v1/apply`,
 * which writes to the New RAG Admin leads store and mirrors to Old Admin.
 *
 * @param {Object|FormData} formInput - Plain payload or FormData matching Pro-Partner fields.
 * @param {Object} [options] - Optional overrides (`apiBaseUrl`, `timeoutMs`).
 * @returns {Promise<Object>} Resolves with JSON response on success.
 */
export async function submitApplication(formInput, options = {}) {
  const apiBase = (options.apiBaseUrl || getApiBaseUrl()).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;

  const readField = (key, fallbackKey) => {
    if (formInput instanceof FormData) {
      return (
        formInput.get(key)?.toString() ||
        (fallbackKey ? formInput.get(fallbackKey)?.toString() : "") ||
        ""
      ).trim();
    }
    return String(
      formInput?.[key] ?? (fallbackKey ? formInput?.[fallbackKey] : "") ?? ""
    ).trim();
  };

  const verificationId = readField("verification_id");
  const emailVerifiedRaw =
    formInput instanceof FormData
      ? formInput.get("email_verified")
      : formInput?.email_verified;

  const payload = {
    name: readField("name", "fullName"),
    phone: normalizePhoneInput(readField("phone", "mobile")),
    email: readField("email").toLowerCase(),
    city: readField("city"),
    instagram: readField("instagram"),
    clients_range: readField("clients_range", "activeClients"),
    certified: readField("certified") || "Yes",
    institute: readField("institute", "certifyingInstitute"),
    ref: readField("ref", "ref_code") || undefined,
    source: readField("source") || undefined,
    verification_id: verificationId || undefined,
    email_verified: Boolean(emailVerifiedRaw || verificationId),
    applied_from: "gomzi-partner-landing",
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${apiBase}/pro-partner/v1/apply`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      const message =
        data?.message ||
        data?.error ||
        `Application submission failed (HTTP ${res.status})`;
      const error = new Error(message);
      error.status = res.status;
      error.payload = data;
      throw error;
    }

    return data;
  } catch (err) {
    clearTimeout(timeoutId);

    if (err.name === "AbortError") {
      throw new Error(
        `Request timed out after ${timeoutMs / 1000} seconds. Please check your network connection and retry.`
      );
    }

    if (typeof window !== "undefined" && window.reportError) {
      window.reportError(err);
    }

    throw err;
  }
}
