import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";

const PAGE = PDFName.of("Page");
const ANNOT = PDFName.of("Annot");
const WIDGET = PDFName.of("Widget");

// pdf-lib writes every object it holds, used or not. This keeps only what the
// document can actually reach from its trailer.
export function removeUnreachableObjects(pdf: PDFDocument) {
  const { context } = pdf;
  const { Root, Info, Encrypt } = context.trailerInfo;
  const reachable = new Set<PDFRef>();
  const queue: Array<PDFObject | undefined> = [Root, Info, Encrypt];

  while (queue.length) {
    const object = queue.pop();

    if (object instanceof PDFRef) {
      if (reachable.has(object)) continue;
      reachable.add(object);
      queue.push(context.lookup(object));
    } else if (object instanceof PDFDict) {
      for (const [, value] of object.entries()) queue.push(value);
    } else if (object instanceof PDFArray) {
      queue.push(...object.asArray());
    } else if (object instanceof PDFStream) {
      queue.push(object.dict);
    }
  }

  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!reachable.has(ref)) context.delete(ref);
  }
}

// Copying pages also drags in any page they point at (a link, or a form field
// shared with another page). Those hidden copies still hold their content, so
// they are deleted here. Call this after the wanted pages have been added.
export async function removeDataFromDroppedPages(pdf: PDFDocument) {
  await pdf.flush();

  const { context } = pdf;
  const keptPages = new Set<PDFRef>();
  const keptAnnotations = new Set<PDFRef>();

  for (const page of pdf.getPages()) {
    keptPages.add(page.ref);
    for (const annotation of page.node.Annots()?.asArray() ?? []) {
      if (annotation instanceof PDFRef) keptAnnotations.add(annotation);
    }
  }

  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const type = object.get(PDFName.of("Type"));

    if (type === PAGE) {
      if (!keptPages.has(ref)) context.delete(ref);
    } else if (type === ANNOT || object.get(PDFName.of("Subtype")) === WIDGET) {
      if (!keptAnnotations.has(ref)) context.delete(ref);
    }
  }

  // A reference to a deleted object reads as "null" in PDF, so links to a
  // removed page simply stop working.
  removeUnreachableObjects(pdf);
}
