import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as appointmentPatch } from "@/app/api/appointments/[appointmentId]/route";
import { POST as appointmentsImportPost } from "@/app/api/appointments/import/route";
import {
  GET as appointmentsGet,
  POST as appointmentsPost,
} from "@/app/api/appointments/route";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { GET as doctorsGet, POST as doctorsPost } from "@/app/api/doctors/route";
import { resetAuthCache } from "@/server/auth/auth";
import { resetServerEnvCache } from "@/server/lib/env";
import { hashPhoneForTombstone } from "@/server/lib/phone";
import { provisionClinic } from "../../../../scripts/provision-clinic";

const BASE_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

function extractCookieHeader(response: Response): string {
  const getSetCookie = (
    response.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;

  const rawCookies = getSetCookie
    ? getSetCookie.call(response.headers)
    : [response.headers.get("set-cookie")].filter((v): v is string => Boolean(v));

  return rawCookies
    .map((entry) => entry.split(";")[0]?.trim())
    .filter((pair): pair is string => Boolean(pair))
    .join("; ");
}

async function signIn(email: string, password: string): Promise<string> {
  const response = await authPost(
    new Request(`${BASE_URL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: BASE_URL,
        "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}`,
      },
      body: JSON.stringify({ email, password }),
    })
  );
  expect(response.status).toBe(200);
  return extractCookieHeader(response);
}

