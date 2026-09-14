// Capture actual inputs, independently of the hashes claimed by a corpus config.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sourceFilesBelow, sourceDigest, fileSignature } = require('./corpus-files.cjs');

function fileState(filename) {
  const signature = fileSignature(filename);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
  if (fileSignature(filename) !== signature) throw new Error(`Input changed while hashing: ${filename}`);
  return { path: filename, signature, sha256 };
}

function sourceState(root) {
  const files = sourceFilesBelow(root);
  const signatures = files.map(fileSignature);
  const sha256 = sourceDigest(root, files);
  if (JSON.stringify(sourceFilesBelow(root)) !== JSON.stringify(files) ||
      files.some((file, index) => fileSignature(file) !== signatures[index])) {
    throw new Error(`Source tree changed while hashing: ${root}`);
  }
  return { root, files, signatures, sha256 };
}

function captureAuditInputs(entry, validateSnapshot = true) {
  const pdf = path.resolve(entry.pdf);
  const stem = pdf.slice(0, -path.extname(pdf).length);
  const synctex = [`${stem}.synctex.gz`, `${stem}.synctex`].find(file => fs.existsSync(file));
  if (!synctex) throw new Error(`No SyncTeX beside ${pdf}`);
  const roots = [...new Set((entry.roots || [path.dirname(pdf)]).map(root => fs.realpathSync(root)))];
  if (!roots.length) throw new Error(`No source roots configured for ${entry.name}`);
  const sources = roots.map(sourceState);
  const sourceSha256 = sources.length === 1 ? sources[0].sha256 :
    crypto.createHash('sha256').update(sources.map(source => source.sha256).join('\0')).digest('hex');
  const sourceFiles = sources.reduce((count, source) => count + source.files.length, 0);
  if (validateSnapshot && entry.snapshot?.sourceSha256 && entry.snapshot.sourceSha256 !== sourceSha256) {
    throw new Error(`Source hash differs from configured snapshot for ${entry.name}; recreate the snapshot after source edits.`);
  }
  if (validateSnapshot && entry.snapshot?.sourceFiles !== undefined && entry.snapshot.sourceFiles !== sourceFiles) {
    throw new Error(`Source inventory differs from configured snapshot for ${entry.name}; recreate the snapshot.`);
  }
  return { pdf: fileState(pdf), synctex: fileState(synctex), sources, sourceSha256, sourceFiles };
}

function verifyAuditInputs(entry, before) {
  const after = captureAuditInputs(entry, false);
  for (const name of ['pdf', 'synctex']) {
    if (JSON.stringify(before[name]) !== JSON.stringify(after[name])) {
      throw new Error(`${name === 'pdf' ? 'PDF' : 'SyncTeX'} changed during audit for ${entry.name}; retry with a stable snapshot.`);
    }
  }
  if (before.sourceSha256 !== after.sourceSha256 ||
      JSON.stringify(before.sources) !== JSON.stringify(after.sources)) {
    throw new Error(`Sources changed during audit for ${entry.name}; retry with a stable snapshot.`);
  }
  return after;
}

module.exports = { captureAuditInputs, verifyAuditInputs };
