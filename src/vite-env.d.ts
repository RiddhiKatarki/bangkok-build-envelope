/// <reference types="vite/client" />
declare module 'clipper2-wasm/dist/es/clipper2z.js' {
  const factory: (opts?: { locateFile?: (path: string) => string }) => Promise<unknown>;
  export default factory;
}
