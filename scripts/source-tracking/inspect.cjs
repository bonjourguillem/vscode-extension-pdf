'use strict';
const fs = require('fs');
global.DOMMatrix ??= class {};
global.Path2D ??= class {};
let pdfjsPromise;
async function inspect(pdf) {
  const pdfjs = await (pdfjsPromise ??= import('../../lib/build/pdf.mjs'));
  const document = await pdfjs.getDocument({
    data: new Uint8Array(fs.readFileSync(pdf)),
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number);
    const items = (await page.getTextContent({ includeMarkedContent: true }))
      .items;
    const stack = [],
      runs = [];
    for (const item of items) {
      if (
        item.type === 'beginMarkedContentProps' ||
        item.type === 'beginMarkedContent'
      )
        stack.push(item.id);
      else if (item.type === 'endMarkedContent') stack.pop();
      else {
        const id = stack.at(-1) || null;
        runs.push({
          text: item.str,
          id,
          page: number,
          transform: item.transform,
          width: item.width,
          height: item.height,
          eol: item.hasEOL,
        });
      }
    }
    pages.push(runs);
  }
  await document.destroy();
  return pages;
}
module.exports = { inspect };
