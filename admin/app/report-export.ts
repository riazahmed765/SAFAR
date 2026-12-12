import type {AdminReport} from '@safar/shared';
export const reportTime=(value:string)=>new Date(value).toLocaleString('en-GB',{timeZone:'Asia/Karachi',hour12:false});
export function csvCell(value:string){
 // Keep text, phone numbers and user-entered notes from being evaluated as spreadsheet formulas.
 const safe=/^\s*[=+\-@]/.test(value)||/^[\t\r\n]/.test(value)?`'${value}`:value;
 return `"${safe.replaceAll('"','""')}"`;
}
export function reportCsv(report:AdminReport){
 const rows:string[][]=[['SAFAR',report.title],['Generated (Pakistan)',reportTime(report.generatedAt)],...report.filters.map(f=>[f.label,f.value]),[],...report.totals.map(t=>[t.label,t.value]),[],report.columns.map(c=>c.label),...report.rows.map(row=>report.columns.map(c=>row[c.key]??'')),[],...report.notes.map(n=>['Note',n])];
 return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
export function downloadReportCsv(report:AdminReport){
 const url=URL.createObjectURL(new Blob([reportCsv(report)],{type:'text/csv;charset=utf-8;'})),link=document.createElement('a');
 link.href=url;link.download=`safar-${report.kind}-${report.generatedAt.replace(/[:.]/g,'-')}.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
