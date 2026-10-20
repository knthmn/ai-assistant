export function visiblePageHeading() {
  return Array.from(document.querySelectorAll<HTMLElement>("main h1")).find(
    (heading) => heading.checkVisibility(),
  );
}
