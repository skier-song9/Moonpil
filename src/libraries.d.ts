// vite.config.ts의 pilgiLibraries가 만들어 주는 목록.
declare module "virtual:pilgi-libraries" {
  const libraries: Array<{ file: string; size: number; hash: string }>;
  export default libraries;
}
