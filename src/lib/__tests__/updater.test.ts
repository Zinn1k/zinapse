import { describe, it, expect } from "vitest";
import {
  isNewerVersion,
  parseReleaseMetadata,
  parseReleaseNotes,
} from "../updater";

describe("updater helpers", () => {
  describe("isNewerVersion", () => {
    it("detects newer major, minor, and patch versions", () => {
      expect(isNewerVersion("2.0.0", "1.9.9")).toBe(true);
      expect(isNewerVersion("1.2.0", "1.1.9")).toBe(true);
      expect(isNewerVersion("1.2.1", "1.2.0")).toBe(true);
      expect(isNewerVersion("v1.2.10", "1.2.2")).toBe(true);
    });

    it("returns false for equal or older versions", () => {
      expect(isNewerVersion("1.2.1", "1.2.1")).toBe(false);
      expect(isNewerVersion("v1.2.1", "1.2.1")).toBe(false);
      expect(isNewerVersion("1.1.9", "1.2.0")).toBe(false);
    });
  });

  describe("parseReleaseMetadata", () => {
    it("extracts versionCode and lowercase SHA-256 from release body", () => {
      const hash =
        "A1B2C3D4E5F60718293A4B5C6D7E8F901234567890ABCDEF1234567890ABCDEF";
      const body = [
        "versionCode: 24",
        `SHA-256: \`${hash}\``,
        "",
        "- Fixed native updater",
      ].join("\n");

      const meta = parseReleaseMetadata(body);
      expect(meta.versionCode).toBe(24);
      expect(meta.sha256).toBe(hash.toLowerCase());
    });

    it("returns nulls when metadata is absent or invalid", () => {
      const meta = parseReleaseMetadata("SHA-256: not-a-hash\nJust release notes");
      expect(meta.versionCode).toBeNull();
      expect(meta.sha256).toBeNull();
    });
  });

  describe("parseReleaseNotes", () => {
    it("strips metadata lines, headings, and bullet markers", () => {
      const body = [
        "versionCode: 24",
        "SHA-256: a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef",
        "## What's Changed",
        "- Встроенное обновление",
        "* Проверка SHA-256",
        "---",
        "**Full Changelog**: https://github.com/Zinn1k/zinapse/compare/v1.1.0...v1.2.1",
      ].join("\n");

      expect(parseReleaseNotes(body)).toEqual([
        "Встроенное обновление",
        "Проверка SHA-256",
      ]);
    });
  });
});
