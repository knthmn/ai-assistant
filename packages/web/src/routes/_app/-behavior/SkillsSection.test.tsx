import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { SkillDto } from "@/definitions/skill.defn";

import { SkillsSection } from "./SkillsSection";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  read: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({ client: { skill: mocks } }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const skill: SkillDto = {
  name: "notion-tasks",
  description: "Add a task to Notion",
  path: "/app/skills/notion-tasks/SKILL.md",
  problem: null,
};

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </ComponentTestingProvider>
  );
}

async function open() {
  fireEvent.click(await screen.findByRole("button", { name: skill.name }));
  return within(await screen.findByRole("dialog", { name: skill.name }));
}
async function remove() {
  const dialog = await open();
  fireEvent.click(dialog.getByRole("button", { name: "Delete skill" }));
  const confirm = within(
    await screen.findByRole("alertdialog", { name: `Delete ${skill.name}?` }),
  );
  fireEvent.click(confirm.getByRole("button", { name: "Delete skill" }));
  return confirm;
}

describe("SkillsSection", () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    mocks.list.mockResolvedValue({ skills: [skill], omitted: 0 });
    mocks.read.mockResolvedValue({
      body: "# Steps\n\nRun `add-task.sh`.",
      files: ["scripts/add-task.sh"],
    });
  });
  it("retries a failed list and explains an empty result", async () => {
    mocks.list
      .mockRejectedValueOnce(new Error())
      .mockResolvedValue({ skills: [], omitted: 0 });
    render(<SkillsSection />, { wrapper });
    await screen.findByText("Could not load the skills.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/No skills yet/)).toBeVisible();
  });
  it("shows problems first, filters by problem and searches descriptions", async () => {
    const good = Array.from({ length: 12 }, (_, n) => ({
      ...skill,
      name: `task-${String(n)}`,
      description: n === 11 ? "Find receipts" : "Standard procedure",
    }));
    mocks.list.mockResolvedValue({
      skills: [
        ...good,
        { ...skill, description: null, problem: "missing-file" },
      ],
      omitted: 3,
    });
    render(<SkillsSection />, { wrapper });
    await screen.findByText(skill.name);
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent(skill.name);
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText(/3 more skill folders/)).toBeVisible();
    const search = screen.getByRole("searchbox");
    function find(value: string) {
      fireEvent.change(search, { target: { value } });
    }
    find("RECEIPTS");
    expect(await screen.findByText("task-11")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    find("task-8");
    expect(await screen.findByText("task-8")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /With problems/ }));
    expect(await screen.findByText(/No skills match/)).toBeVisible();
    find("");
    expect(await screen.findByText(/Cannot be used/)).toBeVisible();
    const dialog = await open();
    expect(dialog.getByText(/Ask the assistant to fix it/)).toBeVisible();
    expect(dialog.queryByRole("button", { name: /Ask/ })).toBeNull();
  });
  it("loads instructions on demand with the path and files", async () => {
    render(<SkillsSection />, { wrapper });
    await screen.findByText(skill.name);
    expect(mocks.read).not.toHaveBeenCalled();
    const dialog = await open();
    expect(dialog.getByText(skill.path)).toBeVisible();
    expect(
      await dialog.findByRole("heading", { name: "Steps", level: 4 }),
    ).toBeVisible();
    expect(dialog.getByText("scripts/add-task.sh")).toBeVisible();
    expect(mocks.read).toHaveBeenCalledWith({ name: skill.name });
    expect(dialog.queryByRole("button", { name: /Ask/ })).toBeNull();
  });
  it("retries instructions and renders relative links as text", async () => {
    mocks.read.mockRejectedValueOnce(new Error()).mockResolvedValue({
      body: "See [the guide](references/GUIDE.md).",
      files: [],
    });
    render(<SkillsSection />, { wrapper });
    const dialog = await open();
    await dialog.findByText("Could not load the instructions.");
    fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
    expect(
      await dialog.findByText("references/GUIDE.md", { selector: "code" }),
    ).toBeVisible();
    expect(dialog.queryByRole("link")).toBeNull();
  });
  it("explains a missing file", async () => {
    mocks.list.mockResolvedValue({
      skills: [{ ...skill, problem: "missing-file" }],
      omitted: 0,
    });
    mocks.read.mockResolvedValue({ body: null, files: [] });
    render(<SkillsSection />, { wrapper });
    const dialog = await open();
    expect(
      await dialog.findByText(/instructions cannot be shown/),
    ).toBeVisible();
  });
  it("explains a disappeared skill and refreshes the list", async () => {
    mocks.read.mockRejectedValue(
      new ORPCError("SKILL_NOT_FOUND", { status: 404 }),
    );
    render(<SkillsSection />, { wrapper });
    const dialog = await open();
    expect(await dialog.findByText(/deleted in the meantime/)).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Delete skill" })).toBeNull();
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });
  it("retries deletion without rereading instructions", async () => {
    mocks.delete
      .mockRejectedValueOnce(new Error())
      .mockResolvedValue(undefined);
    render(<SkillsSection />, { wrapper });
    const confirm = await remove();
    await confirm.findByText("Could not delete the skill.");
    mocks.list.mockRejectedValue(new Error("offline"));
    fireEvent.click(confirm.getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(await screen.findByText(/No skills yet/)).toBeVisible();
    expect(mocks.delete).toHaveBeenCalledWith({ name: skill.name });
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });
  it("closes confirmation if the skill was already deleted", async () => {
    mocks.delete.mockRejectedValue(
      new ORPCError("SKILL_NOT_FOUND", { status: 404 }),
    );
    render(<SkillsSection />, { wrapper });
    await remove();
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(mocks.list).toHaveBeenCalledTimes(2);
  });
});
