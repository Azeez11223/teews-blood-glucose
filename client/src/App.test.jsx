// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import App from "./App";
import api from "@/services/api";

const originalAdapter = api.defaults.adapter;

afterEach(() => {
  cleanup();
  api.defaults.adapter = originalAdapter;
  localStorage.clear();
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a revoked session on the first request after reload clears storage and shows sign-in", async () => {
  localStorage.setItem("user", JSON.stringify({ id: 3, name: "Reviewer", role: "admin" }));
  localStorage.setItem("token", "revoked");
  api.defaults.adapter = async config => {
    throw Object.assign(new Error("Unauthorized"), { config, response: { status: 401 } });
  };
  render(<App />);
  expect(await screen.findByRole("button", { name: "Sign in" })).toBeVisible();
  expect(screen.getByText(/session expired/i)).toBeVisible();
  expect(localStorage.getItem("token")).toBeNull();
  expect(localStorage.getItem("user")).toBeNull();
});

function session(user, resources = {}) {
  // A cached role or manually entered route must never select a privileged view.
  localStorage.setItem("user", JSON.stringify({ id: user.id, role: "super_admin", name: "Cached" }));
  localStorage.setItem("token", "test-session");
  const results = {
    "/session": { user },
    "/notifications?limit=5": { notifications: [], unread: 0 },
    ...resources,
  };
  return vi.spyOn(api, "get").mockImplementation(async url => ({ data: results[url] }));
}

