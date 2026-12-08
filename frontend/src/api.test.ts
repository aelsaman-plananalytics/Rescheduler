import { describe, expect, it } from "vitest";

import { toInstant } from "./api";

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
