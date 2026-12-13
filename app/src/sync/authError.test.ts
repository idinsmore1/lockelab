import { expect, it } from "vitest";
import { authErrorMessage } from "./authError";

it("distinguishes GitHub failures without displaying arbitrary query parameters", () => {
  expect(authErrorMessage("github_credentials")).toContain("app credentials");
  expect(authErrorMessage("github_callback")).toContain("callback URL");
  expect(authErrorMessage("github_code")).toContain("authorization code");
  expect(authErrorMessage("invalid_state")).toContain("one tab");
  expect(authErrorMessage("untrusted private details")).not.toContain("private details");
  expect(authErrorMessage("__proto__")).toBe(authErrorMessage("unknown"));
});
