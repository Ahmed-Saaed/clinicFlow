import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient, type Locale } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";

const PASSWORD_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";

const provisionClinicSchema = z.object({
  clinicName: z.string().trim().min(2).max(120),
  clinicSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Slug must be lowercase letters, numbers, and hyphens only."
    ),
  ownerEmail: z
    .string()
    .trim()
    .email()
    .transform((value) => value.toLowerCase()),
  ownerName: z.string().trim().min(2).max(120),
  ownerPassword: z.string().min(10).max(128).optional(),
  defaultLocale: z.enum(["AR", "EN"]).default("AR"),
});

export type ProvisionClinicInput = z.input<typeof provisionClinicSchema>;

export interface ProvisionClinicResult {
  clinicId: string;
  clinicSlug: string;
  ownerUserId: string;
  membershipId: string;
  generatedPassword?: string;
}

function generateSecurePassword(length = 16): string {
  const bytes = randomBytes(length);
  let output = "";
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[i] ?? 0;
    output += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length] ?? "A";
  }
  return output;
}

/**
 * Concierge onboarding helper that atomically provisions a real clinic
 * (`isDemo = false`), an active Owner user account, a Better Auth scrypt
 * credential `Account`, an `OWNER` `ClinicMembership`, and an `AuditLog` row.
 */
export async function provisionClinic(
  prisma: PrismaClient,
  rawInput: ProvisionClinicInput
): Promise<ProvisionClinicResult> {
  const input = provisionClinicSchema.parse(rawInput);

  const generatedPassword = input.ownerPassword
    ? undefined
    : generateSecurePassword(16);
  const plainPassword = input.ownerPassword ?? generatedPassword;
  if (!plainPassword) {
    throw new Error("Unable to initialize owner password.");
  }

  const passwordHash = await hashPassword(plainPassword);

  const created = await prisma.$transaction(async (tx) => {
    const clinic = await tx.clinic.create({
      data: {
        name: input.clinicName,
        slug: input.clinicSlug,
        defaultCurrency: "EGP",
        timezone: "Africa/Cairo",
        defaultLocale: input.defaultLocale as Locale,
        reminderSendHour: 18,
        allowNegativeStock: false,
        defaultLowStockThreshold: 5,
        isDemo: false,
      },
      select: { id: true, slug: true },
    });

    const user = await tx.user.create({
      data: {
        email: input.ownerEmail,
        emailVerified: true,
        displayName: input.ownerName,
        status: "ACTIVE",
      },
      select: { id: true },
    });

    await tx.account.create({
      data: {
        providerId: "credential",
        accountId: user.id,
        userId: user.id,
        password: passwordHash,
      },
    });

    const membership = await tx.clinicMembership.create({
      data: {
        clinicId: clinic.id,
        userId: user.id,
        role: "OWNER",
        permissions: [],
        active: true,
      },
      select: { id: true },
    });

    await tx.auditLog.create({
      data: {
        clinicId: clinic.id,
        actorUserId: user.id,
        actorSource: "MANUAL",
        action: "clinic.provisioned",
        entityType: "clinic",
        entityId: clinic.id,
        metadata: {
          defaultLocale: input.defaultLocale,
          isDemo: false,
        },
      },
    });

    return {
      clinicId: clinic.id,
      clinicSlug: clinic.slug,
      ownerUserId: user.id,
      membershipId: membership.id,
    };
  });

  return {
    ...created,
    ...(generatedPassword ? { generatedPassword } : {}),
  };
}

/**
 * Simple CLI flag parser supporting `--key value` and `--key=value`.
 */
function parseCliArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || !token.startsWith("--")) {
      continue;
    }

    const eqIndex = token.indexOf("=");
    if (eqIndex !== -1) {
      const key = token.slice(2, eqIndex);
      const value = token.slice(eqIndex + 1);
      args[key] = value;
      continue;
    }

    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  if (!args.name || !args.slug || !args["owner-email"] || !args["owner-name"]) {
    console.error(
      'Usage: pnpm clinic:provision --name "Clinic Name" --slug clinic-slug --owner-email owner@clinic.example --owner-name "Dr. Name" [--owner-password "..."] [--locale AR|EN]'
    );
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const result = await provisionClinic(prisma, {
      clinicName: args.name,
      clinicSlug: args.slug,
      ownerEmail: args["owner-email"],
      ownerName: args["owner-name"],
      ownerPassword: args["owner-password"],
      defaultLocale: args.locale === "EN" ? "EN" : "AR",
    });

    console.log("Clinic provisioned successfully:");
    console.log(`  Clinic ID:     ${result.clinicId}`);
    console.log(`  Clinic Slug:   ${result.clinicSlug}`);
    console.log(`  Owner User ID: ${result.ownerUserId}`);
    console.log(`  Membership ID: ${result.membershipId}`);
    if (result.generatedPassword) {
      console.log(`  One-time password (save now): ${result.generatedPassword}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  main().catch((error: unknown) => {
    console.error("Failed to provision clinic:", error);
    process.exit(1);
  });
}
