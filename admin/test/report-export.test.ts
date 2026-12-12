import {describe,it,expect} from 'vitest';
import {csvCell,reportCsv} from '../app/report-export';
import type {AdminReport} from '@safar/shared';
describe('report CSV download',()=>{
 it('escapes quotes, commas, newlines and blocks spreadsheet formula injection',()=>{
  expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  for(const value of ['=HYPERLINK("bad")','+923000000062','-1+2','@SUM(A1)',' \n=1+1','\tformula'])expect(csvCell(value).startsWith('"\'')).toBe(true);
  expect(csvCell('PKR 1,000.00')).toBe('"PKR 1,000.00"');
 });
 it('downloads the generated columns, filters, totals and all report rows with a UTF-8 BOM',()=>{
  const report:AdminReport={kind:'accounts',title:'Accounts',generatedAt:'2026-11-27T00:00:00Z',timezone:'Asia/Karachi',filters:[{label:'Status',value:'ACTIVE'}],columns:[{key:'name',label:'Name'},{key:'phone',label:'Phone'}],rows:[{name:'سفر',phone:'+923000000062'},{name:'Second row',phone:'—'}],totals:[{label:'Records',value:'2'}],notes:['Pakistan time']};
  const csv=reportCsv(report);expect(csv[0]).toBe('\uFEFF');expect(csv).toContain('"Status","ACTIVE"');expect(csv).toContain('"Records","2"');expect(csv).toContain('"Name","Phone"');expect(csv).toContain('"سفر","\'+923000000062"');expect(csv).toContain('"Second row","—"');expect(csv).toContain('05:00:00');
 });
});
