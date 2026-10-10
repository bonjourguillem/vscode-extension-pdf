#!/usr/bin/env node
// Uses the shipped PDF.js extractor and the production inverse-search resolver.
// Writes every failure: this is a coverage audit, not a claim that all PDF text
// has a unique, copyable TeX representation.
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const crypto = require('crypto');
const {samplesFor} = require('./pdf-corpus-samples.cjs');
const {compareCorpusBaseline} = require('./compare-corpus-baseline.cjs');
const {readCorpusConfig} = require('./corpus-files.cjs');
const {captureAuditInputs, verifyAuditInputs} = require('./audit-input-state.cjs');
global.DOMMatrix ??= class {};
global.Path2D ??= class {};
const { resolveSourceReferences } = require('../out/src/synctex.js');
const { normalizePdfSelection } = require('../out/src/latexSourceMatcher.js');

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}
if (!argument('--config')) {console.error('Usage: node scripts/audit-pdf-corpus.cjs --config corpus.json [--output report.json] [--baseline report.json]'); process.exit(2);}
const configuration = readCorpusConfig(argument('--config'));
const output = argument('--output', '/tmp/pdf-corpus-audit.json');
const maxPages = Number(argument('--max-pages', Infinity));
const records = [];
const documents = [];
function category(sample, refs, error) {
  if (error) return /environment boundary/.test(error) ? 'environment-boundary' : 'mapping-error';
  if (refs.some(ref => ref.matchKind === 'boundary')) return 'environment-boundary';
  if (/\.{5,}|\. \. \.|Compiled:|Version of|\\(?:today|lecturetocentry|tableofcontents)/.test(sample.text+' '+refs.map(ref=>ref.excerpt).join(' '))) return 'generated-heading-or-reference';
  if (normalizePdfSelection(sample.text).length < 3) return 'short-selection';
  if (/^\s*[\d.]+\s*$/.test(sample.text)) return 'generated-number';
  if (refs.length !== 1) return 'multiple-source-files';
  const source = refs[0].excerpt;
  if (/\\(?:node|draw|path|tikz|includegraphics)\b/.test(source)) return 'diagram-layout';
  if (/[\uFFFD\uE000-\uF8FF]/.test(sample.text)) return 'unmapped-pdf-glyph';
  if (/(?:[A-Za-z]-\n[A-Za-z])/.test(sample.text)) return 'line-hyphenation';
  if (/\\(?:frac|dfrac|tfrac|sum|prod|int|sqrt|begin\{(?:align|array|cases|matrix))/.test(source)) return 'math-layout-or-symbol';
  if (/\\(?:section|subsection|subsubsection|chapter|ref|eqref|cite|contentsline)/.test(source)) return 'generated-heading-or-reference';
  return 'text-or-macro-mismatch';
}
(async()=>{
  const pdfjs = await import('../lib/build/pdf.mjs');
  for(const entry of configuration.documents) {
    const start=performance.now(); const inputs=captureAuditInputs(entry);
    const document=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(entry.pdf)),disableFontFace:true,verbosity:0}).promise;
    const summary={name:entry.name,pdf:entry.pdf,originalPdf:entry.originalPdf,snapshot:{...entry.snapshot,sourceSha256:inputs.sourceSha256,sourceFiles:inputs.sourceFiles},pdfSha256:inputs.pdf.sha256,synctexSha256:inputs.synctex.sha256,pages:document.numPages,pagesScanned:0,samples:0,exact:0,approximate:0,errors:0,kinds:{},categories:{},exactSampleIds:[],exactResults:{},matcherMs:0,maxMatcherMs:0};
    try {
    for(let pageNumber=1;pageNumber<=Math.min(document.numPages,maxPages);pageNumber++) {
      const page=await document.getPage(pageNumber); const content=await page.getTextContent();
      for(const sample of samplesFor(content.items,pageNumber,page.view[3]-page.view[1],page.view[2]-page.view[0],content.styles)) {
        const tick=performance.now(); let refs=[];let error;
        try { refs=await resolveSourceReferences(entry.pdf,sample.probes,entry.roots||[path.dirname(entry.pdf)],undefined,sample.text); } catch(caught) {error=caught.message;}
        const elapsed=performance.now()-tick; const exact=!error&&refs.length===1&&refs[0].matchKind==='exact';
        summary.samples++;summary.matcherMs+=elapsed;summary.maxMatcherMs=Math.max(summary.maxMatcherMs,elapsed);
        summary[exact?'exact':error?'errors':'approximate']++;
        const sampleId=crypto.createHash('sha256').update(JSON.stringify({document:entry.name,page:pageNumber,kind:sample.kind,text:sample.text,probes:sample.probes})).digest('hex');
        if(exact){summary.exactSampleIds.push(sampleId);summary.exactResults[sampleId]=crypto.createHash('sha256').update(JSON.stringify(refs.map(ref=>({path:ref.displayPath,startLine:ref.startLine,startColumn:ref.startColumn,endLine:ref.endLine,endColumn:ref.endColumn,excerpt:ref.excerpt})))).digest('hex');}
        const counts=summary.kinds[sample.kind]??={samples:0,exact:0};counts.samples++;counts.exact+=Number(exact);
        if(!exact) {
          const failure=category(sample,refs,error);summary.categories[failure]=(summary.categories[failure]||0)+1;
          records.push({sampleId,document:entry.name,page:pageNumber,kind:sample.kind,text:sample.text,probes:sample.probes,category:failure,error,refs});
        }
      }
      summary.pagesScanned++; if(pageNumber%10===0) console.log(entry.name,pageNumber,`${summary.exact}/${summary.samples} exact`,`${((performance.now()-start)/1000).toFixed(1)}s`);
      page.cleanup();
    }
    const assertions = [];
    for (const expected of entry.assertions || []) {
      try {
        const refs = await resolveSourceReferences(entry.pdf,expected.probes,entry.roots||[path.dirname(entry.pdf)],undefined,expected.text,expected.sourceKind||'text');
        const pass = refs.length === 1 && refs[0].matchKind === expected.matchKind && (!expected.sourceIncludes || refs[0].excerpt.includes(expected.sourceIncludes));
        assertions.push({name:expected.name,pass,refs});
        if(!pass) process.exitCode=1;
      } catch(error) {assertions.push({name:expected.name,pass:false,error:error.message});process.exitCode=1;}
    }
    verifyAuditInputs(entry,inputs);
    summary.snapshot.stableDuringAudit=true;
    summary.assertions=assertions;
    summary.elapsedMs=performance.now()-start;documents.push(summary);console.log(JSON.stringify({...summary,exactSampleIds:undefined,exactResults:undefined,assertions:summary.assertions.map(({name,pass})=>({name,pass}))}));
    fs.mkdirSync(path.dirname(path.resolve(output)),{recursive:true});
    fs.writeFileSync(output,JSON.stringify({schema:1,generatedAt:new Date().toISOString(),method:'Every geometrically grouped PDF.js text line, disjoint three-line blocks, and whole-page diagnostics. Uses shipped selectionProbes geometry and up to128 visual-line centers, then production source resolver. Exact means verified unique source text. Includes short labels and generated text; categories are heuristic triage, not automatic exemptions.',documents,failures:records},null,2));
    } finally { await document.destroy(); }
  }
  const baselinePath=argument('--baseline');
  if(baselinePath) {
    const baseline=JSON.parse(fs.readFileSync(baselinePath,'utf8'));
    const regressions=compareCorpusBaseline({documents},baseline);
    for(const regression of regressions)console.error(regression);
    if(regressions.length)process.exitCode=1;
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
