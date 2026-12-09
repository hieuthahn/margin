<!doctype html>
<html lang="{{lang}}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
/* vietnamese */
@font-face {
  font-family: 'Bricolage Grotesque';
  font-style: normal;
  font-weight: 400 800;
  font-stretch: 100%;
  font-display: block;
  src: url("assets/fonts/bricolage-vietnamese.woff2") format('woff2');
  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
}
/* latin-ext */
@font-face {
  font-family: 'Bricolage Grotesque';
  font-style: normal;
  font-weight: 400 800;
  font-stretch: 100%;
  font-display: block;
  src: url("assets/fonts/bricolage-latin-ext.woff2") format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
/* latin */
@font-face {
  font-family: 'Bricolage Grotesque';
  font-style: normal;
  font-weight: 400 800;
  font-stretch: 100%;
  font-display: block;
  src: url("assets/fonts/bricolage-latin.woff2") format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
/* vietnamese */
@font-face {
  font-family: 'Patrick Hand';
  font-style: normal;
  font-weight: 400;
  font-display: block;
  src: url("assets/fonts/patrick-vietnamese.woff2") format('woff2');
  unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
}
/* latin-ext */
@font-face {
  font-family: 'Patrick Hand';
  font-style: normal;
  font-weight: 400;
  font-display: block;
  src: url("assets/fonts/patrick-latin-ext.woff2") format('woff2');
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF;
}
/* latin */
@font-face {
  font-family: 'Patrick Hand';
  font-style: normal;
  font-weight: 400;
  font-display: block;
  src: url("assets/fonts/patrick-latin.woff2") format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
      :root { --paper: #f3f0e8; --dot: #cfc8ba; --ink: #1d1b18; --ink-soft: #5b554c; --pen: #5a55d6; --tape: rgb(143 140 247 / 0.55); }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1920px; height: 1080px; overflow: hidden; background: var(--paper); }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; font-family: "Bricolage Grotesque", sans-serif; color: var(--ink); }
      .dots { background-color: var(--paper); background-image: radial-gradient(circle, var(--dot) 1.6px, transparent 1.9px); background-size: 32px 32px; background-position: 16px 16px; }
      #paper { position: absolute; inset: 0; }
      .section { position: absolute; inset: 0; visibility: hidden; opacity: 0; }
      .world { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; transform-origin: 0 0; }
      .sheet { position: absolute; left: -1920px; top: -1080px; width: 5760px; height: 3240px; background-color: var(--paper); background-image: radial-gradient(circle, var(--dot) 1.6px, transparent 1.9px); background-size: 32px 32px; background-position: 16px 16px; }
      .capture { position: absolute; left: 96px; top: 180px; width: 1440px; height: 918px; border-radius: 14px; overflow: hidden; box-shadow: 0 0 0 1px rgb(29 27 24 / 0.14), 0 24px 48px -16px rgb(29 27 24 / 0.35); background: #fff; }
      .capture .still, .capture .shot { position: absolute; left: 0; top: 0; width: 1440px; height: 918px; }
      .tape { position: absolute; width: 170px; height: 42px; background: var(--tape); }
      .tape-a { left: 44px; top: 158px; }
      .tape-b { left: 1440px; top: 162px; }
      .note { position: absolute; width: 170px; font-family: "Patrick Hand", cursive; font-size: 33px; line-height: 1.08; color: var(--pen); text-wrap: balance; }
      .arrow { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; overflow: visible; }
      .line { position: absolute; left: 96px; top: 300px; transform-origin: 0 0; }
      .words { font-size: 270px; line-height: 1; font-weight: 750; letter-spacing: -0.045em; white-space: nowrap; }
      .words span { display: inline-block; }
      .words .accent { color: var(--pen); }
      .underline { position: absolute; height: 34px; overflow: visible; }
      .underline path { stroke-dasharray: 1; stroke-dashoffset: 1; }
      #flood { position: absolute; inset: 0; background: var(--pen); transform-origin: 0 50%; }
      #claim { position: absolute; inset: 0; }
      #claim .line { top: 430px; }
      #claim .words { font-size: 150px; }
      #endcard { position: absolute; inset: 0; }
      #end-mark { position: absolute; left: 0; right: 0; top: 330px; display: flex; justify-content: center; align-items: center; gap: 40px; }
      #end-icon { width: 180px; height: 180px; }
      #end-word { font-size: 200px; font-weight: 750; letter-spacing: -0.045em; line-height: 1; }
      #end-word span { display: inline-block; }
      #end-underline { position: absolute; left: 760px; top: 548px; width: 640px; height: 40px; overflow: visible; }
      #end-underline path { stroke-dasharray: 1; stroke-dashoffset: 1; }
      #end-tagline { position: absolute; left: 0; right: 0; top: 640px; text-align: center; font-size: 56px; font-weight: 500; letter-spacing: -0.02em; color: var(--ink-soft); }
      #end-tagline span { display: inline-block; margin: 0 0.12em; }
      #end-cta { position: absolute; left: 50%; top: 770px; margin-left: -190px; width: 380px; height: 92px; border-radius: 14px; background: var(--ink); color: var(--paper); display: flex; align-items: center; justify-content: center; font-size: 40px; font-weight: 650; letter-spacing: -0.01em; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{{total}}" data-width="1920" data-height="1080">
      <div id="paper" class="clip dots" data-start="0" data-duration="{{total}}" data-track-index="0"></div>
{{sections}}
      <div id="flood" class="clip" data-start="{{floodStart}}" data-duration="1" data-track-index="2"></div>
      <div id="claim" class="clip" data-start="{{claimStart}}" data-duration="2.5" data-track-index="1">
        <div class="line" id="claim-line"><h1 class="words"></h1><svg class="underline" viewBox="0 0 100 20" preserveAspectRatio="none" fill="none" stroke="#5a55d6" stroke-width="5" stroke-linecap="round"><path d="M2 13 C30 7 62 6 98 10" pathLength="1"/></svg></div>
      </div>
      <div id="endcard" class="clip" data-start="{{endStart}}" data-duration="3.5" data-track-index="1">
        <div id="end-mark"><img id="end-icon" src="assets/icon.png" alt=""><div id="end-word"></div></div>
        <svg id="end-underline" viewBox="0 0 100 20" preserveAspectRatio="none" fill="none" stroke="#5a55d6" stroke-width="5" stroke-linecap="round"><path d="M2 13 C30 7 62 6 98 10" pathLength="1"/></svg>
        <p id="end-tagline"></p>
        <div id="end-cta"></div>
      </div>
      {{audio}}
    </div>
    <script src="film-data.js"></script>
    <script src="film.js"></script>
  </body>
</html>
