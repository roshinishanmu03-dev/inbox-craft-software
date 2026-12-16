import { describe, expect, it } from "vitest";
import { runAutomaticMailChecks } from "@/lib/mail-checks";

describe("runAutomaticMailChecks", () => {
  it("detects spam words, unfilled placeholders, and missing recipient details", () => {
    const result = runAutomaticMailChecks({
      subject: "Act now for {{company}}!",
      body: "Hi [INSERT NAME], click here for 100% free onboarding. Pricing is TBD.",
      recipientCount: 2,
      recipients: [
        { email: "a@one.test", name: "", company: "One Co" },
        { email: "b@two.test", name: "Bob", company: "" },
      ],
    });

    expect(result.hasWarnings).toBe(true);
    expect(result.spamWords).toEqual(
      expect.arrayContaining(["act now", "100% free", "click here"]),
    );
    expect(result.unfilledPlaceholders).toEqual(
      expect.arrayContaining(["{{company}}", "[INSERT NAME]", "TBD"]),
    );
    expect(result.missingRecipientDetails).toEqual({
      noRecipients: false,
      missingNameCount: 1,
      missingCompanyCount: 1,
      checkedCount: 2,
    });
  });

  it("reports clean when subject, body, and recipient details are complete", () => {
    const result = runAutomaticMailChecks({
      subject: "Q4 Renewal Summary for Acme Corp",
      body: "Hello Maya, please find the attached renewal proposal for next quarter.",
      recipientCount: 1,
      recipients: [{ email: "maya@acme.test", name: "Maya Patel", company: "Acme Corp" }],
    });

    expect(result.hasWarnings).toBe(false);
    expect(result.spamWords).toHaveLength(0);
    expect(result.unfilledPlaceholders).toHaveLength(0);
    expect(result.missingRecipientDetails.missingNameCount).toBe(0);
    expect(result.missingRecipientDetails.missingCompanyCount).toBe(0);
  });
});