test("two-factor sign-in withholds the session until a recovery code succeeds", async () => {
  const user = userEvent.setup();
  const account = { id: 11, name: "Test patient", role: "patient" };
  history.replaceState(null, "", "#security");
  const post = vi.spyOn(api, "post")
    .mockResolvedValueOnce({ data: { requiresTwoFactor: true } })
    .mockRejectedValueOnce({ response: { data: { message: "Invalid code." } } })
    .mockResolvedValueOnce({ data: { token: "verified-session", user: account } });
  const get = vi.spyOn(api, "get").mockImplementation(async url => ({
    data: url === "/session" ? { user: account } : { enabled: true, remaining: 7 },
  }));
  render(<App />);
  await user.type(screen.getByLabelText("Email address"), "demo@example.test");
  await user.type(screen.getByLabelText("Password"), "example-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await user.type(await screen.findByLabelText("Google Authenticator code"), "123456");
  await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
  expect(await screen.findByText("Invalid code.")).toBeVisible();
  expect(localStorage.getItem("token")).toBeNull();
  expect(get.mock.calls.every(([url]) => url === "/auth/google/config")).toBe(true);
  await user.click(screen.getByRole("button", { name: "Use a recovery code" }));
  await user.type(screen.getByLabelText("Recovery code"), "AAAA-BBBB-CCCC-DDDD-EEEE");
  await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
  expect(await screen.findByText(/7 unused codes/)).toBeVisible();
  expect(post).toHaveBeenLastCalledWith("/auth/login", {
    email: "demo@example.test", password: "example-password", code: "AAAA-BBBB-CCCC-DDDD-EEEE",
  });
  expect(localStorage.getItem("token")).toBe("verified-session");
});

function googleSignIn(resources) {
  let callback;
  vi.stubGlobal("google", { accounts: { id: {
    initialize: options => { callback = options.callback; },
    renderButton: target => {
      const button = document.createElement("button");
      button.textContent = "Choose Google account";
      button.onclick = () => callback({ credential: "test-google-credential" });
      target.append(button);
    },
  } } });
  vi.spyOn(api, "get").mockImplementation(async url => ({
    data: url === "/auth/google/config" ? { clientId: "test.apps.googleusercontent.com" } : resources[url],
  }));
  return vi.spyOn(api, "post");
}

test("new Google users can choose doctor before creating a pending account, without a password", async () => {
  const user = userEvent.setup();
  const account = { id: 20, name: "Demo Doctor", email: "google@example.test", role: "doctor" };
  const profile = { verification_status: "pending", submission: 0 };
  const post = googleSignIn({ "/session": { user: { ...account, ...profile } }, "/doctor-profile": { profile } })
    .mockResolvedValueOnce({ data: { needsRegistration: true, name: account.name, email: account.email } })
    .mockResolvedValueOnce({ data: { token: "sweety-session", user: account } });
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Choose Google account" }));
  expect(await screen.findByLabelText("Full name")).toHaveValue(account.name);
  expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  expect(localStorage.getItem("token")).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Doctor" }));
  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect(post).toHaveBeenLastCalledWith("/auth/google", {
    credential: "test-google-credential", name: account.name, role: "doctor",
  });
  expect(await screen.findByRole("button", { name: "Submit for review" })).toBeEnabled();
  expect(localStorage.getItem("token")).toBe("sweety-session");
});

test("Google sign-in completes the Sweety authenticator challenge before granting a session", async () => {
  const user = userEvent.setup();
  const account = { id: 22, name: "Demo Patient", role: "patient" };
  history.replaceState(null, "", "#security");
  const post = googleSignIn({ "/session": { user: account }, "/security/2fa": { google: true, enabled: true, remaining: 8 } })
    .mockResolvedValueOnce({ data: { requiresTwoFactor: true } })
    .mockResolvedValueOnce({ data: { token: "sweety-session", user: account } });
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Choose Google account" }));
  await user.type(await screen.findByLabelText("Google Authenticator code"), "123456");
  expect(localStorage.getItem("token")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Verify and sign in" }));
  expect(await screen.findByText(/8 unused codes/)).toBeVisible();
  expect(post).toHaveBeenLastCalledWith("/auth/google", { credential: "test-google-credential", code: "123456" });
  expect(localStorage.getItem("token")).toBe("sweety-session");
});

test("pending doctors opening a patient link land on their profile without requesting records", async () => {
  history.replaceState(null, "", "#patients");
  const profile = { verification_status: "pending", submission: 0 };
  const get = session({ id: 1, name: "Doctor", role: "doctor", ...profile }, { "/doctor-profile": { profile } });
  render(<App />);
  expect(await screen.findByRole("button", { name: "Submit for review" })).toBeEnabled();
  const nav = within(screen.getByRole("navigation", { name: "Workspace" }));
  expect(nav.queryByRole("link", { name: "Admins" })).not.toBeInTheDocument();
  expect(nav.queryByRole("link", { name: "Patient reports" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Chat" })).not.toBeInTheDocument();
  expect(get.mock.calls.map(([url]) => url)).not.toContain("/sharing");
});

test("a patient can open a revoked chat from the header but cannot send messages", async () => {
  const user = userEvent.setup();
  history.replaceState(null, "", "#doctors");
  const chat = { access_id: 17, name: "Test doctor", email: "dr@example.test", active: false,
    revoked_at: "2026-01-03T07:00:00Z", unread: 0 };
  session({ id: 8, name: "Patient", role: "patient" }, {
    "/sharing": { contacts: [], history: [] },
    "/chats": { chats: [chat] },
    "/chats/17": { chat, messages: [
      { id: 1, sender_role: "doctor", message: "Earlier message", created_at: "2026-01-02T12:00:00Z", is_read: true },
    ] },
  });
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Chat" }));
  await user.click(await screen.findByRole("button", { name: /Test doctor/ }));
  expect(await screen.findByText("Earlier message")).toBeVisible();
  expect(screen.getByText(/Access revoked/)).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Send message" })).not.toBeInTheDocument();
});

test("a doctor sending from a stale panel loses the history and composer when access is denied", async () => {
  const user = userEvent.setup();
  history.replaceState(null, "", "#notifications");
  const chat = { access_id: 29, name: "Test patient", active: true, unread: 0 };
  const get = session({ id: 4, name: "Doctor", role: "doctor", verification_status: "verified" }, {
    "/notifications?page=1&limit=12": { notifications: [], unread: 0, total: 0, page: 1, limit: 12 },
    "/chats": { chats: [chat] },
    "/chats/29": { chat, messages: [
      { id: 9, sender_role: "patient", message: "Previous message", created_at: "2026-01-02T12:00:00Z", is_read: true },
    ] },
  });
  const denied = { response: { status: 403, data: { message: "This chat is no longer available." } } };
  const post = vi.spyOn(api, "post").mockRejectedValue(denied);
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Chat" }));
  await user.click(await screen.findByRole("button", { name: /Test patient/ }));
  expect(await screen.findByText("Previous message")).toBeVisible();
  const send = screen.getByRole("button", { name: "Send message" });
  expect(send).toBeDisabled();
  await user.type(screen.getByRole("textbox", { name: "Message" }), "Reply");
  get.mockRejectedValue(denied);
  await user.click(send);
  expect(post).toHaveBeenCalledWith("/chats/29", { message: "Reply" });
  expect(await screen.findByText(/chat is no longer available/)).toBeVisible();
  expect(screen.queryByText("Previous message")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
});

test("patients can filter advice and read a closed conversation without a reply action", async () => {
  const user = userEvent.setup();
  history.replaceState(null, "", "#advice");
  const item = {
    id: 9, title: "Archived conversation", category: "Lifestyle", priority: "NORMAL", status: "READ",
    active: false, replies: 1, doctor_name: "Test doctor", created_at: "2026-01-02T10:00:00Z",
  };
  session({ id: 2, name: "Patient", role: "patient" }, {
    "/advice": { advice: [item, { ...item, id: 10, title: "Other entry", category: "General health" }] },
    "/advice/9": {
      advice: item, revisions: [],
      responses: [{ id: 3, sender_name: "Patient", message: "Earlier reply", created_at: item.created_at }],
    },
  });
  render(<App />);
  await user.selectOptions(await screen.findByLabelText("Category"), "Lifestyle");
  expect(screen.queryByText("Other entry")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Conversation (1)" }));
  expect(await screen.findByText("Earlier reply")).toBeVisible();
  expect(screen.queryByLabelText("Your reply")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit advice" })).not.toBeInTheDocument();
});
