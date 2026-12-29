function firstVisible(selector: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
    (heading) => heading.checkVisibility(),
  );
}

export function visiblePageHeading() {
  return (
    firstVisible("main [data-browser-heading]") ??
    firstVisible("main [data-panel-heading]") ??
    firstVisible("main h1")
  );
}
