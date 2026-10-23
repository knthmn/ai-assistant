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
  source: "agent",
  description: "Add a task to Notion",
  path: "/persist/skills/notion-tasks/SKILL.md",
  problem: null,
};

const builtIn: SkillDto = {
  name: "secrets",
  source: "app",
  description: "How to use secrets",
  path: "/app/skills/secrets/SKILL.md",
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

async function findSkill(name: string) {
  return within(await screen.findByRole("article", { name }));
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
  });

  it("explains an empty skill list", async () => {
    mocks.list.mockResolvedValue({ skills: [], omitted: 0 });
    render(<SkillsSection />, { wrapper });

    expect(
      await screen.findByText(/The assistant has no skills yet\./),
    ).toBeVisible();
  });

  it("shows a skill and loads its instructions on demand", async () => {
    mocks.list.mockResolvedValue({ skills: [skill], omitted: 0 });
    mocks.read.mockResolvedValue({
      body: "# Steps\n\nRun `add-task.sh`.",
      files: ["scripts/add-task.sh"],
    });
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("notion-tasks");
    expect(item.getByText("Add a task to Notion")).toBeVisible();
    expect(
      item.getByText("/persist/skills/notion-tasks/SKILL.md"),
    ).toBeVisible();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(item.getByRole("button", { name: "Instructions" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(item.queryByRole("heading", { name: "Steps" })).toBeNull();

    fireEvent.click(item.getByRole("button", { name: "Instructions" }));
    expect(
      await item.findByRole("heading", { name: "Steps", level: 4 }),
    ).toBeVisible();
    expect(item.getByText("scripts/add-task.sh")).toBeVisible();
    expect(mocks.read).toHaveBeenCalledWith({
      source: "agent",
      name: "notion-tasks",
    });
    expect(item.getByRole("button", { name: "Instructions" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("shows built-in skills without delete", async () => {
    mocks.list.mockResolvedValue({ skills: [builtIn], omitted: 0 });
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("secrets");
    expect(item.getByText("Built in")).toBeVisible();
    expect(
      item.queryByRole("button", { name: "Actions for secrets" }),
    ).toBeNull();
  });

  it("explains a skill the assistant cannot use", async () => {
    mocks.list.mockResolvedValue({
      skills: [{ ...skill, description: null, problem: "missing-description" }],
      omitted: 0,
    });
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("notion-tasks");
    expect(
      item.getByText(
        /The assistant cannot use this skill: it has no description\. Ask the assistant to fix it\./,
      ),
    ).toBeVisible();
  });

  it("deletes a skill and announces it", async () => {
    mocks.list.mockResolvedValueOnce({ skills: [skill], omitted: 0 });
    mocks.list.mockResolvedValue({ skills: [], omitted: 0 });
    mocks.delete.mockResolvedValue(undefined);
    render(<SkillsSection />, { wrapper });

    await findSkill("notion-tasks");
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for notion-tasks" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete skill" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("Delete the skill notion-tasks?"),
    ).toBeVisible();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete skill" }),
    );

    await waitFor(() => {
      expect(mocks.delete).toHaveBeenCalledWith({ name: "notion-tasks" });
    });
    const status = (await screen.findByText("Skill deleted.")).parentElement;
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveFocus();
  });

  it("announces a skill that was already deleted", async () => {
    mocks.list.mockResolvedValueOnce({ skills: [skill], omitted: 0 });
    mocks.list.mockResolvedValue({ skills: [], omitted: 0 });
    mocks.delete.mockRejectedValue(
      new ORPCError("SKILL_NOT_FOUND", { status: 404 }),
    );
    render(<SkillsSection />, { wrapper });

    await findSkill("notion-tasks");
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for notion-tasks" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete skill" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete skill" }),
    );

    const status = (
      await screen.findByText("This skill was deleted in the meantime.")
    ).parentElement;
    expect(status).toHaveFocus();
  });

  it("retries a failed skill list", async () => {
    mocks.list.mockRejectedValueOnce(new Error("offline"));
    render(<SkillsSection />, { wrapper });

    expect(
      await screen.findByText("Could not load the skills. Try again."),
    ).toBeVisible();
    mocks.list.mockResolvedValue({ skills: [skill], omitted: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await findSkill("notion-tasks")).toBeDefined();
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Skills" })).toHaveFocus();
    });
  });

  it("retries failed instructions and shows relative links as text", async () => {
    mocks.list.mockResolvedValue({ skills: [skill], omitted: 0 });
    mocks.read.mockRejectedValueOnce(new Error("offline"));
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("notion-tasks");
    fireEvent.click(item.getByRole("button", { name: "Instructions" }));
    expect(
      await item.findByText("Could not load the instructions."),
    ).toBeVisible();
    mocks.read.mockResolvedValue({
      body: "See [the guide](references/GUIDE.md).",
      files: [],
    });
    fireEvent.click(item.getByRole("button", { name: "Try again" }));
    expect(
      await item.findByText("references/GUIDE.md", { selector: "code" }),
    ).toBeVisible();
    await waitFor(() => {
      expect(item.getByRole("button", { name: "Instructions" })).toHaveFocus();
    });
    expect(item.queryByRole("link", { name: "the guide" })).toBeNull();
  });

  it("explains instructions that cannot be shown", async () => {
    mocks.list.mockResolvedValue({
      skills: [{ ...skill, description: null, problem: "too-large" }],
      omitted: 0,
    });
    mocks.read.mockResolvedValue({ body: null, files: [] });
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("notion-tasks");
    fireEvent.click(item.getByRole("button", { name: "Instructions" }));
    expect(
      await item.findByText(
        "The instructions cannot be shown. See the problem above.",
      ),
    ).toBeVisible();
  });

  it("announces a skill that disappeared before its instructions loaded", async () => {
    mocks.list.mockResolvedValueOnce({ skills: [skill], omitted: 0 });
    mocks.list.mockResolvedValue({ skills: [], omitted: 0 });
    mocks.read.mockRejectedValue(
      new ORPCError("SKILL_NOT_FOUND", { status: 404 }),
    );
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("notion-tasks");
    fireEvent.click(item.getByRole("button", { name: "Instructions" }));
    const status = (
      await screen.findByText("This skill was deleted in the meantime.")
    ).parentElement;
    expect(status).toHaveFocus();
  });

  it("reports a failed delete", async () => {
    mocks.list.mockResolvedValue({ skills: [skill], omitted: 0 });
    mocks.delete.mockRejectedValue(new Error("offline"));
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("notion-tasks");
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for notion-tasks" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete skill" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete skill" }),
    );

    expect(
      await item.findByText("Could not delete the skill. Try again."),
    ).toHaveFocus();
  });

  it("tells the user how to fix a broken built-in skill and counts hidden folders", async () => {
    mocks.list.mockResolvedValue({
      skills: [{ ...builtIn, description: null, problem: "missing-name" }],
      omitted: 3,
    });
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("secrets");
    expect(item.getByText(/Update the app to fix it\./)).toBeVisible();
    expect(
      screen.getByText(/3 more skill folders are not listed\./),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Ask the assistant to delete skills it no longer needs\./,
      ),
    ).toBeVisible();
  });

  it("announces only the deletion when the instructions are open", async () => {
    mocks.list.mockResolvedValueOnce({ skills: [skill], omitted: 0 });
    mocks.list.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({ skills: [], omitted: 0 });
          }, 50);
        }),
    );
    mocks.read.mockResolvedValueOnce({ body: "Steps", files: [] });
    mocks.read.mockRejectedValue(
      new ORPCError("SKILL_NOT_FOUND", { status: 404 }),
    );
    mocks.delete.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, 20);
        }),
    );
    render(<SkillsSection />, { wrapper });

    const item = await findSkill("notion-tasks");
    fireEvent.click(item.getByRole("button", { name: "Instructions" }));
    expect(await item.findByText("Steps")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for notion-tasks" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete skill" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete skill" }),
    );

    expect(await screen.findByText("Skill deleted.")).toBeVisible();
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText("This skill was deleted in the meantime."),
    ).toBeNull();
  });
});
