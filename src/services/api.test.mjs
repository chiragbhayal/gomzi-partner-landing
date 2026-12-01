import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchReferrer,
  getApiBaseUrl,
  normalizePhoneInput,
  sendInquiryOtp,
  submitApplication,
  verifyInquiryOtp,
} from "./api.js";

test("normalizePhoneInput strips country code and formatting to 10 digits", () => {
  assert.equal(normalizePhoneInput("+91 98765 43210"), "9876543210");
  assert.equal(normalizePhoneInput("09876543210"), "9876543210");
  assert.equal(normalizePhoneInput("98765-43210"), "9876543210");
});

test("getApiBaseUrl falls back cleanly outside browser", () => {
  assert.equal(getApiBaseUrl(), "https://api.ragnutrition.in");
});

test("fetchReferrer, OTP send/verify, and submitApplication call expected endpoints", async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || "GET", body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes("/pro-partner/v1/apply?ref=yash")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, referrer: { name: "Yash Sales", role: "sales", ref_code: "yash" } }),
      };
    }
    if (url.endsWith("/public/v1/inquiry-otp/send")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: 200, data: { verification_id: "ver-123", dev_otp: "654321" } }),
      };
    }
    if (url.endsWith("/public/v1/inquiry-otp/verify")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: 200, message: "OTP verified successfully" }),
      };
    }
    if (url.endsWith("/pro-partner/v1/apply") && opts.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          ok: true,
          lead: { id: 99, stage: "new" },
          contact_inquiry_id: "inq-99",
          referrer: { name: "Yash Sales", ref_code: "yash" },
        }),
      };
    }
    return { ok: false, status: 404, json: async () => ({ message: "Not found" }) };
  };

  try {
    const ref = await fetchReferrer("yash", { apiBaseUrl: "http://localhost:3005" });
    assert.equal(ref.name, "Yash Sales");

    const otp = await sendInquiryOtp(
      { email: "TRNR@example.com", name: "Coach Test" },
      { apiBaseUrl: "http://localhost:3005" }
    );
    assert.equal(otp.verification_id, "ver-123");
    assert.equal(otp.dev_otp, "654321");

    const verified = await verifyInquiryOtp(
      { verification_id: "ver-123", otp: "654321" },
      { apiBaseUrl: "http://localhost:3005" }
    );
    assert.equal(verified.status, 200);

    const submitted = await submitApplication(
      {
        name: "Coach Test",
        email: "TRNR@example.com",
        phone: "+91 98765 43210",
        city: "Surat",
        instagram: "@coachtest",
        certified: "Yes",
        institute: "FGIIT",
        clients_range: "11-25",
        ref: "yash",
        verification_id: "ver-123",
        email_verified: true,
      },
      { apiBaseUrl: "http://localhost:3005" }
    );
    assert.equal(submitted.lead.id, 99);
    assert.equal(submitted.contact_inquiry_id, "inq-99");
    assert.equal(calls[3].body.phone, "9876543210");
    assert.equal(calls[3].body.email, "trnr@example.com");
    assert.equal(calls[3].body.applied_from, "gomzi-partner-landing");
    assert.equal(calls[3].body.email_verified, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});
