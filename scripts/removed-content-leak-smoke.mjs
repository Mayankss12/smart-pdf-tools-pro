// Pages a user removes, and metadata a user clears, must not stay inside the file.
import assert from "node:assert/strict";

import {
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
} from "pdf-lib";

import { splitPdfIntoGroups } from "../src/lib/pdf-engine.ts";
import { deletePdfPages, extractPdfPages } from "../src/lib/pdf-page-engine.ts";
import {
  splitPdfAtPages,
  splitPdfByApproximateSize,
  updatePdfMetadata,
} from "../src/lib/pdf-stage-one.ts";

const PAGE_SECRET = "REMOVED-PAGE-SECRET";
const FIELD_SECRET = "REMOVED-WIDGET-SECRET";
const PRIVATE_NAME = "Jane Private";
const hex = (text) => Buffer.from(text, "latin1").toString("hex").toUpperCase();

// Everything stored in the file: every object, with compressed streams decoded.
async function storedText(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  let text = "";
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream) {
      text += `${object.dict.toString()}\n`;
      try {
        text += Buffer.from(decodePDFRawStream(object).decode()).toString("latin1");
      } catch {
        text += Buffer.from(object.contents).toString("latin1");
      }
    } else {
      text += `${object.toString()}\n`;
    }
  }
  return { text, pdf };
}

async function assertAbsent(bytes, secret, label) {
  const { text } = await storedText(bytes);
  assert.ok(!text.includes(secret), `${label}: "${secret}" is still stored as text`);
  assert.ok(!text.includes(hex(secret)), `${label}: "${secret}" is still stored as hex`);
}

// Page 1 links to page 3 (a /Dest and a GoTo action) and shares a form field with it.
async function linkedSource({ widgetsNamePage }) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = ["Public page 1", "Public page 2", PAGE_SECRET].map((label) => {
    const page = pdf.addPage([400, 400]);
    page.drawText(label, { x: 20, y: 350, size: 12, font });
    return page;
  });
  const { context } = pdf;
  const register = (value) => context.register(context.obj(value));

  const destLink = register({
    Type: "Annot",
    Subtype: "Link",
    Rect: [10, 10, 100, 30],
    Dest: [pages[2].ref, "Fit"],
  });
  const actionLink = register({
    Type: "Annot",
    Subtype: "Link",
    Rect: [10, 40, 100, 60],
    A: { S: "GoTo", D: [pages[2].ref, "Fit"] },
  });

  const parentRef = context.nextRef();
  const widget = (page, appearanceText) => {
    const appearance = context.register(
      context.stream(`BT /F1 10 Tf (${appearanceText}) Tj ET`, {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 100, 20],
      }),
    );
    return register({
      Subtype: "Widget",
      Rect: [10, 70, 100, 90],
      Parent: parentRef,
      AP: { N: appearance },
      ...(widgetsNamePage ? { P: page.ref } : {}),
    });
  };
  const keptWidget = widget(pages[0], "kept widget");
  const removedWidget = widget(pages[2], FIELD_SECRET);
  context.assign(
    parentRef,
    context.obj({ FT: "Tx", T: PDFString.of("shared"), Kids: [keptWidget, removedWidget] }),
  );

  pages[0].node.set(PDFName.of("Annots"), context.obj([destLink, actionLink, keptWidget]));
  pages[2].node.set(PDFName.of("Annots"), context.obj([removedWidget]));
  return pdf.save();
}

const asFile = (bytes) => new File([bytes], "linked.pdf", { type: "application/pdf" });
const blobBytes = async (result) => new Uint8Array(await result.blob.arrayBuffer());

for (const widgetsNamePage of [true, false]) {
  const source = await linkedSource({ widgetsNamePage });
  const outputs = {
    delete: await blobBytes(await deletePdfPages(asFile(source), [3])),
    extract: await blobBytes(await extractPdfPages(asFile(source), [1, 2])),
    splitGroups: await blobBytes(
      (await splitPdfIntoGroups(asFile(source), [{ label: "a", pages: [1] }]))[0],
    ),
    splitAtPages: (await splitPdfAtPages(source, [1, 3]))[0],
    splitBySize: (await splitPdfByApproximateSize(source, 10 * 1024 * 1024))[0],
  };

  for (const [name, bytes] of Object.entries(outputs)) {
    if (name === "splitBySize") continue; // keeps every page, checked below
    const label = `${name} (widgets ${widgetsNamePage ? "with" : "without"} /P)`;
    await assertAbsent(bytes, PAGE_SECRET, label);
    await assertAbsent(bytes, FIELD_SECRET, label);
    const { pdf, text } = await storedText(bytes);
    const storedPages = (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
    assert.equal(storedPages, pdf.getPageCount(), `${label}: hidden page objects remain`);
    assert.ok(text.includes(hex("Public page 1")), `${label}: kept page content was lost`);
  }

  const { text: whole } = await storedText(outputs.splitBySize);
  assert.ok(whole.includes(hex(PAGE_SECRET)), "a split that keeps a page keeps its content");
}

async function metadataSource() {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.setAuthor(PRIVATE_NAME);
  const xmp = () =>
    pdf.context.register(
      pdf.context.stream(`<x:xmpmeta><dc:creator>${PRIVATE_NAME}</dc:creator></x:xmpmeta>`, {
        Type: "Metadata",
        Subtype: "XML",
      }),
    );
  pdf.catalog.set(PDFName.of("Metadata"), xmp());
  pdf.getPage(0).node.set(PDFName.of("Metadata"), xmp());
  // An unused record left behind by an earlier save of the same file.
  pdf.context.register(pdf.context.obj({ Author: PDFString.of(PRIVATE_NAME) }));
  return pdf.save();
}

const cleared = await updatePdfMetadata(await metadataSource(), { clearAll: true });
await assertAbsent(cleared, PRIVATE_NAME, "metadata clear all");

const edited = await updatePdfMetadata(await metadataSource(), { author: "New Author" });
const { pdf: editedPdf } = await storedText(edited);
assert.equal(editedPdf.getAuthor(), "New Author");
assert.equal(
  editedPdf.catalog.get(PDFName.of("Metadata")),
  undefined,
  "editing metadata must drop the stale XMP copy",
);

console.log("removed-content-leak smoke passed");
