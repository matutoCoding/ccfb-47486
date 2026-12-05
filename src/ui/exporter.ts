// ============================================================
// 导出：厚度曲线 CSV / PNG、工艺卡（自包含可打印 HTML，内嵌曲线图）
// ============================================================

import type { Recipe, SimResult, TuneSuggestion } from '../core/types';
import { ThicknessChart } from './charts';

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(filename: string, text: string, mime = 'text/plain;charset=utf-8'): void {
  // 加 BOM，Excel 打开中文 CSV 不乱码
  const bom = mime.includes('csv') ? '﻿' : '';
  downloadBlob(filename, new Blob([bom + text], { type: mime }));
}

export function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const stamp = (): string => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
}

/** 厚度曲线 CSV（采样点 + 分区汇总） */
export function buildThicknessCsv(recipe: Recipe, result: SimResult): string {
  const lines: string[] = [];
  lines.push('# 吹膜泡管周向厚度曲线导出');
  lines.push(`# 配方,${csvCell(recipe.name)}`);
  lines.push(`# 导出时间,${new Date().toLocaleString('zh-CN')}`);
  lines.push(`# 平均厚度_um,${result.metrics.meanThicknessUm.toFixed(2)}`);
  lines.push(`# 厚度CV_pct,${result.metrics.cvPct.toFixed(3)}`);
  lines.push(`# 冷冻线均值_mm,${result.metrics.frostMeanMm.toFixed(1)}`);
  lines.push('');
  lines.push('角度(°),分区,膜厚(μm),偏差(%),冷冻线高度(mm),冷却指数,实际模隙(mm)');
  for (const s of result.samples) {
    lines.push(
      [
        s.deg.toFixed(2),
        s.zone + 1,
        s.thicknessUm.toFixed(3),
        s.deviationPct.toFixed(3),
        s.frostHeightMm.toFixed(1),
        s.coolingIndex.toFixed(4),
        s.dieGapMm.toFixed(3),
      ].map(csvCell).join(','),
    );
  }
  lines.push('');
  lines.push('分区汇总');
  lines.push('分区,中心角(°),平均膜厚(μm),膜厚标准差(μm),偏差(%),平均冷冻线(mm),冷却指数,风量(m3/h),风温(℃),模隙偏差(mm)');
  for (const z of result.zones) {
    lines.push(
      [
        z.zone + 1,
        z.centerDeg.toFixed(1),
        z.meanThicknessUm.toFixed(2),
        z.stdThicknessUm.toFixed(2),
        z.deviationPct.toFixed(2),
        z.frostHeightMm.toFixed(1),
        z.coolingIndex.toFixed(3),
        z.flow,
        z.airTempC,
        z.gapDeltaMm.toFixed(3),
      ].map(csvCell).join(','),
    );
  }
  return lines.join('\r\n');
}

export function exportThicknessCsv(recipe: Recipe, result: SimResult): void {
  downloadText(`厚度曲线_${safeName(recipe.name)}_${stamp()}.csv`, buildThicknessCsv(recipe, result), 'text/csv;charset=utf-8');
}

/** 离屏渲染厚度曲线图并返回 PNG dataURL（工艺卡内嵌） */
export function renderCurveDataUrl(result: SimResult, baseline: SimResult | null = null): string {
  const canvas = document.createElement('canvas');
  canvas.style.width = '760px';
  const chart = new ThicknessChart(canvas);
  chart.setData(result, baseline);
  // 同步绘制已完成；给一帧确保布局
  let url = '';
  try {
    url = canvas.toDataURL('image/png');
  } catch {
    url = '';
  }
  chart.destroy();
  return url;
}

// ------------------------------------------------------------
// 工艺卡 HTML（自包含、可打印）
// ------------------------------------------------------------
function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

function rowsHtml(rows: Array<Array<unknown>>): string {
  return rows
    .map(
      (r) =>
        `<tr>${r
          .map((c) => `<td>${typeof c === 'number' ? c : esc(c)}</td>`)
          .join('')}</tr>`,
    )
    .join('\n');
}

