// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import api from "@/services/api";
import GlucoseForm from "./GlucoseForm";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("missing, fractional and out-of-range values never reach the server", async () => {
  const user = userEvent.setup();
  const post = vi.spyOn(api, "post").mockResolvedValue({ data: {} });
  render(<GlucoseForm onSaved={vi.fn()} />);
  const field = screen.getByLabelText("Glucose value");
  const save = screen.getByRole("button", { name: "Add reading" });
  await user.click(save);
  expect(screen.getByRole("alert")).toHaveTextContent("Please enter a glucose value.");
  for (const value of ["39", "600.5", "111.2", "601", "1e2"]) {
    await user.clear(field);
    await user.type(field, value);
    await user.click(save);
    expect(screen.getByRole("alert")).toHaveTextContent("whole number between 40 and 600");
  }
  expect(post).not.toHaveBeenCalled();
});

test("a future date is rejected, and a conflicting slot keeps the value for correction", async () => {
  const user = userEvent.setup();
  const onSaved = vi.fn();
  const message = "You already have a Morning (fasting) reading for this date.";
  const post = vi.spyOn(api, "post")
    .mockRejectedValueOnce({ response: { data: { message } } })
    .mockResolvedValueOnce({ data: { message: "Reading added." } });
  render(<GlucoseForm onSaved={onSaved} />);
  const date = screen.getByLabelText("Date");
  const value = screen.getByLabelText("Glucose value");
  const save = screen.getByRole("button", { name: "Add reading" });
  await user.type(value, "40");
  await user.clear(date);
  await user.type(date, "9999-12-31");
  await user.click(save);
  expect(screen.getByRole("alert")).toHaveTextContent("Date cannot be in the future.");
  expect(post).not.toHaveBeenCalled();

  await user.clear(date);
  await user.type(date, "2024-01-15");
  await user.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(value).toHaveValue("40");
  expect(onSaved).not.toHaveBeenCalled();

  await user.clear(date);
  await user.type(date, "2024-01-16");
  await user.click(save);
  expect(post).toHaveBeenLastCalledWith("/readings", {
    reading_date: "2024-01-16", slot: "Morning fasting", glucose_value: 40,
  });
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(value).toHaveValue("");
});

test("editing preserves the original date and slot and updates the correct reading", async () => {
  const user = userEvent.setup();
  const put = vi.spyOn(api, "put").mockResolvedValue({ data: { message: "Reading updated." } });
  const reading = { id: 42, reading_date: "2024-02-29", slot: "After lunch", glucose_value: 111 };
  render(<GlucoseForm reading={reading} onSaved={vi.fn()} />);
  const field = screen.getByLabelText("Glucose value");
  expect(field).toHaveValue("111");
  await user.clear(field);
  await user.type(field, "600");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(put).toHaveBeenCalledWith("/readings/42", {
    reading_date: "2024-02-29", slot: "After lunch", glucose_value: 600,
  });
});
