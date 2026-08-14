import { describe, expect, it } from "vitest";

import { detectDelimiter, parseCsv, stripBom } from "@/lib/import/csv";

/**
 * These cases are all things that happen to real files exported from Excel and
 * Google Sheets — not hypotheticals.
 */

describe("parseCsv", () => {
  it("parses a simple file", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("handles CRLF, which is what Excel on Windows writes", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("strips a BOM so the first header is not corrupted", () => {
    // Without this, the header reads "﻿SID" and never matches "SID".
    const withBom = "﻿SID,FirstName\n1001,Nikhil";
    expect(parseCsv(withBom)[0]).toEqual(["SID", "FirstName"]);
    expect(stripBom("﻿x")).toBe("x");
  });

  it("keeps commas inside quoted fields", () => {
    expect(parseCsv('name,note\n"Patel, Nikhil",ok')).toEqual([
      ["name", "note"],
      ["Patel, Nikhil", "ok"],
    ]);
  });

  it("unescapes doubled quotes", () => {
    expect(parseCsv('a\n"He said ""hi"""')).toEqual([["a"], ['He said "hi"']]);
  });

  it("keeps newlines inside quoted fields", () => {
    expect(parseCsv('a,b\n"line1\nline2",x')).toEqual([
      ["a", "b"],
      ["line1\nline2", "x"],
    ]);
  });

  it("preserves empty fields rather than collapsing them", () => {
    // A blank Phone column must stay a column, or every later field shifts left.
    expect(parseCsv("a,b,c\n1,,3")).toEqual([
      ["a", "b", "c"],
      ["1", "", "3"],
    ]);
  });

  it("drops a trailing newline without inventing an empty row", () => {
    expect(parseCsv("a\n1\n")).toEqual([["a"], ["1"]]);
    expect(parseCsv("a\n1\n\n\n")).toEqual([["a"], ["1"]]);
  });

  it("keeps a blank row in the middle so row numbers still match Excel", () => {
    expect(parseCsv("a\n1\n\n3")).toEqual([["a"], ["1"], [""], ["3"]]);
  });

  it("handles a file with no trailing newline", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("handles ragged rows without throwing", () => {
    expect(parseCsv("a,b,c\n1,2")).toEqual([
      ["a", "b", "c"],
      ["1", "2"],
    ]);
  });

  it("preserves leading zeros in SIDs", () => {
    // SIDs are text. Losing a leading zero silently changes someone's identity.
    expect(parseCsv("sid\n0042")[1]).toEqual(["0042"]);
  });
});

describe("detectDelimiter", () => {
  it("detects commas", () => {
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",");
  });

  it("detects semicolons, which French and German Excel default to", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
  });

  it("detects tabs", () => {
    expect(detectDelimiter("a\tb\tc")).toBe("\t");
  });

  it("falls back to comma for a single column", () => {
    expect(detectDelimiter("sid\n1001")).toBe(",");
  });
});

