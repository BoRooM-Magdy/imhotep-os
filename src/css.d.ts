import 'react';

// Electron's frameless window uses the non-standard -webkit-app-region CSS
// property, which React's CSSProperties type does not include by default.
declare module 'react' {
  interface CSSProperties {
    WebkitAppRegion?: 'drag' | 'no-drag' | string;
  }
}
