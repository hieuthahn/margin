/**
 * Lint a DESIGN.md with the official linter and export its tokens to other formats.
 * @param {string} markdown
 * @returns {Promise<object>} the designmd message for the extension
 */
export async function inspectDesignMd (markdown) {
  const {
    lint,
    CssVarsEmitterHandler,
    DtcgEmitterHandler,
    serializeCssVars,
    serializeTailwindV4,
    TailwindV4EmitterHandler,
  } = await import('@google/design.md/linter');
  const report = lint(markdown);
  const tailwind = new TailwindV4EmitterHandler().execute(report.designSystem);
  const dtcg = new DtcgEmitterHandler().execute(report.designSystem);
  const cssVars = new CssVarsEmitterHandler().execute(report.designSystem);

  return {
    type: 'designmd',
    summary: report.summary,
    findings: report.findings
      .filter((finding) => finding.severity !== 'info')
      .map(({ severity, path, message }) => ({ severity, path, message })),
    exports: {
      'tailwind-theme.css': tailwind.success ? serializeTailwindV4(tailwind.data.theme) : null,
      'tokens.json': dtcg.success ? `${JSON.stringify(dtcg.data, null, 2)}\n` : null,
      'tokens.css': cssVars.success ? serializeCssVars(cssVars.data.declarations) : null,
    },
  };
}
