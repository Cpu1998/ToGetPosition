#!/usr/bin/env node
// CLI entry: compute tight bounding boxes for a 3D Tiles dataset and write a
// Markdown report. Output is Markdown only (per confirmed plan).
import { Command } from 'commander';
import { writeFile } from 'node:fs/promises';
import { runPipeline } from './pipeline.js';
import { buildReport } from './report.js';

const program = new Command();
program
  .name('tgp')
  .description('Compute tight per-tile and overall bounding boxes from a 3D Tiles dataset (actual geometry, not the conservative boundingVolume).')
  .argument('<tileset>', 'path or URL to tileset.json')
  .option('-o, --out <file>', 'output Markdown report', 'report.md')
  .option('-c, --concurrency <n>', 'fetch concurrency', '12')
  .action(async (tileset, opts) => {
    const concurrency = Math.max(1, parseInt(opts.concurrency, 10) || 12);
    process.stderr.write(`Loading tileset: ${tileset}\n`);
    const data = await runPipeline(tileset, {
      concurrency,
      onProgress: (d, t) => {
        if (d === t || d % 25 === 0) process.stderr.write(`  processed ${d}/${t}\n`);
      },
    });

    const md = buildReport(data);
    await writeFile(opts.out, md, 'utf8');

    process.stderr.write(`\nDone: ${data.processed}/${data.total} tiles ok, ${data.skipped} skipped.\n`);
    process.stderr.write(`Coordinate system: ${data.coordSystem}\n`);
    if (data.georef && data.overallLLA) {
      process.stderr.write(`Center LLA: lon=${data.overallLLA.lon.toFixed(6)} lat=${data.overallLLA.lat.toFixed(6)} h=${data.overallLLA.height.toFixed(1)}\n`);
    }
    process.stderr.write(`Report written to: ${opts.out}\n`);
  });

program.parseAsync(process.argv);
