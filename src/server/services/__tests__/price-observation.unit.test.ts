import { describe, expect, it } from "vitest";
import { upsertPriceAlertRuleSchema } from "@/server/services/price-alert-rule.service";
import {
  computeObservedAgeDays,
  computePriceComparison,
  evaluatePriceAlertRule,
  listPriceObservationsQuerySchema,
  parseObservedDateOnly,
  recordPriceObservationSchema,
} from "@/server/services/price-observation.service";

describe("price-observation pure logic", () => {
  it("computes integer minor delta and percentage change cleanly", () => {
    const result = computePriceComparison(55000, {
      id: "obs-1",
      unitPriceMinor: 50000,
      observedAt: new Date(Date.UTC(2027, 0, 1)),
    });

    expect(result).toEqual({
      priorObservationId: "obs-1",
      priorUnitPriceMinor: 50000,
      priorObservedAt: "2027-01-01",
      absoluteChangeMinor: 5000,
      percentageChange: 10,
      percentageUnavailableReason: null,
    });
  });

  it("handles zero prior price without dividing by zero", () => {
    const result = computePriceComparison(25000, {
      id: "obs-zero",
      unitPriceMinor: 0,
      observedAt: new Date(Date.UTC(2027, 0, 1)),
    });

    expect(result).toEqual({
      priorObservationId: "obs-zero",
      priorUnitPriceMinor: 0,
      priorObservedAt: "2027-01-01",
      absoluteChangeMinor: 25000,
      percentageChange: null,
      percentageUnavailableReason: "PRIOR_PRICE_ZERO",
    });
  });

  it("returns null comparison when no prior observation exists", () => {
    expect(computePriceComparison(25000, null)).toBeNull();
  });

  it("evaluates INCREASE, DECREASE, BOTH, disabled, and null percentage rules", () => {
    expect(
      evaluatePriceAlertRule(
        { direction: "INCREASE", thresholdPercent: 10, enabled: true },
        10
      )
    ).toBe(true);
    expect(
      evaluatePriceAlertRule(
        { direction: "INCREASE", thresholdPercent: 10, enabled: true },
        9.99
      )
    ).toBe(false);
    expect(
      evaluatePriceAlertRule(
        { direction: "INCREASE", thresholdPercent: 10, enabled: true },
        -15
      )
    ).toBe(false);
    expect(
      evaluatePriceAlertRule(
        { direction: "DECREASE", thresholdPercent: 10, enabled: true },
        -10
      )
    ).toBe(true);
    expect(
      evaluatePriceAlertRule(
        { direction: "BOTH", thresholdPercent: 10, enabled: true },
        -12
      )
    ).toBe(true);
    expect(
      evaluatePriceAlertRule(
        { direction: "INCREASE", thresholdPercent: 10, enabled: false },
        50
      )
    ).toBe(false);
    // Zero prior price produces null percentageChange -> never alerts
    expect(
      evaluatePriceAlertRule(
        { direction: "BOTH", thresholdPercent: 1, enabled: true },
        null
      )
    ).toBe(false);
  });

  it("rejects invalid calendar dates and computes Cairo observed age", () => {
    expect(parseObservedDateOnly("2027-02-30")).toBeNull();
    expect(parseObservedDateOnly("not-a-date")).toBeNull();
    const parsed = parseObservedDateOnly("2027-01-01");
    expect(parsed).not.toBeNull();
    expect(computeObservedAgeDays(parsed!, new Date("2027-01-05T10:00:00.000Z"))).toBe(
      4
    );
  });

  it("rejects missing sourceReference, sourceType, or observedAt at Zod boundary", () => {
    const validBase = {
      supplierId: "00000000-0000-4000-8000-000000000311",
      unitPriceMinor: 25000,
      currencyCode: "EGP",
      quantityPriced: 1,
      unitPriced: "box of 100",
      observedAt: "2027-01-02",
      sourceType: "INVOICE",
      sourceReference: "INV-001",
    };

    expect(recordPriceObservationSchema.safeParse(validBase).success).toBe(true);
    expect(
      recordPriceObservationSchema.safeParse({
        ...validBase,
        sourceReference: "   ",
      }).success
    ).toBe(false);
    expect(
      recordPriceObservationSchema.safeParse({
        ...validBase,
        observedAt: "",
      }).success
    ).toBe(false);
    expect(
      recordPriceObservationSchema.safeParse({
        ...validBase,
        unitPriceMinor: -100,
      }).success
    ).toBe(false);
  });

  it("clamps future observed dates to 0 days old and normalizes lowercase currencies", () => {
    const future = parseObservedDateOnly("2027-01-10");
    expect(future).not.toBeNull();
    expect(computeObservedAgeDays(future!, new Date("2027-01-05T10:00:00.000Z"))).toBe(
      0
    );

    const parsed = listPriceObservationsQuerySchema.parse({
      supplierId: "",
      currencyCode: "usd",
      page: "2",
      pageSize: "10",
    });
    expect(parsed).toEqual({
      supplierId: undefined,
      currencyCode: "USD",
      page: 2,
      pageSize: 10,
    });
  });

  it("validates price alert rule thresholds and defaults", () => {
    expect(upsertPriceAlertRuleSchema.parse({ thresholdPercent: 12.5 })).toEqual({
      materialId: null,
      direction: "INCREASE",
      thresholdPercent: 12.5,
      enabled: true,
    });

    expect(upsertPriceAlertRuleSchema.safeParse({ thresholdPercent: 0 }).success).toBe(
      false
    );
    expect(upsertPriceAlertRuleSchema.safeParse({ thresholdPercent: -5 }).success).toBe(
      false
    );
    expect(
      upsertPriceAlertRuleSchema.safeParse({ thresholdPercent: 1000 }).success
    ).toBe(false);
  });
});
