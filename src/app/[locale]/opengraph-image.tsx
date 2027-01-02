import { ImageResponse } from "next/og";

export const size = {
  width: 1200,
  height: 630,
};

export const contentType = "image/png";

export const alt =
  "ClinicFlow — Administrative Operations & WhatsApp Reminders for Private Clinics in Egypt";

/**
 * Generates a native `next/og` Open Graph image in ClinicFlow's Clinical Calm
 * Teal palette with zero external image fetches.
 */
export default async function OpenGraphImage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "56px 64px",
        background: "linear-gradient(135deg, #f5f8fa 0%, #e6f4f4 100%)",
        color: "#0f2430",
        fontFamily: "sans-serif",
      }}
    >
      {/* Top brand bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          <div
            style={{
              width: "52px",
              height: "52px",
              borderRadius: "12px",
              backgroundColor: "#0d6e6e",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "24px",
              fontWeight: 700,
            }}
          >
            CF
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
            }}
          >
            <span style={{ fontSize: "28px", fontWeight: 700 }}>ClinicFlow</span>
            <span style={{ fontSize: "16px", color: "#47606e" }}>
              {isArabic
                ? "Egypt Clinic Operations · Zero Clinical Data"
                : "Administrative Operations for Private Clinics in Egypt"}
            </span>
          </div>
        </div>

        <div
          style={{
            padding: "10px 18px",
            borderRadius: "999px",
            backgroundColor: "#d9f0ef",
            color: "#0a5757",
            fontSize: "18px",
            fontWeight: 600,
          }}
        >
          Law No. 151/2020 Ready
        </div>
      </div>

      {/* Center headline */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "18px",
          maxWidth: "960px",
        }}
      >
        <div
          style={{
            fontSize: "52px",
            fontWeight: 700,
            lineHeight: 1.18,
            color: "#0f2430",
          }}
        >
          Calm WhatsApp Appointment Reminders & Live Reception Desk
        </div>
        <div
          style={{
            fontSize: "24px",
            lineHeight: 1.45,
            color: "#3f5765",
          }}
        >
          Automated 6:00 PM Africa/Cairo reminders · Arabic RTL & English LTR ·
          One-click interactive sandbox demo
        </div>
      </div>

      {/* Bottom operational badges */}
      <div
        style={{
          display: "flex",
          gap: "16px",
        }}
      >
        {["WhatsApp Confirm & Cancel", "Live Reception Desk", "Zero Clinical Data"].map(
          (label) => (
            <div
              key={label}
              style={{
                padding: "12px 20px",
                borderRadius: "10px",
                backgroundColor: "#ffffff",
                border: "1px solid #cbd9e0",
                color: "#0d6e6e",
                fontSize: "18px",
                fontWeight: 600,
              }}
            >
              {label}
            </div>
          )
        )}
      </div>
    </div>,
    { ...size }
  );
}
