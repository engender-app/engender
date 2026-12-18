/* Written by the engender:licence-notices plugin in vite.config.ts from
   what the build bundled. */
declare module 'virtual:licence-notices' {
  const notices: import('#lib/licences/notices.ts').Notices;
  export default notices;
}
