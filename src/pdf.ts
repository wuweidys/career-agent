import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { fileURLToPath } from 'node:url';

export async function readPdf(buffer: Buffer): Promise<string[]> {
  if (buffer.length > 10485760 || buffer.subarray(0,5).toString() !== '%PDF-') throw Error('请选择有效的文本型 PDF（最多 10 MB）');
  const task = getDocument({data:new Uint8Array(buffer),isEvalSupported:false,useSystemFonts:false,
    cMapUrl:fileURLToPath(new URL('../node_modules/pdfjs-dist/cmaps/',import.meta.url)).replaceAll('\\','/'),cMapPacked:true});
  try {
    const pdf=await task.promise;
    if(pdf.numPages>30)throw Error('请使用 30 页以内的简历');
    const pages:string[]=[];
    for(let n=1;n<=pdf.numPages;n++){
      const page=await pdf.getPage(n);
      const content=await page.getTextContent();
      const text=content.items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':' '):'').join('').trim();
      if(text.length>12000)throw Error('单页文本过长，请改用手动输入');
      pages.push(text);
    }
    if(!pages.some(Boolean))throw Error('未找到可提取文本，扫描件请手动输入');
    return pages;
  }finally{await task.destroy();}
}
