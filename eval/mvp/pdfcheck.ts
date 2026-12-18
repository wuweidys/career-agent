import { readFileSync } from 'node:fs';
import { readPdf } from '../../src/pdf.ts';
const dir='C:/Users/oyf/AppData/Local/Temp/ctd/resumes';
for(const id of ['R01','R02','R03','R04','R05']){
  const b=readFileSync(`${dir}/${id}.pdf`);
  const pages=await readPdf(b);
  console.log(`\n===== ${id} pages=${pages.length} chars=${pages.map(p=>p.length).join(',')} =====`);
  pages.forEach((p,i)=>console.log(`--- page ${i+1} ---\n${p.slice(0,1600)}`));
}
