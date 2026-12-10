import { afterEach, describe, expect, it, vi } from "vitest";

import { runCriticalForce, toInstant } from "./api";

describe("the instant a picked day is sent as", () => {
  it("is the start of the day for a start", () => {
    expect(toInstant("2027-01-06", "start")).toBe("2027-01-06T00:00:00");
  });

  it("is the end of the day for a finish", () => {
    // The backend snaps a finish back to the last working instant at or
    // before what it is sent. Sent the start of Wednesday, that is Tuesday.
    expect(toInstant("2027-01-06", "finish")).toBe("2027-01-07T00:00:00");
  });

  it("crosses a month end", () => {
    expect(toInstant("2027-01-31", "finish")).toBe("2027-02-01T00:00:00");
  });
});

describe("a critical force run", () => {
  const job = (over: Record<string, unknown>) => ({
    id: "j1",
    milestone_id: "m",
    status: "running",
    done: 0,
    total: 3,
    result: null,
    error: null,
    ...over,
  });
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  afterEach(() => vi.unstubAllGlobals());

  it("starts a job, reports progress, and resolves to the result", async () => {
    const result = { milestone_code: "PA-1730" };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply(job({}), 202))
      .mockResolvedValueOnce(reply(job({ done: 2 })))
      .mockResolvedValueOnce(reply(job({ status: "done", done: 3, result })));
    vi.stubGlobal("fetch", fetch);
    const seen: string[] = [];

    const out = await runCriticalForce("p", "m", {
      onStart: (id) => seen.push(`start ${id}`),
      onProgress: (done, total) => seen.push(`${done}/${total}`),
    }, 0);

    expect(out).toEqual(result);
    expect(seen).toEqual(["start j1", "0/3", "2/3"]);
    expect(fetch.mock.calls[0]).toEqual(["/api/programmes/p/critical-force/m", { method: "POST" }]);
    expect(fetch.mock.calls[1][0]).toBe("/api/critical-force/jobs/j1");
  });

  it("stops watching when told to", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(job({}), 202));
    vi.stubGlobal("fetch", fetch);
    expect(await runCriticalForce("p", "m", { isStopped: () => true }, 0)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("resolves to null for a cancelled run", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(reply(job({ status: "cancelled" }), 202)));
    expect(await runCriticalForce("p", "m", {}, 0)).toBeNull();
  });

  it("throws the server's reason for a failed run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(reply(job({ status: "failed", error: "circular logic" }), 202)),
    );
    await expect(runCriticalForce("p", "m", {}, 0)).rejects.toThrow("circular logic");
  });

  it("throws a refused pick without starting anything", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(reply({ detail: "PA-100 is not a milestone" }, 422)),
    );
    await expect(runCriticalForce("p", "m", {}, 0)).rejects.toThrow("PA-100 is not a milestone");
  });
});
