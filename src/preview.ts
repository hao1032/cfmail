// Keep the Worker and the UI on the same allowlist. Never embed active documents.
export function previewType(value: string) {
  const type = value.split(";", 1)[0].trim().toLowerCase();
  return /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm|ogg)|text\/(plain|csv|markdown))$/.test(type) ? type : "";
}
