/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import os from 'node:os';
import path from 'node:path';
import { exportWebsite, refreshWebsite, exportWebsiteHelp, parseExportArguments } from '../../report_viewer/src/server/websiteExport.ts';

try {
  const options = parseExportArguments(process.argv.slice(2), path.join(os.homedir(), 'meadow-e2e-artifacts'));
  if (!options) console.log(exportWebsiteHelp);
  else if (options.refreshFrom) {
    const result = await refreshWebsite(options);
    console.log(`Refreshed viewer for ${result.runIds.length} run(s) at ${options.output}`);
  } else {
    process.env.REPORT_VIEWER_EXPORT = '1';
    process.env.REPORT_VIEWER_ARTIFACTS_ROOT = options.artifactsRoot;
    const { app } = await import('../../report_viewer/src/server/index.ts');
    const result = await exportWebsite(app, options);
    console.log(`Exported ${result.runIds.length} run(s) to ${options.output}`);
    console.log("Serve that directory with any static file server.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
