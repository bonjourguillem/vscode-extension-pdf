// Shared inventory and digest for frozen corpora and baseline validation.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sourceExtensions = new Set(['.tex','.sty','.cls','.fls','.toc','.aux','.bbl','.tikz','.pgf','.code','.txt','.py','.c','.cpp','.h','.java','.js','.ts','.rs','.go','.sh','.sql','.json']);
function sourceFilesBelow(root) {
  const result = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const filename = path.join(root, entry.name);
    if (entry.isDirectory()) result.push(...sourceFilesBelow(filename));
    else if (sourceExtensions.has(path.extname(filename))) result.push(filename);
  }
  return result.sort();
}
function sourceDigest(root, files = sourceFilesBelow(root)) {
  const hash = crypto.createHash('sha256');
  for (const file of files) hash.update(path.relative(root, file)).update('\0').update(fs.readFileSync(file));
  return hash.digest('hex');
}
function fileSignature(file) {
  const stat = fs.statSync(file);
  return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
}
function readCorpusConfig(filename) {
  const root = path.dirname(path.resolve(filename));
  const config = JSON.parse(fs.readFileSync(filename, 'utf8'));
  for (const entry of config.documents) {
    entry.pdf = path.resolve(root, entry.pdf);
    if (entry.roots) entry.roots = entry.roots.map(value => path.resolve(root, value));
  }
  return config;
}
module.exports = { sourceFilesBelow, sourceDigest, fileSignature, readCorpusConfig };
