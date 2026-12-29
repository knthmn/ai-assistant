import * as z from "zod";

const Text = z.array(z.object({ plain_text: z.string() }).loose());
const Named = z.object({ name: z.string() });
const Person = z.object({ id: z.string(), name: z.string().nullish() });
const Files = z.array(
  z.object({
    name: z.string().nullish(),
    external: z.object({ url: z.string() }).optional(),
  }),
);
const Value = z.object({ type: z.string() }).loose();
const maxReferences = 25;

export function plainText(value: unknown) {
  const text = Text.safeParse(value);
  return text.success ? text.data.map((part) => part.plain_text).join("") : "";
}
export function titleOf(properties: Record<string, unknown> | undefined) {
  for (const property of Object.values(properties ?? {})) {
    const value = Value.safeParse(property);
    if (value.success && value.data.type === "title")
      return plainText(value.data["title"]);
  }
  return "";
}
function person(value: unknown) {
  const parsed = Person.safeParse(value);
  return parsed.success
    ? { id: parsed.data.id, name: parsed.data.name ?? undefined }
    : value;
}
function mentions(value: unknown) {
  return Array.isArray(value)
    ? value.filter((part) => Value.safeParse(part).data?.type === "mention")
        .length
    : 0;
}
function partial(value: unknown, incomplete: boolean) {
  return incomplete ? { value, incomplete: true } : value;
}
export function propertyValue(property: unknown): unknown {
  const parsed = Value.safeParse(property);
  if (!parsed.success) return property;
  const { type } = parsed.data;
  const value = parsed.data[type];
  switch (type) {
    case "title":
    case "rich_text":
      return partial(plainText(value), mentions(value) >= maxReferences);
    case "select":
    case "status":
      return Named.safeParse(value).data?.name ?? null;
    case "multi_select":
      return (
        z
          .array(Named)
          .safeParse(value)
          .data?.map((o) => o.name) ?? value
      );
    case "people":
      return Array.isArray(value)
        ? partial(value.map(person), value.length >= maxReferences)
        : value;
    case "created_by":
    case "last_edited_by":
      return person(value);
    case "relation": {
      const pages = z.array(z.object({ id: z.string() })).safeParse(value);
      return pages.success
        ? partial(
            pages.data.map((page) => page.id),
            parsed.data["has_more"] === true,
          )
        : value;
    }
    case "files":
      return (
        Files.safeParse(value).data?.map((file) => ({
          name: file.name ?? undefined,
          url: file.external?.url,
        })) ?? value
      );
    case "formula":
      return propertyValue(value);
    case "rollup": {
      const rollup = Value.safeParse(value);
      return rollup.success && Array.isArray(rollup.data["array"])
        ? partial(
            rollup.data["array"].map(propertyValue),
            rollup.data["array"].length >= maxReferences,
          )
        : propertyValue(value);
    }
    case "unsupported":
    case "incomplete":
      return { value: null, note: "Notion did not compute this value." };
    default:
      return value === undefined ? property : value;
  }
}
export function propertyValues(properties: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(properties).map(([name, value]) => [
      name,
      propertyValue(value),
    ]),
  );
}
const Settings = z.object({
  options: z.array(Named).optional(),
  groups: z.array(Named).optional(),
  data_source_id: z.string().optional(),
  format: z.string().optional(),
});
export function column(name: string, property: unknown) {
  const parsed = Value.safeParse(property);
  if (!parsed.success) return { name };
  const { type } = parsed.data;
  const settings = Settings.safeParse(parsed.data[type]).data;
  return {
    name,
    type,
    options: settings?.options?.map((option) => option.name),
    groups: settings?.groups?.map((group) => group.name),
    relatedDataSource: settings?.data_source_id,
    format: settings?.format,
  };
}
export function withoutSignatures(markdown: string) {
  return markdown.replace(/\?[^\s"'<>()?]+/gu, (query) =>
    query.includes("X-Amz-Signature=") && query.includes("X-Amz-Credential=")
      ? "?signature-removed"
      : query,
  );
}
