// HTML files are bundled as text (build.mjs loader, vitest.config.ts plugin).
declare module "*.html" {
  const text: string;
  export default text;
}
