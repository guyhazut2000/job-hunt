import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  job: {
    id: "j1",
    title: "Backend Engineer",
    applyUrl: "https://jobs.example/backend",
    company: { name: "Acme" },
  } as { id: string; title: string; applyUrl: string; company: { name: string } } | null,
  existing: null as { id: string; status: string; statusChangedAt: Date; appliedAt: Date | null } | null,
  created: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/session", () => ({ requireUser: async () => ({ id: "u1", email: "g@example.com" }) }));
vi.mock("@/lib/cv-standard/server", () => ({
  requireCvStandard: async () => ({ ok: false, stored: { passed: false, pages: 2, blocking: ["onePage"] } }),
}));
vi.mock("@/lib/db", () => ({
  db: {
    job: {
      findUnique: async () => st.job,
      findFirst: async () => null,
    },
    company: { findMany: async () => [] },
    application: {
      findUnique: async () => st.existing,
      findFirst: async () => null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        st.created.push(data);
        return { id: "created-1" };
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        st.updated.push(data);
        return { id: st.existing?.id ?? "updated" };
      },
    },
  },
}));
vi.mock("@/lib/email/auto-apply", () => ({
  logStatusChange: async () => {},
  loadApps: async () => [],
  backfillApplicationLink: async () => {},
}));
vi.mock("@/lib/analytics", () => ({ track: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/auth", () => ({ signIn: async () => {}, signOut: async () => {} }));
vi.mock("next-auth", () => ({ AuthError: class extends Error {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("@/lib/ai", () => ({ guardedLLM: async () => null }));

const { markJobApplied, addManualApplication } = await import("@/app/actions");

describe("markJobApplied", () => {
  beforeEach(() => {
    st.job = {
      id: "j1",
      title: "Backend Engineer",
      applyUrl: "https://jobs.example/backend",
      company: { name: "Acme" },
    };
    st.existing = null;
    st.created = [];
    st.updated = [];
  });

  it("records APPLIED in one step when the CV is longer than one page and nothing is tailored", async () => {
    await expect(markJobApplied("j1")).resolves.toBeUndefined();
    expect(st.created).toHaveLength(1);
    expect(st.created[0]).toMatchObject({
      userId: "u1",
      jobId: "j1",
      status: "APPLIED",
      title: "Backend Engineer",
      company: "Acme",
    });
    expect(st.updated).toHaveLength(0);
  });

  it("promotes a saved job to APPLIED without a tailored CV", async () => {
    st.existing = { id: "a1", status: "SAVED", statusChangedAt: new Date(), appliedAt: null };
    await markJobApplied("j1");
    expect(st.created).toHaveLength(0);
    expect(st.updated[0]).toMatchObject({ status: "APPLIED" });
  });

  it("leaves a job that is already applied unchanged", async () => {
    st.existing = { id: "a1", status: "APPLIED", statusChangedAt: new Date(), appliedAt: new Date() };
    await markJobApplied("j1");
    expect(st.created).toHaveLength(0);
    expect(st.updated).toHaveLength(0);
  });
});

describe("addManualApplication", () => {
  beforeEach(() => {
    st.created = [];
    st.updated = [];
  });

  it("records a hand-entered submission even when the CV standard fails", async () => {
    const fd = new FormData();
    fd.set("title", "Backend Engineer");
    fd.set("company", "Acme");
    fd.set("status", "APPLIED");
    await expect(addManualApplication(undefined, fd)).resolves.toEqual({ ok: true });
    expect(st.created[0]).toMatchObject({ status: "APPLIED", title: "Backend Engineer", company: "Acme" });
  });
});
