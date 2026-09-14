const {groupSelectionRects,sampleEvenly}=require('../lib/selectionProbes.js');

function samplesFor(items,pageNumber,pageHeight,pageWidth,styles) {
  const textItems=[];
  for(const item of items) {
    if(typeof item.str!=='string')continue;
    if(item.str.trim())textItems.push({...item});
    else if(item.hasEOL&&textItems.length)textItems[textItems.length-1].hasEOL=true;
  }
  const itemIndices=new Map(textItems.map((item,index)=>[item,index]));
  const rectangles=textItems.map(item=>{
    const fontHeight=Math.max(0.5,Math.hypot(item.transform[2],item.transform[3]));
    const style=styles[item.fontName]||{};
    const ascent=style.ascent??(style.descent?1+style.descent:0.8);
    const top=pageHeight-item.transform[5]-fontHeight*ascent;
    // An overlay such as U+0338 has no advance width, but is selectable text.
    // Giving its probe rectangle a tiny width prevents geometry code dropping it.
    return {left:item.transform[4],right:item.transform[4]+Math.max(item.width,0.5),top,bottom:top+fontHeight};
  });
  const pages=[{number:pageNumber,rect:{left:0,right:pageWidth,top:0,bottom:pageHeight}}];
  const grouped=groupSelectionRects(rectangles,pages);
  const buckets=grouped.map(()=>[]);
  textItems.forEach((item,index)=>{
    const rect=rectangles[index];
    const line=grouped.findIndex(line=>rect.left>=line.left-0.01&&rect.right<=line.right+0.01&&rect.top>=line.top-0.01&&rect.bottom<=line.bottom+0.01);
    // Keep even unusual/out-of-page glyphs as a diagnostic sample. Every item
    // belongs to exactly one line; overlapping rectangles cannot duplicate text.
    if(line<0)buckets.push([item]);else buckets[line].push(item);
  });
  const lines=buckets.filter(line=>line.length);
  const selection=(lines,kind)=>{
    const selected=lines.flat().sort((a,b)=>itemIndices.get(a)-itemIndices.get(b));
    const rects=selected.map(item=>rectangles[itemIndices.get(item)]);
    const visualLines=groupSelectionRects(rects,pages);
    const probes=sampleEvenly(visualLines.length?visualLines:rects,128).map(line=>({page:pageNumber,x:(line.left+line.right)/2,y:(line.top+line.bottom)/2}));
    return {kind,text:selected.map(item=>item.str+(item.hasEOL?'\n':' ')).join(''),probes};
  };
  return [...(lines.length?[selection(lines,'page')]:[]),...lines.map(line=>selection([line],'line')),...Array.from({length:Math.ceil(lines.length/3)},(_,i)=>lines.slice(i*3,i*3+3)).filter(block=>block.length>1).map(block=>selection(block,'block'))];
}
module.exports={samplesFor};
