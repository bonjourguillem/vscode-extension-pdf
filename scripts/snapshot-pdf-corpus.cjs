#!/usr/bin/env node
// Freeze a corpus while an editor may be rebuilding the originals. No TeX is run.
const fs = require('fs');
const path = require('path');
const argument = name => {const index=process.argv.indexOf(name);return index<0?undefined:process.argv[index+1];};
if(!argument('--config')||!argument('--directory')) {console.error('Usage: node scripts/snapshot-pdf-corpus.cjs --config corpus.json --directory /tmp/pdf-corpus');process.exit(2);}
const {sourceFilesBelow, sourceDigest, fileSignature, readCorpusConfig} = require('./corpus-files.cjs');
const config=readCorpusConfig(argument('--config'));
const output=path.resolve(argument('--directory'));
(async()=>{
  for(const entry of config.documents) {
    if(!/^[a-zA-Z0-9_-]+$/.test(entry.name))throw new Error('Document names must contain only letters, digits, hyphens and underscores.');
    const originalPdf=path.resolve(entry.pdf);
    const originalRoot=path.resolve(entry.roots?.[0]||path.dirname(originalPdf));
    fs.mkdirSync(output,{recursive:true});
    const destination=path.join(output,entry.name);
    if(fs.existsSync(destination)&&fs.readdirSync(destination).length)throw new Error(`Snapshot destination is not empty: ${destination}. Choose a new directory to avoid retaining deleted sources.`);
    const relativePdf=path.relative(originalRoot,originalPdf);
    if(relativePdf.startsWith('..')||path.isAbsolute(relativePdf))throw new Error('PDF must be inside its first configured root.');
    const stem=originalPdf.slice(0,-path.extname(originalPdf).length);
    const synctex=[`${stem}.synctex.gz`,`${stem}.synctex`].find(file=>fs.existsSync(file));
    if(!synctex)throw new Error(`No SyncTeX beside ${originalPdf}`);
    let stable=false;
    let sourceFiles=[];
    let digest;
    let temporary;
    let sourceSignatures;
    let copiedPdfMtime;
    let copiedSynctexMtime;
    try {
      for(let attempt=0;attempt<4&&!stable;attempt++) {
        if(temporary)fs.rmSync(temporary,{recursive:true,force:true});
        temporary=fs.mkdtempSync(path.join(output,'.snapshot-'));
        sourceFiles=sourceFilesBelow(originalRoot);
        const files=[originalPdf,synctex,...sourceFiles];
        const before=files.map(fileSignature);
        copiedPdfMtime=fs.statSync(originalPdf).mtimeMs;
        copiedSynctexMtime=fs.statSync(synctex).mtimeMs;
        sourceSignatures=sourceFiles.map(file=>fs.statSync(file).mtimeMs);
        for(const file of files) {
          const relative=path.relative(originalRoot,file);
          const target=path.join(temporary,relative);
          fs.mkdirSync(path.dirname(target),{recursive:true});
          fs.copyFileSync(file,target);
          const stat=fs.statSync(file);fs.utimesSync(target,stat.atime,stat.mtime);
        }
        digest=sourceDigest(temporary);
        const pdfData=fs.readFileSync(path.join(temporary,relativePdf));
        const pdfComplete=pdfData.subarray(0,1024).includes(Buffer.from('%PDF-')) && pdfData.subarray(-2048).includes(Buffer.from('%%EOF'));
        const afterFiles=sourceFilesBelow(originalRoot);
        stable=pdfComplete && JSON.stringify(sourceFiles)===JSON.stringify(afterFiles) && files.every((file,index)=>fs.existsSync(file)&&fileSignature(file)===before[index]);
        if(!stable)await new Promise(resolve=>setTimeout(resolve,250));
      }
      if(!stable)throw new Error(`Source files kept changing while copying ${entry.name}; retry after compilation.`);
      // Publish only a complete stable attempt. Never retain files from an earlier retry.
      if(fs.existsSync(destination))fs.rmdirSync(destination);
      fs.renameSync(temporary,destination);
      temporary=undefined;
    } finally {
      if(temporary)fs.rmSync(temporary,{recursive:true,force:true});
    }
    const pdfMtime=copiedPdfMtime;
    entry.originalPdf=originalPdf;
    entry.pdf=path.join(destination,relativePdf);
    entry.roots=[destination];
    entry.snapshot={originalRoot,stableDuringCopy:true,sourceFiles:sourceFiles.length,sourceSha256:digest,pdfMtime,synctexMtime:copiedSynctexMtime,newerSourceFiles:sourceFiles.filter((file,index)=>['.tex','.sty','.cls','.code'].includes(path.extname(file))&&sourceSignatures[index]>pdfMtime).map(file=>path.relative(originalRoot,file))};
    console.log(entry.name,sourceFiles.length,'sources copied',entry.snapshot.newerSourceFiles.length,'newer than PDF');
  }
  fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'corpus.json'),JSON.stringify(config,null,2)+'\n');
})().catch(error=>{console.error(error);process.exitCode=1;});
