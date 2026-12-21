/**
 * dsh wiring for error-radar: reads the tool-trace sidecars (same JSONL
 * contract and default dir as dsh-plugin-tool-trace) and reports reliability.
 * Read-only on the sidecars.
 */
import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type {} from '@deepseek-ai/dsh-commands';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { parseRecordLine, type TraceLineLike } from './trace-line.ts';
import { alerts, reliability, renderRadar, type RadarOptions } from './radar.ts';
import { recentRecords, renderHealth, verdict } from './health.ts';

export const name = 'error-radar';
export const inject = ['commands'];

export interface Config {
  enabled: boolean;
  dataDir?: string;
  errorRateAlert: number; // percent
}

export const Config = Schema.object({
  enabled: Schema.boolean().default(true),
  dataDir: Schema.string(),
  errorRateAlert: Schema.number().min(1).max(100).default(20),
});

export function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2));
  return path;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function skippedNote(skipped: number, suffix = ''): string {
  return skipped ? `\n⚠ ${skipped} 行损坏被跳过${suffix}` : '';
}

export function readTrace(dataDir: string): { records: TraceLineLike[]; skipped: number } {
  const records: TraceLineLike[] = [];
  let skipped = 0;
  if (!existsSync(dataDir)) return { records, skipped };
  if (!statSync(dataDir).isDirectory()) throw new Error(`dataDir 不是目录: ${dataDir}`);
  for (const file of readdirSync(dataDir).filter((name) => /^tool-trace-\d{4}-(0[1-9]|1[0-2])\.jsonl$/.test(name)).sort()) {
    let content: string;
    try {
      content = readFileSync(join(dataDir, file), 'utf8');
    } catch (error) {
      throw new Error(`无法读取 ${file}: ${errorMessage(error)}`);
    }
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const record = parseRecordLine(line);
      if (record) records.push(record);
      else skipped++;
    }
  }
  return { records, skipped };
}

function daysError(received: string): string {
  return `--days 要是 1–365 的整数，收到「${received}」。例：/health --days 7`;
}

function parseDays(rawInput: unknown): { days: number } | { error: string } {
  const raw = String(rawInput ?? '').trim();
  if (!raw) return { days: 3 };
  const match = /^--days(?:=|\s+)(\S+)$/.exec(raw);
  if (!match) return { error: daysError(raw) };
  const token = match[1]!;
  if (!/^\d+$/.test(token)) return { error: daysError(token) };
  const days = Number(token);
  if (!Number.isInteger(days) || days < 1 || days > 365) return { error: daysError(token) };
  return { days };
}

export function apply(ctx: Context, config: Config): void {
  const log = ctx.logger('error-radar');
  if (!config.enabled) return void log.info('disabled by config');
  const dataDir = config.dataDir ? expandHome(config.dataDir) : join(homedir(), '.dsh', 'tool-trace');
  // Startup probe contract (family convention): a bad threshold must fail mount.
  if (!Number.isFinite(config.errorRateAlert) || config.errorRateAlert < 1 || config.errorRateAlert > 100) {
    throw new TypeError('error-radar: errorRateAlert must be a number between 1 and 100');
  }
  const readFailure = (error: unknown): string => `读取 tool-trace 失败（dataDir: ${dataDir}）：${errorMessage(error)}`;

  ctx.commands.register({
    name: 'radar',
    description: '工具可靠性雷达：错误率排行、连败、慢尾（读 tool-trace 数据）',
    handler: () => {
      let all: ReturnType<typeof readTrace>;
      try {
        all = readTrace(dataDir);
      } catch (error) {
        return { kind: 'error' as const, text: readFailure(error) };
      }
      if (!all.records.length) {
        return { kind: 'error', text: `还没有工具追踪数据（${dataDir}）。先装 dsh-plugin-tool-trace。${skippedNote(all.skipped)}` };
      }
      const options: RadarOptions = { errorRateAlert: config.errorRateAlert / 100 };
      const ranked = reliability(all.records);
      return { kind: 'success', text: renderRadar(ranked, alerts(ranked, options)) + skippedNote(all.skipped) };
    },
  });

  ctx.commands.register({
    name: 'health',
    description: '工具健康一屏：调用量/错误率/连败（系统性故障）/慢尾，直接给能不能开工（读 tool-trace；--days N 缩窗口，默认 3）',
    input: { hint: '[--days 3]' },
    handler: ({ rawInput }) => {
      const parsed = parseDays(rawInput);
      if ('error' in parsed) return { kind: 'error', text: parsed.error };
      const days = parsed.days;
      let all: ReturnType<typeof readTrace>;
      try {
        all = readTrace(dataDir);
      } catch (error) {
        return { kind: 'error', text: readFailure(error) };
      }
      const fullWindowNote = skippedNote(all.skipped, '（全量窗口统计）');
      if (!all.records.length) {
        return { kind: 'error', text: `还没有工具追踪数据（${dataDir}）。先装 dsh-plugin-tool-trace——本插件只读不写。${fullWindowNote}` };
      }
      const scoped = recentRecords(all.records, new Date(), days);
      if (!scoped.length) {
        return { kind: 'success', text: `最近 ${days} 天没有工具调用记录（窗口外还有 ${all.records.length} 条）。放宽些看：/health --days 30${fullWindowNote}` };
      }
      const options: RadarOptions = { errorRateAlert: config.errorRateAlert / 100 };
      const ranked = reliability(scoped);
      const found = alerts(ranked, options);
      const stamps = scoped.map((record) => record.at).sort();
      const report = renderHealth(verdict(ranked, found, { days, from: stamps[0] ?? null, to: stamps[stamps.length - 1] ?? null }), ranked, found);
      return { kind: 'success', text: report + fullWindowNote };
    },
  });

  log.info(`mounted · dataDir=${dataDir}`);
}
