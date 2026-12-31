import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AuthForm from "./AuthForm";
import * as api from "./api";

vi.mock("./api", () => ({ login: vi.fn(), register: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Email"), "a@test.com");
  await user.type(screen.getByLabelText("Password"), "password123");
}

describe("AuthForm", () => {
  it("shows the server's error and stays on the form", async () => {
    vi.mocked(api.login).mockRejectedValue(new Error("Wrong email or password"));
    const onAuthenticated = vi.fn();
    const user = userEvent.setup();
    render(<AuthForm onAuthenticated={onAuthenticated} />);

    await fill(user);
    await user.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText("Wrong email or password")).toBeTruthy();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("calls onAuthenticated after a successful login", async () => {
    vi.mocked(api.login).mockResolvedValue(undefined);
    const onAuthenticated = vi.fn();
    const user = userEvent.setup();
    render(<AuthForm onAuthenticated={onAuthenticated} />);

    await fill(user);
    await user.click(screen.getByRole("button", { name: "Log in" }));

    await vi.waitFor(() => expect(onAuthenticated).toHaveBeenCalledTimes(1));
    expect(api.login).toHaveBeenCalledWith("a@test.com", "password123");
  });

  it("can switch to registration", async () => {
    vi.mocked(api.register).mockResolvedValue(undefined);
    const onAuthenticated = vi.fn();
    const user = userEvent.setup();
    render(<AuthForm onAuthenticated={onAuthenticated} />);

    await user.click(screen.getByRole("button", { name: "Create an account" }));
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await vi.waitFor(() => expect(onAuthenticated).toHaveBeenCalledTimes(1));
    expect(api.register).toHaveBeenCalledWith("a@test.com", "password123");
    expect(api.login).not.toHaveBeenCalled();
  });
});