describe("Appointments and CSV import integration (Feature 6)", () => {
  const prisma = new PrismaClient();
  const suffix = randomUUID().slice(0, 8);
  const clinicAEmail = `appt.owner.a.${suffix}@clinicflow.test`;
  const clinicBEmail = `appt.owner.b.${suffix}@clinicflow.test`;
  const ownerPassword = "OwnerStrongPassword!2026";

  let clinicAId = "";
  let clinicBId = "";
  let clinicAOwnerUserId = "";
  let clinicBOwnerUserId = "";
  let ownerACookie = "";
  let ownerBCookie = "";

  beforeAll(async () => {
    if (!process.env.BETTER_AUTH_SECRET) {
      process.env.BETTER_AUTH_SECRET =
        "test-secret-key-for-clinicflow-auth-32chars!";
    }
    if (!process.env.BETTER_AUTH_URL) {
      process.env.BETTER_AUTH_URL = BASE_URL;
    }
    resetServerEnvCache();
    resetAuthCache();

    const clinicA = await provisionClinic(prisma, {
      clinicName: `Appt Clinic A ${suffix}`,
      clinicSlug: `appt-clinic-a-${suffix}`,
      ownerEmail: clinicAEmail,
      ownerName: "Dr. Appt Owner A",
      ownerPassword,
      defaultLocale: "AR",
    });
    clinicAId = clinicA.clinicId;
    clinicAOwnerUserId = clinicA.ownerUserId;

    const clinicB = await provisionClinic(prisma, {
      clinicName: `Appt Clinic B ${suffix}`,
      clinicSlug: `appt-clinic-b-${suffix}`,
      ownerEmail: clinicBEmail,
      ownerName: "Dr. Appt Owner B",
      ownerPassword,
      defaultLocale: "EN",
    });
    clinicBId = clinicB.clinicId;
    clinicBOwnerUserId = clinicB.ownerUserId;

    ownerACookie = await signIn(clinicAEmail, ownerPassword);
    ownerBCookie = await signIn(clinicBEmail, ownerPassword);
  });

  afterAll(async () => {
    for (const clinicId of [clinicAId, clinicBId].filter(Boolean)) {
      await prisma.reminder.deleteMany({ where: { clinicId } });
      await prisma.appointment.deleteMany({ where: { clinicId } });
      await prisma.patientConsent.deleteMany({ where: { clinicId } });
      await prisma.phoneTombstone.deleteMany({ where: { clinicId } });
      await prisma.patient.deleteMany({ where: { clinicId } });
      await prisma.doctor.deleteMany({ where: { clinicId } });
      await prisma.auditLog.deleteMany({ where: { clinicId } });
      await prisma.clinicMembership.deleteMany({ where: { clinicId } });
    }

    const userIds = [clinicAOwnerUserId, clinicBOwnerUserId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }

    const clinicIds = [clinicAId, clinicBId].filter(Boolean);
    if (clinicIds.length > 0) {
      await prisma.clinic.deleteMany({ where: { id: { in: clinicIds } } });
    }

    await prisma.$disconnect();
  });

  it("rejects unauthenticated requests to appointments, import, and doctors endpoints with 401", async () => {
    const [listRes, importRes, doctorsRes] = await Promise.all([
      appointmentsGet(new Request(`${BASE_URL}/api/appointments`)),
      appointmentsImportPost(
        new Request(`${BASE_URL}/api/appointments/import`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ csvText: "a,b", mode: "preview" }),
        })
      ),
      doctorsGet(new Request(`${BASE_URL}/api/doctors`)),
    ]);

    expect(listRes.status).toBe(401);
    expect(importRes.status).toBe(401);
    expect(doctorsRes.status).toBe(401);
  });

  it("creates, lists, updates, enforces duplicate/tombstone/future no-show rules, and isolates across clinics", async () => {
    // 1. Add a doctor in Clinic A.
    const doctorRes = await doctorsPost(
      new Request(`${BASE_URL}/api/doctors`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          displayName: "Dr. Karim Nabil",
          branchName: "Maadi",
        }),
      })
    );
    expect(doctorRes.status).toBe(201);
    const { doctor } = (await doctorRes.json()) as {
      doctor: { id: string; displayName: string };
    };

    // Duplicate doctor name returns 409.
    const dupDoctorRes = await doctorsPost(
      new Request(`${BASE_URL}/api/doctors`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ displayName: "dr. karim nabil" }),
      })
    );
    expect(dupDoctorRes.status).toBe(409);

    // 2. Create a manual future appointment using Egyptian local phone and Cairo date/time.
    const createRes = await appointmentsPost(
      new Request(`${BASE_URL}/api/appointments`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          patientName: "Mariam Hassan",
          patientPhone: "0100 555 1234",
          preferredLocale: "AR",
          date: "2027-06-15",
          time: "14:30",
          durationMinutes: 30,
          doctorId: doctor.id,
          operationalNotes: "Prefers afternoon slot",
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const { appointment } = (await createRes.json()) as {
      appointment: {
        id: string;
        startsAt: string;
        endsAt: string;
        status: string;
        branchName: string | null;
        patient: { id: string; phoneE164: string };
      };
    };
    expect(appointment.patient.phoneE164).toBe("+201005551234");
    expect(appointment.status).toBe("BOOKED");
    expect(appointment.branchName).toBe("Maadi");

    // 3. Duplicate (clinic, patient, startsAt) is refused with 409.
    const duplicateApptRes = await appointmentsPost(
      new Request(`${BASE_URL}/api/appointments`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          patientName: "Mariam Hassan",
          patientPhone: "+201005551234",
          date: "2027-06-15",
          time: "14:30",
        }),
      })
    );
    expect(duplicateApptRes.status).toBe(409);

    // 4. Marking a future appointment as NO_SHOW is refused with 422.
    const futureNoShowRes = await appointmentPatch(
      new Request(`${BASE_URL}/api/appointments/${appointment.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ status: "NO_SHOW" }),
      }),
      { params: Promise.resolve({ appointmentId: appointment.id }) }
    );
    expect(futureNoShowRes.status).toBe(422);

    // 5. Reschedule and confirm appointment.
    const updateRes = await appointmentPatch(
      new Request(`${BASE_URL}/api/appointments/${appointment.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          date: "2027-06-16",
          time: "16:00",
          status: "CONFIRMED",
        }),
      }),
      { params: Promise.resolve({ appointmentId: appointment.id }) }
    );
    expect(updateRes.status).toBe(200);
    const updatedPayload = (await updateRes.json()) as {
      appointment: { status: string; statusChangedAt: string | null };
    };
    expect(updatedPayload.appointment.status).toBe("CONFIRMED");
    expect(updatedPayload.appointment.statusChangedAt).toBeTruthy();

    // 6. Cross-clinic isolation: Clinic B cannot see or mutate Clinic A's appointment.
    const crossClinicPatch = await appointmentPatch(
      new Request(`${BASE_URL}/api/appointments/${appointment.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: ownerBCookie,
        },
        body: JSON.stringify({ status: "CANCELLED" }),
      }),
      { params: Promise.resolve({ appointmentId: appointment.id }) }
    );
    expect(crossClinicPatch.status).toBe(404);

    // 7. Tombstoned phone number is blocked from manual scheduling (409).
    const tombstonedPhone = "+201099998888";
    await prisma.phoneTombstone.create({
      data: {
        clinicId: clinicAId,
        phoneHash: hashPhoneForTombstone(clinicAId, tombstonedPhone),
        reason: "PERMANENT_OPT_OUT",
      },
    });

    const tombstonedCreateRes = await appointmentsPost(
      new Request(`${BASE_URL}/api/appointments`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({
          patientName: "Opted Out Patient",
          patientPhone: "01099998888",
          date: "2027-06-20",
          time: "10:00",
        }),
      })
    );
    expect(tombstonedCreateRes.status).toBe(409);

    // 8. Audit logs contain zero raw patient PII.
    const auditLogs = await prisma.auditLog.findMany({
      where: { clinicId: clinicAId },
    });
    for (const log of auditLogs) {
      const serialized = JSON.stringify(log.metadata);
      expect(serialized).not.toContain("Mariam Hassan");
      expect(serialized).not.toContain("+201005551234");
    }
  });

  it("imports a 20-row CSV creating 20 rows, creates zero duplicates on re-import, and skips tombstoned/invalid rows", async () => {
    const twentyRowsCsv = [
      "patient_name,phone,date,time,duration,doctor,branch,locale",
      ...Array.from({ length: 20 }, (_, i) => {
        const num = String(i + 1).padStart(2, "0");
        const hour = String(9 + Math.floor(i / 2)).padStart(2, "0");
        const min = i % 2 === 0 ? "00" : "30";
        return `Patient ${num},010100000${num},2027-07-10,${hour}:${min},30,Dr. Nadia,Nasr City,AR`;
      }),
    ].join("\n");

    // Step 1: Preview mode reports 20 ready rows and writes nothing.
    const previewRes = await appointmentsImportPost(
      new Request(`${BASE_URL}/api/appointments/import`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ csvText: twentyRowsCsv, mode: "preview" }),
      })
    );
    expect(previewRes.status).toBe(200);
    const preview = (await previewRes.json()) as {
      totalRows: number;
      readyCount: number;
      createdCount: number;
      duplicateCount: number;
    };
    expect(preview.totalRows).toBe(20);
    expect(preview.readyCount).toBe(20);
    expect(preview.createdCount).toBe(0);

    // Step 2: Commit mode inserts exactly 20 appointments.
    const commitRes = await appointmentsImportPost(
      new Request(`${BASE_URL}/api/appointments/import`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ csvText: twentyRowsCsv, mode: "commit" }),
      })
    );
    expect(commitRes.status).toBe(201);
    const committed = (await commitRes.json()) as {
      createdCount: number;
      duplicateCount: number;
      invalidCount: number;
    };
    expect(committed.createdCount).toBe(20);
    expect(committed.duplicateCount).toBe(0);
    expect(committed.invalidCount).toBe(0);

    // Step 3: Re-importing the exact same 20-row CSV creates ZERO duplicates.
    const reimportRes = await appointmentsImportPost(
      new Request(`${BASE_URL}/api/appointments/import`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ csvText: twentyRowsCsv, mode: "commit" }),
      })
    );
    expect(reimportRes.status).toBe(201);
    const reimported = (await reimportRes.json()) as {
      createdCount: number;
      duplicateCount: number;
    };
    expect(reimported.createdCount).toBe(0);
    expect(reimported.duplicateCount).toBe(20);

    // Step 4: Mixed CSV with tombstoned phone, in-file duplicate, and invalid phone.
    const mixedCsv = [
      "اسم المريض,الهاتف,التاريخ,الوقت",
      "محظور,01099998888,2027-07-11,10:00",
      "رقم غير صالح,123,2027-07-11,10:30",
      "سارة محمود,01220000099,2027-07-11,11:00",
      "سارة محمود مكرر,01220000099,2027-07-11,11:00",
    ].join("\n");

    const mixedRes = await appointmentsImportPost(
      new Request(`${BASE_URL}/api/appointments/import`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: ownerACookie,
        },
        body: JSON.stringify({ csvText: mixedCsv, mode: "commit" }),
      })
    );
    expect(mixedRes.status).toBe(201);
    const mixed = (await mixedRes.json()) as {
      createdCount: number;
      duplicateCount: number;
      tombstonedCount: number;
      invalidCount: number;
    };
    expect(mixed.createdCount).toBe(1);
    expect(mixed.duplicateCount).toBe(1);
    expect(mixed.tombstonedCount).toBe(1);
    expect(mixed.invalidCount).toBe(1);

    // Step 5: Verify listing and pagination on that Cairo date returns all 20 imported rows cleanly.
    const page1Res = await appointmentsGet(
      new Request(`${BASE_URL}/api/appointments?date=2027-07-10&limit=10`, {
        headers: { cookie: ownerACookie },
      })
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
      totalCount: number;
    };
    expect(page1.totalCount).toBe(20);
    expect(page1.items).toHaveLength(10);
    expect(page1.nextCursor).toBeTruthy();

    const page2Res = await appointmentsGet(
      new Request(
        `${BASE_URL}/api/appointments?date=2027-07-10&limit=10&cursor=${page1.nextCursor}`,
        { headers: { cookie: ownerACookie } }
      )
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(page2.items).toHaveLength(10);
    expect(page2.nextCursor).toBeNull();
  });
});