export function buildProcessCardHtml(
  recipe: Recipe,
  result: SimResult | null,
  tune: TuneSuggestion | null,
  chartUrl?: string,
): string {
  const m = result?.metrics;
  const matRows = recipe.materials.map((x) => [
    esc(x.name),
    esc(x.grade ?? '-'),
    x.mfr,
    x.density.toFixed(3),
    `${x.ratio}%`,
  ]);
  const zoneRows = (result?.zones ?? recipe.air.zoneFlow.map((_, z) => null)).map((z, i) => {
    const tz = tune?.zones[i];
    return [
      `Z${i + 1}`,
      `${((i + 0.5) * 45).toFixed(0)}°`,
      recipe.die.zoneGapDeltaMm[i].toFixed(2),
      recipe.air.zoneFlow[i],
      recipe.air.zoneTempC[i],
      z ? z.meanThicknessUm.toFixed(1) : '-',
      z ? `${z.deviationPct >= 0 ? '+' : ''}${z.deviationPct.toFixed(1)}%` : '-',
      z ? z.frostHeightMm.toFixed(0) : '-',
      tz ? `${tz.flowDelta >= 0 ? '+' : ''}${tz.flowDelta} / ${tz.tempDeltaC >= 0 ? '+' : ''}${tz.tempDeltaC.toFixed(1)}℃` : '-',
    ];
  });

  const kpi = m
    ? [
        ['平均膜厚', `${m.meanThicknessUm.toFixed(1)} μm`],
        ['厚度 CV', `${m.cvPct.toFixed(2)} %`],
        ['厚度极差', `${m.rangeUm.toFixed(1)} μm (${m.rangePct.toFixed(1)}%)`],
        ['目标达标率(±10%)', `${m.targetHitPct.toFixed(0)} %`],
        ['平均冷冻线高度', `${m.frostMeanMm.toFixed(0)} mm (±${m.frostStdMm.toFixed(0)})`],
        ['冷冻线范围', `${m.frostMinMm.toFixed(0)} ~ ${m.frostMaxMm.toFixed(0)} mm`],
        ['口模出线速度', `${m.dieExitSpeedMpm.toFixed(2)} m/min`],
        ['牵引速度', `${m.takeupSpeedMpm.toFixed(1)} m/min`],
        ['配比密度 / 熔指', `${m.blendDensity.toFixed(3)} g/cm³ / ${m.blendMfr.toFixed(2)}`],
        ['理论平均膜厚', `${m.theoreticalMeanUm.toFixed(1)} μm`],
      ]
    : [];

  const tuneBlock = tune
    ? `<section class="block tune">
        <h2>风环自动调优建议（模型预测）</h2>
        <p class="summary">${esc(tune.summary)}</p>
        <table><thead><tr><th>分区</th><th>中心角</th><th>当前偏差</th><th>预测偏差</th><th>风量建议(m³/h)</th><th>风温建议(℃)</th><th>说明</th></tr></thead>
        <tbody>${tune.zones
          .map(
            (z) => `<tr><td>Z${z.zone + 1}</td><td>${z.centerDeg.toFixed(0)}°</td>
            <td>${z.beforeDeviationPct >= 0 ? '+' : ''}${z.beforeDeviationPct.toFixed(1)}%</td>
            <td>${z.predictedDeviationPct >= 0 ? '+' : ''}${z.predictedDeviationPct.toFixed(1)}%</td>
            <td>${z.suggestedFlow}（Δ${z.flowDelta >= 0 ? '+' : ''}${z.flowDelta}）</td>
            <td>${z.suggestedTempC}（Δ${z.tempDeltaC >= 0 ? '+' : ''}${z.tempDeltaC.toFixed(1)}）</td>
            <td class="rationale">${esc(z.rationale)}</td></tr>`,
          )
          .join('\n')}</tbody></table>
      </section>`
    : `<section class="block"><h2>风环调优</h2><p class="muted">尚未生成自动建议。可在系统「风环分区」页点击「自动建议分区调整量」后再导出本工艺卡。</p></section>`;

  const chartBlock = chartUrl
    ? `<section class="block"><h2>周向厚度曲线</h2><img class="chart-img" src="${chartUrl}" alt="周向厚度曲线"/></section>`
    : '';

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/>
<title>工艺卡 · ${esc(recipe.name)}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;color:#0f172a;margin:0;background:#e2e8f0;padding:28px}
  .sheet{max-width:980px;margin:0 auto;background:#fff;border-radius:10px;padding:36px 40px;box-shadow:0 8px 30px rgba(2,6,23,.12)}
  h1{font-size:24px;margin:0 0 4px}
  .meta{color:#475569;font-size:13px;margin-bottom:18px;border-bottom:2px solid #0ea5e9;padding-bottom:14px}
  h2{font-size:16px;margin:26px 0 10px;padding-left:10px;border-left:4px solid #0ea5e9}
  table{width:100%;border-collapse:collapse;font-size:12.5px}
  th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}
  th{background:#f1f5f9;font-weight:700;white-space:nowrap}
  .kpi{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
  .kpi div{border:1px solid #cbd5e1;border-radius:8px;padding:8px 10px;background:#f8fafc}
  .kpi .k{font-size:11px;color:#64748b}.kpi .v{font-size:15px;font-weight:700;font-family:ui-monospace,monospace;margin-top:2px}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  .note{background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:10px 14px;font-size:13px;line-height:1.7}
  .summary{background:#ecfeff;border:1px solid #67e8f9;border-radius:8px;padding:10px 14px;font-size:13px;line-height:1.7}
  .rationale{font-size:11.5px;color:#334155;min-width:260px}
  .chart-img{width:100%;border:1px solid #cbd5e1;border-radius:8px}
  .foot{margin-top:28px;font-size:11px;color:#94a3b8;text-align:center;border-top:1px solid #e2e8f0;padding-top:12px}
  .sign{display:flex;justify-content:space-between;margin-top:34px;font-size:13px;color:#334155}
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border-radius:0;padding:10mm} .block{break-inside:avoid}}
</style></head>
<body><div class="sheet">
  <h1>吹膜生产线工艺卡</h1>
  <div class="meta">配方：<b>${esc(recipe.name)}</b>　｜　编号：${esc(recipe.id)}　｜　导出时间：${new Date().toLocaleString('zh-CN')}　｜　模型版本 v${result ? '—' : ''}Blown Film Lab</div>
  <div class="note">${esc(recipe.note ?? '')}</div>

  <section class="block"><h2>一、质量指标（仿真）</h2>
    <div class="kpi">${kpi.map(([k, v]) => `<div><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>
  </section>

  <div class="grid2">
    <section class="block"><h2>二、原料配比</h2>
      <table><thead><tr><th>原料</th><th>类别</th><th>熔指</th><th>密度</th><th>配比</th></tr></thead>
      <tbody>${rowsHtml(matRows)}</tbody></table>
    </section>
    <section class="block"><h2>三、工艺参数</h2>
      <table><tbody>${rowsHtml([
        ['口模直径', `${recipe.die.diameterMm} mm`],
        ['公称模隙', `${recipe.die.gapMm} mm`],
        ['风环安装高度', `${recipe.air.heightMm} mm`],
        ['风环环缝宽度', `${recipe.air.slotMm} mm`],
        ['吹胀比 BUR', recipe.process.bur.toFixed(2)],
        ['牵引比 TUR', recipe.process.tur.toFixed(2)],
        ['挤出产量', `${recipe.process.throughputKgh} kg/h`],
        ['熔体温度', `${recipe.process.meltTempC} ℃`],
        ['环境温度', `${recipe.process.ambientC} ℃`],
        ['夹辊高度', `${recipe.process.nipHeightMm} mm`],
        ['目标膜厚', `${recipe.process.targetThicknessUm} μm`],
      ])}</tbody></table>
    </section>
  </div>

  <section class="block"><h2>四、口模 / 风环 8 分区与厚度响应</h2>
    <table><thead><tr><th>分区</th><th>中心角</th><th>模隙偏差(mm)</th><th>风量(m³/h)</th><th>风温(℃)</th><th>分区均厚(μm)</th><th>厚度偏差</th><th>冷冻线(mm)</th><th>建议调整 Δ风量 / Δ风温</th></tr></thead>
    <tbody>${rowsHtml(zoneRows)}</tbody></table>
  </section>

  ${tuneBlock}
  ${chartBlock}

  <div class="sign"><span>工艺员：____________</span><span>班长：____________</span><span>日期：____________</span></div>
  <div class="foot">本工艺卡由「吹膜泡管厚度与冷却仿真系统」生成，仿真结果用于工艺调机参考，实际生产以在线测厚与现场试样为准。</div>
</div></body></html>`;
}

export function exportProcessCard(recipe: Recipe, result: SimResult | null, tune: TuneSuggestion | null): void {
  const chartUrl = result ? renderCurveDataUrl(result) : undefined;
  const html = buildProcessCardHtml(recipe, result, tune, chartUrl);
  downloadText(`工艺卡_${safeName(recipe.name)}_${stamp()}.html`, html, 'text/html;charset=utf-8');
}

/** 在新窗口打开工艺卡并唤起打印（可另存 PDF） */
export function printProcessCard(recipe: Recipe, result: SimResult | null, tune: TuneSuggestion | null): void {
  const chartUrl = result ? renderCurveDataUrl(result) : undefined;
  const html = buildProcessCardHtml(recipe, result, tune, chartUrl);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) {
    // 弹窗被拦截时退化为下载
    downloadBlob(`工艺卡_${safeName(recipe.name)}.html`, blob);
    return;
  }
  w.addEventListener('load', () => {
    setTimeout(() => {
      try {
        w.print();
      } catch {
        /* 忽略打印异常 */
      }
    }, 600);
  });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
