import { describe, expect, it } from "vitest";
import { resolveDemoPostSwitchPath } from "@/server/services/demo.service";
import {
  createMaterialSchema,
  listMaterialsQuerySchema,
  serializeMaterialDto,
  updateMaterialSchema,
} from "@/server/services/material.service";
import { listNotificationsQuerySchema } from "@/server/services/notification.service";
import {
  listStockMovementsQuerySchema,
  recordStockMovementSchema,
} from "@/server/services/stock-ledger.service";
import {
  createSupplierSchema,
  listSuppliersQuerySchema,
  updateSupplierSchema,
} from "@/server/services/supplier.service";

describe("Spec 0008 unit tests: schemas, validation, and DTO rules", () => {
  describe("Material schemas and DTO serialization (AC-1, AC-3, AC-4)", () => {
    it("accepts valid material creation and normalizes blank category to null", () => {
      const parsed = createMaterialSchema.parse({
        name: "  Nitrile Gloves  ",
        unit: "BOX",
        category: "   ",
        lowStockThreshold: 5,
      });

      expect(parsed.name).toBe("Nitrile Gloves");
      expect(parsed.unit).toBe("BOX");
      expect(parsed.category).toBeNull();
      expect(parsed.lowStockThreshold).toBe(5);
    });

    it("rejects direct onHandQuantity on create and update (AC-3)", () => {
      expect(() =>
        createMaterialSchema.parse({
          name: "Gauze",
          unit: "PIECE",
          onHandQuantity: 25,
        })
      ).toThrow();

      expect(() =>
        updateMaterialSchema.parse({
          name: "Gauze",
          onHandQuantity: 10,
        })
      ).toThrow();
    });

    it("rejects negative lowStockThreshold and empty PATCH payloads (AC-1)", () => {
      expect(() =>
        createMaterialSchema.parse({
          name: "Gauze",
          unit: "PIECE",
          lowStockThreshold: -1,
        })
      ).toThrow();

      expect(() => updateMaterialSchema.parse({})).toThrow();
    });

    it("computes effectiveThreshold fallback and isLowStock accurately (AC-1, AC-4)", () => {
      const now = new Date("2027-01-02T10:00:00.000Z");
      const activeLow = serializeMaterialDto(
        {
          id: "mat-1",
          name: "Gloves",
          category: null,
          unit: "BOX",
          lowStockThreshold: null,
          onHandQuantity: 4,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
        },
        5,
        1,
        true
      );
      expect(activeLow.effectiveThreshold).toBe(5);
      expect(activeLow.isLowStock).toBe(true);

      const archivedLow = serializeMaterialDto(
        {
          id: "mat-2",
          name: "Archived Gloves",
          category: null,
          unit: "BOX",
          lowStockThreshold: 10,
          onHandQuantity: 1,
          archivedAt: now,
          createdAt: now,
          updatedAt: now,
        },
        5,
        0,
        true
      );
      expect(archivedLow.effectiveThreshold).toBe(10);
      expect(archivedLow.isLowStock).toBe(false);
    });

    it("parses listMaterialsQuerySchema defaults and boolean strings (AC-1)", () => {
      const parsed = listMaterialsQuerySchema.parse({
        lowStockOnly: "true",
        includeArchived: "false",
      });
      expect(parsed.lowStockOnly).toBe(true);
      expect(parsed.includeArchived).toBe(false);
      expect(parsed.page).toBe(1);
      expect(parsed.pageSize).toBe(25);
    });
  });

  describe("Supplier schemas (AC-2)", () => {
    it("trims name, normalizes blank optional fields, and validates bounds", () => {
      const parsed = createSupplierSchema.parse({
        name: "  Delta Medical  ",
        phone: "  ",
        notes: "",
      });
      expect(parsed.name).toBe("Delta Medical");
      expect(parsed.phone).toBeNull();
      expect(parsed.notes).toBeNull();

      expect(() => updateSupplierSchema.parse({})).toThrow();
      expect(listSuppliersQuerySchema.parse({}).includeArchived).toBe(false);
    });
  });

  describe("Stock movement ledger sign validation (AC-3)", () => {
    it("enforces positive delta for PURCHASE_IN", () => {
      expect(
        recordStockMovementSchema.parse({
          movementType: "PURCHASE_IN",
          quantityDelta: 10,
          reason: "Invoice #101",
        }).quantityDelta
      ).toBe(10);

      expect(() =>
        recordStockMovementSchema.parse({
          movementType: "PURCHASE_IN",
          quantityDelta: -5,
          reason: "Wrong sign",
        })
      ).toThrow();
    });

    it("enforces negative delta for USE_OUT and WASTE", () => {
      expect(
        recordStockMovementSchema.parse({
          movementType: "USE_OUT",
          quantityDelta: -3,
          reason: "Daily clinic use",
        }).quantityDelta
      ).toBe(-3);

      expect(
        recordStockMovementSchema.parse({
          movementType: "WASTE",
          quantityDelta: -1,
          reason: "Damaged seal",
        }).quantityDelta
      ).toBe(-1);

      expect(() =>
        recordStockMovementSchema.parse({
          movementType: "USE_OUT",
          quantityDelta: 2,
          reason: "Positive use out invalid",
        })
      ).toThrow();

      expect(() =>
        recordStockMovementSchema.parse({
          movementType: "WASTE",
          quantityDelta: 1,
          reason: "Positive waste invalid",
        })
      ).toThrow();
    });

    it("allows positive or negative non-zero delta for COUNT_CORRECTION and rejects blank reason", () => {
      expect(
        recordStockMovementSchema.parse({
          movementType: "COUNT_CORRECTION",
          quantityDelta: 2,
          reason: "Audit recount +2",
        }).quantityDelta
      ).toBe(2);

      expect(
        recordStockMovementSchema.parse({
          movementType: "COUNT_CORRECTION",
          quantityDelta: -2,
          reason: "Audit recount -2",
        }).quantityDelta
      ).toBe(-2);

      expect(() =>
        recordStockMovementSchema.parse({
          movementType: "COUNT_CORRECTION",
          quantityDelta: 0,
          reason: "Zero delta invalid",
        })
      ).toThrow();

      expect(() =>
        recordStockMovementSchema.parse({
          movementType: "PURCHASE_IN",
          quantityDelta: 5,
          reason: "   ",
        })
      ).toThrow();

      expect(listStockMovementsQuerySchema.parse({}).pageSize).toBe(25);
    });
  });

  describe("Notification query schema and demo role redirect (AC-5, AC-8)", () => {
    it("parses notification list filters and defaults", () => {
      const parsed = listNotificationsQuerySchema.parse({
        status: "OPEN",
        type: "LOW_STOCK",
      });
      expect(parsed.status).toBe("OPEN");
      expect(parsed.type).toBe("LOW_STOCK");
      expect(parsed.page).toBe(1);
      expect(parsed.pageSize).toBe(25);
    });

    it("redirects DESK away from /materials when switching roles in demo mode", () => {
      expect(resolveDemoPostSwitchPath("DESK", "/ar/materials")).toBe("/desk");
      expect(resolveDemoPostSwitchPath("OWNER", "/ar/materials")).toBe("/materials");
    });
  });
});
