import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";

type ImageSize={width:number;height:number;dpi?:number};
const headerLimit=1024*1024;
const maxImageDimension=100000;
function checked(width:number,height:number,dpi?:number):ImageSize {
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width>maxImageDimension||height>maxImageDimension) throw Error("Invalid image dimensions");
  return {width,height,dpi:typeof dpi==="number"&&Number.isFinite(dpi)&&dpi>0?dpi:undefined};
}
function header(file:string):Buffer {
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try {
    const st=fs.fstatSync(fd);
    if(!st.isFile()||st.nlink!==1)throw Error("Unsafe PDF image");
    const buf=Buffer.alloc(Math.min(st.size,headerLimit));
    return buf.subarray(0,fs.readSync(fd,buf,0,buf.length,0));
  } finally{fs.closeSync(fd);}
}
function rasterSize(b:Buffer):ImageSize|undefined{
  if(b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){
    let dpi:number|undefined;
    for(let off=8;off+12<=b.length;){const len=b.readUInt32BE(off);if(len>b.length-off-12)break;
      if(b.toString("ascii",off+4,off+8)==="pHYs"&&len===9&&b[off+16]===1){dpi=Math.max(b.readUInt32BE(off+8),b.readUInt32BE(off+12))*.0254;break;}
      off+=len+12;
    }
    return checked(b.readUInt32BE(16),b.readUInt32BE(20),dpi);
  }
  if(b.length>=10&&/^GIF8[79]a$/.test(b.toString("ascii",0,6)))return checked(b.readUInt16LE(6),b.readUInt16LE(8));
  if(b.length>=26&&b.toString("ascii",0,2)==="BM"){
    const dib=b.readUInt32LE(14);
    if(dib===12)return checked(b.readUInt16LE(18),b.readUInt16LE(20));
    if(dib>=40&&b.length>=54)return checked(b.readInt32LE(18),Math.abs(b.readInt32LE(22)),Math.max(b.readInt32LE(38),b.readInt32LE(42))*.0254);
  }
  if(b.length>=12&&b.toString("ascii",0,4)==="RIFF"&&b.toString("ascii",8,12)==="WEBP"){
    for(let off=12;off+8<=b.length;){const type=b.toString("ascii",off,off+4),len=b.readUInt32LE(off+4),p=off+8;
      if(type==="VP8X"&&p+10<=b.length)return checked(1+b.readUIntLE(p+4,3),1+b.readUIntLE(p+7,3));
      if(type==="VP8L"&&p+5<=b.length&&b[p]===47){const bits=b.readUInt32LE(p+1);return checked((bits&0x3fff)+1,((bits>>>14)&0x3fff)+1);}
      if(type==="VP8 "&&p+10<=b.length&&b[p+3]===157&&b[p+4]===1&&b[p+5]===42)return checked(b.readUInt16LE(p+6)&0x3fff,b.readUInt16LE(p+8)&0x3fff);
      if(len>b.length-p)break;off=p+len+(len%2);
    }
  }
  if(b.length>=4&&b[0]===255&&b[1]===216){
    let dpi:number|undefined;
    for(let off=2;off+4<=b.length;){if(b[off++]!==255)break;while(off<b.length&&b[off]===255)off++;const marker=b[off++];if(marker===217||marker===218)break;if(marker===1||(marker>=208&&marker<=215))continue;if(off+2>b.length)break;const length=b.readUInt16BE(off);if(length<2||off+length>b.length)break;const p=off+2;
      if(marker===224&&length>=16&&b.toString("ascii",p,p+5)==="JFIF\0"){const unit=b[p+7],density=Math.max(b.readUInt16BE(p+8),b.readUInt16BE(p+10));if(unit===1||unit===2)dpi=density*(unit===2?2.54:1);}
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&length>=8)return checked(b.readUInt16BE(p+3),b.readUInt16BE(p+1),dpi);
      off+=length;
    }
  }
  if(b.length>=8&&(b.toString("ascii",0,2)==="II"||b.toString("ascii",0,2)==="MM")){
    const little=b.toString("ascii",0,2)==="II",u16=(i:number)=>little?b.readUInt16LE(i):b.readUInt16BE(i),u32=(i:number)=>little?b.readUInt32LE(i):b.readUInt32BE(i);
    if(u16(2)===42){const off=u32(4);if(off+2<=b.length){const count=u16(off);let w=0,h=0,x=0,y=0,unit=2;for(let j=0;j<count&&off+2+(j+1)*12<=b.length;j++){const i=off+2+j*12,tag=u16(i),type=u16(i+2),n=u32(i+4);if(n!==1)continue;
       const scalar=type===3?u16(i+8):type===4?u32(i+8):undefined;
       if(tag===256&&scalar!==undefined)w=scalar;if(tag===257&&scalar!==undefined)h=scalar;if(tag===296&&scalar!==undefined)unit=scalar;
       if((tag===282||tag===283)&&type===5){const p=u32(i+8);if(p+8<=b.length&&u32(p+4)){if(tag===282)x=u32(p)/u32(p+4);else y=u32(p)/u32(p+4);}}
     }return checked(w,h,unit===2?Math.max(x,y):unit===3?Math.max(x,y)*2.54:undefined);}}
  }
}
function svgSize(b:Buffer):ImageSize|undefined {
  const raw=b.toString("utf8");
  // The stage validates SVGs before copying, so this is only dimension parsing.
  // Reject declarations/entities or incomplete/corrupt headers again without resolving external resources.
  if(/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error("Unsafe SVG declarations");
  let malformed=false;
  const parsed=new DOMParser({errorHandler:{warning:()=>{malformed=true},error:()=>{malformed=true},fatalError:()=>{malformed=true}}}).parseFromString(raw,"application/xml");
  const svg=parsed.documentElement;
  if(malformed||!svg||svg.localName!=="svg"||svg.namespaceURI!=="http://www.w3.org/2000/svg")throw Error("Invalid SVG dimensions");
  function px(s:string):number|undefined{
    const m=/^([0-9]+(?:\.[0-9]+)?)(px|mm|cm|in|pt|pc)?$/i.exec(s.trim());if(!m)return;
    const unit=m[2]?.toLowerCase()||"px";const ratios:Record<string,number>={px:1,mm:96/25.4,cm:96/2.54,in:96,pt:96/72,pc:16};return Number(m[1])*(ratios[unit]||1);
  }
  let w=px(svg.getAttribute("width")||""),h=px(svg.getAttribute("height")||"");
  const view=(svg.getAttribute("viewBox")||"").trim().split(/[\s,]+/).map(Number);
  if(view.length===4&&view.every(Number.isFinite)&&view[2]>0&&view[3]>0){if(w&&!h)h=w*view[3]/view[2];else if(h&&!w)w=h*view[2]/view[3];else if(!w&&!h){w=view[2];h=view[3];}}
  if(w&&h)return checked(w,h);
}
function locate(workspace:string,name:string):string {
  const root=path.resolve(workspace,"media/src");
  if(fs.realpathSync(root)!==root||!fs.lstatSync(root).isDirectory())throw Error("Unsafe PDF image directory");
  const hits:string[]=[];
  for(const rel of fs.readdirSync(root,{withFileTypes:true})){
    if(rel.isFile()&&rel.name===name)hits.push(path.join(root,name));
    if(rel.isDirectory())for(const entry of fs.readdirSync(path.join(root,rel.name),{withFileTypes:true}))if(entry.name===name&&entry.isFile())hits.push(path.join(root,rel.name,name));
  }
  if(hits.length!==1)throw Error("Missing or ambiguous PDF image "+name);
  const resolved=fs.realpathSync(hits[0]);if(resolved!==hits[0]||!resolved.startsWith(root+path.sep))throw Error("Unsafe PDF image "+name);
  return resolved;
}
export function fitReviewedPdfImages(source:string,pdfWorkspaceRoot:string):string {
  // Generated reviewed images are single-line, validated basenames with empty attributes.
  // Do not touch arbitrary literals or image-like text in fenced code blocks.
  let literal=false;
  const cache=new Map<string,string>();
  return source.replace(/^(.*)$/gm,(line:string)=>{
    if(/^\s*(?:----|\.\.\.\.)\s*$/.test(line)){literal=!literal;return line;}
    if(literal)return line;
    const m=/^image::([A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:png|jpe?g|gif|svg|webp|tiff?|bmp))\[\](\r?)$/i.exec(line);if(!m)return line;
    const name=m[1];if(name.includes(".."))throw Error("Unsafe PDF image "+name);
    let attrs=cache.get(name);
    if(!attrs){
      const file=locate(pdfWorkspaceRoot,name),b=header(file);
      const d=/\.svg$/i.test(name)?svgSize(b):rasterSize(b);
      if(!d)throw Error("Unable to measure PDF image "+name);
      // A4 TRD printable area <= 165mm x 229.6mm. Leave room for captions and page chrome.
      // Never upscale above native 96-dpi default; honour higher embedded raster density.
      const scale=Math.min(150/d.width,210/d.height,25.4/Math.max(96,d.dpi||96));
      // Preserve the aspect ratio to three decimal places, rounding down.
      const fmt=(n:number)=>Math.floor(n*1000)/1000;
      attrs="width="+fmt(d.width*scale)+"mm,height="+fmt(d.height*scale)+"mm";
      cache.set(name,attrs);
    }
    return "image::"+name+"["+attrs+"]"+m[2];
  });
}
