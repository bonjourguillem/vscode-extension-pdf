function compareCorpusBaseline(currentReport, baseline) {
  const failures=[];
  for(const previous of baseline.documents) {
    const current=currentReport.documents.find(document=>document.name===previous.name);
    if(!current?.snapshot?.sourceSha256||!previous.snapshot?.sourceSha256||!previous.exactResults||!current.exactResults||!current.pdfSha256||!previous.pdfSha256||!current.synctexSha256||!previous.synctexSha256) {
      failures.push(`Baseline requires PDF, SyncTeX and frozen source hashes plus exact-result fingerprints for ${previous.name}`);continue;
    }
    if(current.pdfSha256!==previous.pdfSha256||current.synctexSha256!==previous.synctexSha256||current.snapshot.sourceSha256!==previous.snapshot.sourceSha256||current.samples!==previous.samples) {
      failures.push(`Baseline inputs differ for ${previous.name}; review and regenerate the baseline.`);continue;
    }
    const exactIds=new Set(current.exactSampleIds);
    for(const id of previous.exactSampleIds||[]) {
      if(!exactIds.has(id)||current.exactResults[id]!==previous.exactResults[id])failures.push(`Previously exact sample regressed in ${previous.name}: ${id}`);
    }
    for(const kind of Object.keys(previous.kinds)) {
      if((current.kinds[kind]?.exact||0)<previous.kinds[kind].exact)failures.push(`Coverage regression in ${previous.name}/${kind}`);
    }
    if(current.errors>previous.errors)failures.push(`Mapping errors increased in ${previous.name}`);
  }
  return failures;
}
module.exports={compareCorpusBaseline};
