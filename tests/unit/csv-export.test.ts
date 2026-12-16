import { describe, expect, it } from "vitest";
import { buildCsvDocument } from "@/lib/csv-export";

describe("CSV export builder", () => {
  it("quotes commas/newlines and neutralizes formula injection prefixes", () => {
    const csv = buildCsvDocument(
      ["Company", "Count", "Notes"],
      [
        ["Acme, Inc.", 42, "=SUM(A1:A2)"],
        ["Globex", 10, '+cmd|"calc"'],
        ["Initech", 5, 'Line1\nLine2 "quoted"'],
      ],
    );

    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Company,Count,Notes");
    expect(lines[1]).toBe('"Acme, Inc.",42,\'=SUM(A1:A2)');
    expect(lines[2]).toBe('Globex,10,"\'+cmd|""calc"""');
    expect(lines[3]).toBe('Initech,5,"Line1\nLine2 ""quoted"""');
  });
});
