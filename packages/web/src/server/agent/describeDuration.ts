export function describeDuration(seconds: number): string {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return minutes === 1 ? "a minute" : `${String(minutes)} minutes`;
  }
  return `${String(seconds)} seconds`;
}
