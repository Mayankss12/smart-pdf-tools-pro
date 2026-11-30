"use client";

import { Header } from "@/components/Header";
import NextImage from "next/image";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Copy,
  Download,
  FileSignature,
  Grip,
  HelpCircle,
  Image as ImageIcon,
  Loader2,
  MoreHorizontal,
  MousePointer,
  PenLine,
  Plus,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import { configurePdfJsWorker } from "@/lib/pdfjs-worker";
import { useEntitlement } from "@/hooks/useEntitlement";
import { prepareEntitledExport } from "@/lib/export-entitlement";
import {
  applyFillSignExport,
  inspectFillSignForm,
  type AcroFormFieldInfo,
  type AcroFormFieldValue,
  type FillSignFormMode,
  type FillSignImage,
  type FillSignObject,
  type FillSignObjectBox,
  type FillSignObjectKind,
  type FillSignTextStyle,
} from "@/lib/fill-sign-engine";
import {
  isProportionalFillSignMarkKind,
  normalizeProportionalMarkBox,
  normalizeProportionalMediaBox,
  resizeProportionalMarkBox,
  resizeProportionalMediaBox,
  scaleProportionalMarkBox,
  scaleProportionalMediaBox,
} from "@/lib/fill-sign-layout";
import type { SavedSignatureView } from "@/lib/saved-signatures";
import {
  inspectPdfCompatibility,
  readValidatedPdfBytes,
} from "@/lib/pdf-document-safety";
import {
  MouseEvent,
  PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type PdfPagePreview = {
  pageNumber: number;
  previewUrl: string;
};

type ToolMode =
  | "select"
  | "text"
  | "signature"
  | "date"
  | "check"
  | "cross"
  | "dot"
  | "whiteout"
  | "image";

type ObjectKind = FillSignObjectKind;

type SignatureSource = "typed" | "drawn" | "uploaded";

type TextStyle = FillSignTextStyle;
type ObjectBox = FillSignObjectBox;
type ImportedImage = FillSignImage;
type FillObject = FillSignObject;

type DragState =
  | {
      type: "move";
      objectId: string;
      startClientX: number;
      startClientY: number;
      startBox: ObjectBox;
    }
  | {
      type: "resize";
      objectId: string;
      handle: "nw" | "ne" | "sw" | "se";
      startClientX: number;
      startClientY: number;
      startBox: ObjectBox;
    }
  | null;

const TEXT_STYLES: Array<{
  value: TextStyle;
  label: string;
  previewClass: string;
}> = [
  {
    value: "clean",
    label: "Clean",
    previewClass: "font-semibold not-italic",
  },
  {
    value: "bold",
    label: "Bold",
    previewClass: "font-black not-italic",
  },
  {
    value: "italic",
    label: "Italic",
    previewClass: "font-semibold italic",
  },
];

const TOOLBAR_ITEMS: Array<{
  mode: ToolMode;
  label: string;
  icon: typeof MousePointer;
}> = [
  { mode: "select", label: "Select", icon: MousePointer },
  { mode: "text", label: "Text", icon: Type },
  { mode: "signature", label: "Sign", icon: FileSignature },
  { mode: "date", label: "Date", icon: CalendarDays },
  { mode: "check", label: "Check", icon: Check },
  { mode: "cross", label: "Cross", icon: X },
  { mode: "dot", label: "Dot", icon: Circle },
  { mode: "whiteout", label: "Whiteout", icon: Square },
  { mode: "image", label: "Image", icon: ImageIcon },
];

const DEFAULT_STATUS =
  "Upload a PDF, choose a tool, click on the page, then drag or resize your added fields.";
const MAX_IMPORTED_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMPORTED_IMAGE_PIXELS = 25_000_000;

function createId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isPdfFile(file: File) {
  return (
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf")
  );
}

function isImageFile(file: File) {
  const name = file.name.toLowerCase();
  const allowedMimeTypes = ["image/png", "image/jpeg", "image/webp"];

  return (
    allowedMimeTypes.includes(file.type.toLowerCase()) ||
    (!file.type &&
      (name.endsWith(".png") ||
        name.endsWith(".jpg") ||
        name.endsWith(".jpeg") ||
        name.endsWith(".webp")))
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = fileName;

  document.body.appendChild(link);
  link.click();
  link.remove();

  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getTextPreviewClass(style: TextStyle) {
  return (
    TEXT_STYLES.find((option) => option.value === style)?.previewClass ||
    TEXT_STYLES[0].previewClass
  );
}

function getTodayText() {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date());
}

function getDefaultBox(kind: ObjectKind, image?: ImportedImage): ObjectBox {
  if (kind === "check" || kind === "cross" || kind === "dot") {
    return {
      xPercent: 48,
      yPercent: 48,
      widthPercent: 6,
      heightPercent: 5,
    };
  }

  if (kind === "whiteout") {
    return {
      xPercent: 35,
      yPercent: 45,
      widthPercent: 30,
      heightPercent: 8,
    };
  }

  if (kind === "image" || (kind === "signature" && image)) {
    const widthPercent = kind === "signature" ? 26 : 28;
    const ratio = image ? image.height / Math.max(image.width, 1) : 0.42;

    return {
      xPercent: 58,
      yPercent: 76,
      widthPercent,
      heightPercent: clamp(widthPercent * ratio, 5, 18),
    };
  }

  if (kind === "date") {
    return {
      xPercent: 58,
      yPercent: 76,
      widthPercent: 22,
      heightPercent: 6,
    };
  }

  return {
    xPercent: 56,
    yPercent: 74,
    widthPercent: kind === "signature" ? 30 : 28,
    heightPercent: kind === "signature" ? 8 : 7,
  };
}

function getMinBox(kind: ObjectKind) {
  if (kind === "check" || kind === "cross" || kind === "dot") {
    return {
      width: 3.5,
      height: 3.5,
    };
  }

  if (kind === "whiteout") {
    return {
      width: 8,
      height: 3,
    };
  }

  if (kind === "image" || kind === "signature") {
    return {
      width: 8,
      height: 4,
    };
  }

  return {
    width: 10,
    height: 4,
  };
}

function getObjectLabel(kind: ObjectKind) {
  const labels: Record<ObjectKind, string> = {
    text: "Text",
    signature: "Signature",
    date: "Date",
    check: "Checkmark",
    cross: "Cross",
    dot: "Dot",
    whiteout: "Whiteout",
    image: "Image",
  };

  return labels[kind];
}

async function loadPdfFromFile(file: File) {
  const bytes = await readValidatedPdfBytes(file);

  const loadingTask = pdfjsLib.getDocument({
    data: bytes.slice(),
  });

  return loadingTask.promise;
}

async function renderPdfPageToPng(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale: number
) {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Unable to create canvas preview.");
  }

  const outputScale = window.devicePixelRatio || 1;

  canvas.width = Math.floor(viewport.width * outputScale);
  canvas.height = Math.floor(viewport.height * outputScale);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;

  context.setTransform(outputScale, 0, 0, outputScale, 0, 0);

  const renderTask = page.render({
    canvasContext: context,
    viewport,
  });
  try {
    await renderTask.promise;
    return canvas.toDataURL("image/png");
  } finally {
    page.cleanup();
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function convertImageToPng(
  file: File,
  removeLightBackground = false,
): Promise<ImportedImage> {
  const objectUrl = URL.createObjectURL(file);
  let canvas: HTMLCanvasElement | null = null;

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();

      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Unable to read image."));
      img.src = objectUrl;
    });

    if (
      image.naturalWidth <= 0 ||
      image.naturalHeight <= 0 ||
      image.naturalWidth * image.naturalHeight > MAX_IMPORTED_IMAGE_PIXELS
    ) {
      throw new Error("This image is too large to process safely. Choose a smaller image.");
    }

    canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Unable to process image.");
    }

    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0);

    if (removeLightBackground) {
      const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < imageData.data.length; index += 4) {
        const lightestInk = Math.min(
          imageData.data[index] ?? 0,
          imageData.data[index + 1] ?? 0,
          imageData.data[index + 2] ?? 0,
        );
        if (lightestInk <= 225) continue;
        const opacity = Math.max(0, Math.min(1, (255 - lightestInk) / 30));
        imageData.data[index + 3] = Math.round((imageData.data[index + 3] ?? 255) * opacity);
      }
      context.putImageData(imageData, 0, 0);
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((outputBlob) => {
        if (!outputBlob) {
          reject(new Error("Unable to convert image."));
          return;
        }

        resolve(outputBlob);
      }, "image/png");
    });

    const arrayBuffer = await blob.arrayBuffer();
    canvas.width = 0;
    canvas.height = 0;

    return {
      id: createId(),
      fileName: file.name,
      previewUrl: URL.createObjectURL(blob),
      pngBytes: new Uint8Array(arrayBuffer),
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    URL.revokeObjectURL(objectUrl);
  }
}

async function canvasToImportedImage(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((outputBlob) => {
      if (!outputBlob) {
        reject(new Error("Unable to capture drawn signature."));
        return;
      }

      resolve(outputBlob);
    }, "image/png");
  });

  const arrayBuffer = await blob.arrayBuffer();

  return {
    id: createId(),
    fileName: "drawn-signature.png",
    previewUrl: URL.createObjectURL(blob),
    pngBytes: new Uint8Array(arrayBuffer),
    width: canvas.width,
    height: canvas.height,
  };
}

function createFormValueMap(fields: readonly AcroFormFieldInfo[]) {
  const values: Record<string, AcroFormFieldValue> = {};
  for (const field of fields) values[field.name] = field.value;
  return values;
}

export default function FillSignPage() {
  const {
    identityType,
    loading: entitlementLoading,
    recordExport,
  } = useEntitlement();
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const signatureImageInputRef = useRef<HTMLInputElement | null>(null);
  const objectImageInputRef = useRef<HTMLInputElement | null>(null);
  const activePageRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<DragState>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const pdfDocumentRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const imageUrlsRef = useRef(new Set<string>());

  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [previews, setPreviews] = useState<PdfPagePreview[]>([]);
  const [activePageNumber, setActivePageNumber] = useState(1);
  const [activeTool, setActiveTool] = useState<ToolMode>("select");

  const [objects, setObjects] = useState<FillObject[]>([]);
  const [history, setHistory] = useState<FillObject[][]>([]);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);

  const [signerName, setSignerName] = useState("Mayank Singh");
  const [textValue, setTextValue] = useState("Text");
  const [textStyle, setTextStyle] = useState<TextStyle>("clean");
  const [fontSize, setFontSize] = useState(16);

  const [signatureSource, setSignatureSource] =
    useState<SignatureSource>("typed");
  const [signatureImage, setSignatureImage] = useState<ImportedImage | null>(
    null
  );
  const [drawnSignature, setDrawnSignature] = useState<ImportedImage | null>(
    null
  );
  const [objectImage, setObjectImage] = useState<ImportedImage | null>(null);
  const [formFields, setFormFields] = useState<AcroFormFieldInfo[]>([]);
  const [formValues, setFormValues] = useState<
    Record<string, AcroFormFieldValue>
  >({});
  const [formMode, setFormMode] = useState<FillSignFormMode>("preserve");

  const [status, setStatus] = useState(DEFAULT_STATUS);
  const [busy, setBusy] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [savedSignatures, setSavedSignatures] = useState<SavedSignatureView[]>([]);
  const [signatureLibraryAvailable, setSignatureLibraryAvailable] = useState(false);
  const [signatureLibraryBusy, setSignatureLibraryBusy] = useState(false);
  const [signatureLabel, setSignatureLabel] = useState("My signature");

  useEffect(() => {
    configurePdfJsWorker(pdfjsLib);
  }, []);

  useEffect(() => {
    let active = true;

    async function loadSavedSignatures() {
      if (entitlementLoading) return;
      if (identityType !== "user") {
        setSignatureLibraryAvailable(false);
        setSavedSignatures([]);
        return;
      }

      try {
        const response = await fetch("/api/signatures", {
          cache: "no-store",
          credentials: "include",
        });
        const body = (await response.json()) as {
          ok?: boolean;
          signatures?: SavedSignatureView[];
        };
        if (!active) return;
        if (response.ok && body.ok) {
          setSignatureLibraryAvailable(true);
          setSavedSignatures(body.signatures ?? []);
        }
      } catch {
        // Signing stays fully local when account storage is unavailable.
      }
    }

    void loadSavedSignatures();
    return () => {
      active = false;
    };
  }, [entitlementLoading, identityType]);

  useEffect(() => {
    const imageUrls = imageUrlsRef.current;
    return () => {
      void pdfDocumentRef.current?.destroy();
      pdfDocumentRef.current = null;
      for (const url of imageUrls) URL.revokeObjectURL(url);
      imageUrls.clear();
    };
  }, []);

  useEffect(() => {
    function handleMouseMove(event: globalThis.MouseEvent) {
      const dragState = dragStateRef.current;
      const pageBox = activePageRef.current;

      if (!dragState || !pageBox) return;

      const rect = pageBox.getBoundingClientRect();
      const dxPercent =
        ((event.clientX - dragState.startClientX) / rect.width) * 100;
      const dyPercent =
        ((event.clientY - dragState.startClientY) / rect.height) * 100;

      setObjects((current) =>
        current.map((object) => {
          if (object.id !== dragState.objectId) return object;

          if (dragState.type === "move") {
            return {
              ...object,
              box: {
                ...dragState.startBox,
                xPercent: clamp(
                  dragState.startBox.xPercent + dxPercent,
                  0,
                  100 - dragState.startBox.widthPercent
                ),
                yPercent: clamp(
                  dragState.startBox.yPercent + dyPercent,
                  0,
                  100 - dragState.startBox.heightPercent
                ),
              },
            };
          }

          const start = dragState.startBox;
          const minBox = getMinBox(object.kind);

          if (isProportionalFillSignMarkKind(object.kind)) {
            return {
              ...object,
              box: resizeProportionalMarkBox({
                box: start,
                handle: dragState.handle,
                deltaXPercent: dxPercent,
                deltaYPercent: dyPercent,
                page: { width: rect.width, height: rect.height },
                minWidthPercent: minBox.width,
                minHeightPercent: minBox.height,
              }),
            };
          }

          if (
            object.image &&
            (object.kind === "image" || object.kind === "signature")
          ) {
            return {
              ...object,
              box: resizeProportionalMediaBox({
                box: start,
                handle: dragState.handle,
                deltaXPercent: dxPercent,
                deltaYPercent: dyPercent,
                page: { width: rect.width, height: rect.height },
                aspectRatio:
                  object.image.width / Math.max(1, object.image.height),
                minWidthPercent: minBox.width,
                minHeightPercent: minBox.height,
              }),
            };
          }

          let nextX = start.xPercent;
          let nextY = start.yPercent;
          let nextWidth = start.widthPercent;
          let nextHeight = start.heightPercent;

          if (dragState.handle.includes("e")) {
            nextWidth = start.widthPercent + dxPercent;
          }

          if (dragState.handle.includes("s")) {
            nextHeight = start.heightPercent + dyPercent;
          }

          if (dragState.handle.includes("w")) {
            nextX = start.xPercent + dxPercent;
            nextWidth = start.widthPercent - dxPercent;
          }

          if (dragState.handle.includes("n")) {
            nextY = start.yPercent + dyPercent;
            nextHeight = start.heightPercent - dyPercent;
          }

          nextWidth = clamp(nextWidth, minBox.width, 86);
          nextHeight = clamp(nextHeight, minBox.height, 45);
          nextX = clamp(nextX, 0, 100 - nextWidth);
          nextY = clamp(nextY, 0, 100 - nextHeight);

          return {
            ...object,
            box: {
              xPercent: nextX,
              yPercent: nextY,
              widthPercent: nextWidth,
              heightPercent: nextHeight,
            },
          };
        })
      );
    }

    function handleMouseUp() {
      if (dragStateRef.current) {
        dragStateRef.current = null;
        setStatus("Placement updated.");
      }
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undoLastChange();
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedObjectId) {
          event.preventDefault();
          deleteSelectedObject();
        }
      }

      if (event.key === "Escape") {
        setSelectedObjectId(null);
        setActiveTool("select");
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  const activePreview = useMemo(() => {
    return previews.find((preview) => preview.pageNumber === activePageNumber);
  }, [activePageNumber, previews]);

  const activePageObjects = useMemo(() => {
    return objects.filter((object) => object.pageNumber === activePageNumber);
  }, [activePageNumber, objects]);

  const selectedObject = useMemo(() => {
    return (
      objects.find(
        (object) =>
          object.id === selectedObjectId &&
          object.pageNumber === activePageNumber,
      ) || null
    );
  }, [activePageNumber, objects, selectedObjectId]);

  const canPlaceCurrentTool = useMemo(() => {
    if (!file || activeTool === "select") return false;

    if (activeTool === "signature") {
      if (signatureSource === "typed") return Boolean(signerName.trim());
      if (signatureSource === "drawn") return Boolean(drawnSignature);
      if (signatureSource === "uploaded") return Boolean(signatureImage);
    }

    if (activeTool === "image") return Boolean(objectImage);

    return true;
  }, [
    activeTool,
    drawnSignature,
    file,
    objectImage,
    signatureImage,
    signatureSource,
    signerName,
  ]);

  function trackImage(image: ImportedImage) {
    imageUrlsRef.current.add(image.previewUrl);
  }

  function revokeImage(image: ImportedImage) {
    if (!imageUrlsRef.current.delete(image.previewUrl)) return;
    URL.revokeObjectURL(image.previewUrl);
  }

  function sourceUsesImage(image: ImportedImage) {
    return (
      signatureImage?.id === image.id ||
      drawnSignature?.id === image.id ||
      objectImage?.id === image.id
    );
  }

  function updateFormValue(name: string, value: AcroFormFieldValue) {
    setFormValues((current) => ({ ...current, [name]: value }));
    setStatus(`Existing form field "${name}" updated. Export to apply it.`);
  }

  function pushHistory(snapshot = objects) {
    setHistory((current) => [...current.slice(-19), snapshot]);
  }

  function updateObjects(
    updater: (current: FillObject[]) => FillObject[],
    nextStatus?: string
  ) {
    setObjects((current) => {
      setHistory((historyItems) => [...historyItems.slice(-19), current]);
      return updater(current);
    });

    if (nextStatus) {
      setStatus(nextStatus);
    }
  }

  function undoLastChange() {
    setHistory((current) => {
      const previous = current[current.length - 1];

      if (!previous) {
        setStatus("Nothing to undo.");
        return current;
      }

      setObjects(previous);
      setSelectedObjectId(null);
      setStatus("Last change undone.");

      return current.slice(0, -1);
    });
  }

  async function handlePdfFile(selectedFile?: File) {
    if (!selectedFile) return;

    if (!isPdfFile(selectedFile)) {
      setStatus("Please upload a valid PDF file.");
      return;
    }

    setBusy(true);
    setStatus("Rendering PDF pages...");

    try {
      await pdfDocumentRef.current?.destroy();
      pdfDocumentRef.current = null;
      setPageCount(0);
      setPreviews([]);
      setObjects([]);
      setHistory([]);
      setSelectedObjectId(null);
      setActivePageNumber(1);
      setFormFields([]);
      setFormValues({});
      setFormMode("preserve");

      const [fields, compatibility] = await Promise.all([
        inspectFillSignForm(selectedFile),
        inspectPdfCompatibility(selectedFile),
      ]);
      if (
        compatibility.hasDigitalSignature &&
        !window.confirm(
          "This PDF contains a digital-signature field or signed byte range. Filling, signing, flattening, or adding overlays invalidates existing digital signatures. Continue?",
        )
      ) {
        setFile(null);
        setStatus("Fill & Sign cancelled. The signed PDF was not modified.");
        return;
      }

      const pdf = await loadPdfFromFile(selectedFile);
      pdfDocumentRef.current = pdf;
      const pageTotal = pdf.numPages;
      const pagesToPreview = Math.min(pageTotal, 30);
      const nextPreviews: PdfPagePreview[] = [];

      setFile(selectedFile);
      setPageCount(pageTotal);
      setFormFields(fields);
      setFormValues(createFormValueMap(fields));

      try {
        for (let pageNumber = 1; pageNumber <= pagesToPreview; pageNumber += 1) {
          const previewUrl = await renderPdfPageToPng(pdf, pageNumber, 0.62);

          nextPreviews.push({
            pageNumber,
            previewUrl,
          });
        }
      } finally {
        await pdf.destroy();
        if (pdfDocumentRef.current === pdf) pdfDocumentRef.current = null;
      }

      setPreviews(nextPreviews);
      setStatus(
        `PDF loaded with ${pageTotal} page${
          pageTotal > 1 ? "s" : ""
        } and ${fields.length} existing form field${
          fields.length === 1 ? "" : "s"
        }. Fill existing fields or add overlays; typed signatures are visual only, not cryptographic.`
      );
    } catch (error) {
      console.error(error);
      setFile(null);
      setPageCount(0);
      setPreviews([]);
      setObjects([]);
      setHistory([]);
      setSelectedObjectId(null);
      setFormFields([]);
      setFormValues({});
      setStatus(
        error instanceof Error
          ? error.message
          : "Unable to read this PDF. It may be encrypted, damaged, or unsupported.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleImageFile(
    selectedFile: File | undefined,
    target: "signature" | "object"
  ) {
    if (!selectedFile) return;

    if (!isImageFile(selectedFile)) {
      setStatus("Please upload a PNG, JPG, JPEG, or WebP image.");
      return;
    }

    if (selectedFile.size > MAX_IMPORTED_IMAGE_BYTES) {
      setStatus("Please upload an image smaller than 20 MB.");
      return;
    }

    setBusy(true);
    setStatus("Importing image...");

    try {
      const importedImage = await convertImageToPng(
        selectedFile,
        target === "signature",
      );
      trackImage(importedImage);

      if (target === "signature") {
        if (
          signatureImage &&
          !objects.some((object) => object.image?.id === signatureImage.id)
        ) {
          revokeImage(signatureImage);
        }
        setSignatureImage(importedImage);
        setSignatureSource("uploaded");
        setActiveTool("signature");
        setStatus("Uploaded — background made transparent. Click the PDF page to place your signature.");
      } else {
        if (
          objectImage &&
          !objects.some((object) => object.image?.id === objectImage.id)
        ) {
          revokeImage(objectImage);
        }
        setObjectImage(importedImage);
        setActiveTool("image");
        setStatus("Image imported. Click on the PDF page to place it.");
      }
    } catch (error) {
      console.error(error);
      setStatus("Unable to import this image. Try another PNG or JPG.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrentSignature() {
    if (!signatureLibraryAvailable) {
      setStatus("Sign in to save and reuse multiple signatures.");
      return;
    }

    const sourceImage =
      signatureSource === "drawn"
        ? drawnSignature
        : signatureSource === "uploaded"
          ? signatureImage
          : null;
    if (signatureSource === "typed" && !signerName.trim()) {
      setStatus("Enter a typed signature before saving.");
      return;
    }
    if (signatureSource !== "typed" && !sourceImage) {
      setStatus("Draw or upload a signature before saving.");
      return;
    }

    setSignatureLibraryBusy(true);
    setStatus("Saving signature securely...");
    try {
      const form = new FormData();
      form.set("label", signatureLabel);
      form.set("signatureType", signatureSource);
      if (signatureSource === "typed") {
        form.set("text", signerName.trim());
      } else if (sourceImage) {
        form.set("width", String(sourceImage.width));
        form.set("height", String(sourceImage.height));
        form.set(
          "image",
          new File([sourceImage.pngBytes.slice().buffer], "signature.png", {
            type: "image/png",
          }),
        );
      }

      const response = await fetch("/api/signatures", {
        method: "POST",
        body: form,
        credentials: "include",
      });
      const body = (await response.json()) as {
        ok?: boolean;
        signature?: SavedSignatureView;
        error?: string;
      };
      if (!response.ok || !body.ok || !body.signature) {
        throw new Error(body.error || "Unable to save this signature.");
      }
      setSavedSignatures((current) => [
        body.signature as SavedSignatureView,
        ...current.filter((item) => item.id !== body.signature?.id),
      ]);
      setStatus(`Saved “${body.signature.label}” to your account.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Unable to save this signature.");
    } finally {
      setSignatureLibraryBusy(false);
    }
  }

  async function selectSavedSignature(signature: SavedSignatureView) {
    setSignatureLibraryBusy(true);
    setStatus(`Loading “${signature.label}”...`);
    try {
      if (signature.signatureType === "typed") {
        if (!signature.text) throw new Error("This saved signature has no text.");
        setSignerName(signature.text);
        setSignatureSource("typed");
      } else {
        if (!signature.previewUrl) throw new Error("This saved signature image is unavailable.");
        const response = await fetch(signature.previewUrl, { cache: "no-store" });
        if (!response.ok) throw new Error("This saved signature image could not be loaded.");
        const blob = await response.blob();
        const importedImage = await convertImageToPng(
          new File([blob], `${signature.label}.png`, { type: "image/png" }),
        );
        trackImage(importedImage);
        if (
          signatureImage &&
          !objects.some((object) => object.image?.id === signatureImage.id)
        ) {
          revokeImage(signatureImage);
        }
        setSignatureImage(importedImage);
        setSignatureSource("uploaded");
      }
      setActiveTool("signature");
      setStatus(`“${signature.label}” selected. Click the PDF page to place it.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Unable to load this saved signature.");
    } finally {
      setSignatureLibraryBusy(false);
    }
  }

  async function deleteSavedSignature(signature: SavedSignatureView) {
    setSignatureLibraryBusy(true);
    try {
      const response = await fetch(`/api/signatures/${signature.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const body = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) throw new Error(body.error || "Unable to remove this signature.");
      setSavedSignatures((current) => current.filter((item) => item.id !== signature.id));
      setStatus(`Removed “${signature.label}” from your account.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Unable to remove this signature.");
    } finally {
      setSignatureLibraryBusy(false);
    }
  }

  function clearPdf() {
    void pdfDocumentRef.current?.destroy();
    pdfDocumentRef.current = null;
    const sourceIds = new Set(
      [signatureImage, drawnSignature, objectImage]
        .filter((image): image is ImportedImage => Boolean(image))
        .map((image) => image.id),
    );
    for (const object of objects) {
      if (object.image && !sourceIds.has(object.image.id)) {
        revokeImage(object.image);
      }
    }
    setFile(null);
    setPageCount(0);
    setPreviews([]);
    setObjects([]);
    setHistory([]);
    setSelectedObjectId(null);
    setActivePageNumber(1);
    setFormFields([]);
    setFormValues({});
    setFormMode("preserve");
    setStatus(DEFAULT_STATUS);
  }

  function clearObjects() {
    if (objects.length === 0) {
      setStatus("No fields to clear.");
      return;
    }

    for (const object of objects) {
      if (object.image && !sourceUsesImage(object.image)) {
        revokeImage(object.image);
      }
    }
    updateObjects(() => [], "All added overlay fields removed.");
    setSelectedObjectId(null);
  }

  function selectPage(pageNumber: number) {
    setActivePageNumber(pageNumber);
    setSelectedObjectId(null);
    dragStateRef.current = null;
    setStatus(`Page ${pageNumber} selected.`);
  }

  function createObject(
    kind: ObjectKind,
    pageNumber: number,
    xPercent?: number,
    yPercent?: number
  ): FillObject | null {
    let text = "";
    let image: ImportedImage | undefined;
    let signatureSourceValue: SignatureSource | undefined;

    if (kind === "text") {
      text = textValue.trim() || "Text";
    }

    if (kind === "date") {
      text = getTodayText();
    }

    if (kind === "signature") {
      signatureSourceValue = signatureSource;

      if (signatureSource === "typed") {
        if (!signerName.trim()) {
          setStatus("Enter signature text/name first.");
          return null;
        }

        text = signerName.trim();
      }

      if (signatureSource === "drawn") {
        if (!drawnSignature) {
          setStatus("Draw your signature first.");
          return null;
        }

        image = drawnSignature;
      }

      if (signatureSource === "uploaded") {
        if (!signatureImage) {
          setStatus("Upload a signature image first.");
          return null;
        }

        image = signatureImage;
      }
    }

    if (kind === "image") {
      if (!objectImage) {
        setStatus("Import an image first.");
        return null;
      }

      image = objectImage;
    }

    let defaultBox = getDefaultBox(kind, image);
    const pageRect = activePageRef.current?.getBoundingClientRect();

    if (
      isProportionalFillSignMarkKind(kind) &&
      pageRect &&
      pageRect.width > 0 &&
      pageRect.height > 0
    ) {
      defaultBox = normalizeProportionalMarkBox(defaultBox, {
        width: pageRect.width,
        height: pageRect.height,
      });
    } else if (
      image &&
      (kind === "image" || kind === "signature") &&
      pageRect &&
      pageRect.width > 0 &&
      pageRect.height > 0
    ) {
      defaultBox = normalizeProportionalMediaBox({
        box: defaultBox,
        page: { width: pageRect.width, height: pageRect.height },
        aspectRatio: image.width / Math.max(1, image.height),
        minWidthPercent: getMinBox(kind).width,
        minHeightPercent: getMinBox(kind).height,
      });
    }

    const box = {
      ...defaultBox,
      xPercent:
        typeof xPercent === "number"
          ? clamp(xPercent - defaultBox.widthPercent / 2, 0, 100 - defaultBox.widthPercent)
          : defaultBox.xPercent,
      yPercent:
        typeof yPercent === "number"
          ? clamp(yPercent - defaultBox.heightPercent / 2, 0, 100 - defaultBox.heightPercent)
          : defaultBox.yPercent,
    };

    return {
      id: createId(),
      pageNumber,
      kind,
      box,
      text,
      style: kind === "signature" ? "italic" : textStyle,
      fontSize: kind === "signature" ? Math.max(16, fontSize) : fontSize,
      image,
      signatureSource: signatureSourceValue,
    };
  }

  function addObjectToPage(
    kind: ObjectKind,
    pageNumber = activePageNumber,
    xPercent?: number,
    yPercent?: number
  ) {
    if (!file) {
      setStatus("Upload a PDF first.");
      return;
    }

    const newObject = createObject(kind, pageNumber, xPercent, yPercent);

    if (!newObject) return;

    updateObjects(
      (current) => [...current, newObject],
      `${getObjectLabel(kind)} added to page ${pageNumber}. Drag or resize it.`
    );

    setSelectedObjectId(newObject.id);
    setActivePageNumber(pageNumber);
    setActiveTool("select");
  }

  function addActiveToolToDefaultSpot() {
    if (activeTool === "select") {
      setStatus("Choose Text, Sign, Date, Check, Whiteout, or Image first.");
      return;
    }

    addObjectToPage(activeTool, activePageNumber);
  }

  function addSignatureToAllPages() {
    if (!file || pageCount === 0) {
      setStatus("Upload a PDF first.");
      return;
    }

    const newObjects: FillObject[] = [];

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const newObject = createObject("signature", pageNumber);

      if (!newObject) return;

      newObjects.push(newObject);
    }

    updateObjects(
      (current) => [...current, ...newObjects],
      `Signature added to all ${pageCount} page${pageCount > 1 ? "s" : ""}.`
    );

    setSelectedObjectId(newObjects[0]?.id || null);
    setActivePageNumber(1);
    setActiveTool("select");
    setMoreOpen(false);
  }

  function handlePageMouseDown(event: MouseEvent<HTMLDivElement>) {
    if (!activePageRef.current || !activePreview) return;

    const target = event.target;

    if (target instanceof HTMLElement && target.closest("[data-fill-object]")) {
      return;
    }

    if (activeTool === "select") {
      setSelectedObjectId(null);
      return;
    }

    const rect = activePageRef.current.getBoundingClientRect();
    const xPercent = ((event.clientX - rect.left) / rect.width) * 100;
    const yPercent = ((event.clientY - rect.top) / rect.height) * 100;

    addObjectToPage(
      activeTool,
      activePageNumber,
      clamp(xPercent, 0, 100),
      clamp(yPercent, 0, 100)
    );
  }

  function startMove(event: MouseEvent<HTMLDivElement>, object: FillObject) {
    event.preventDefault();
    event.stopPropagation();

    pushHistory();
    setSelectedObjectId(object.id);

    dragStateRef.current = {
      type: "move",
      objectId: object.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startBox: object.box,
    };

    setStatus("Dragging field...");
  }

  function startResize(
    event: MouseEvent<HTMLButtonElement>,
    object: FillObject,
    handle: "nw" | "ne" | "sw" | "se"
  ) {
    event.preventDefault();
    event.stopPropagation();

    pushHistory();
    setSelectedObjectId(object.id);

    dragStateRef.current = {
      type: "resize",
      objectId: object.id,
      handle,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startBox: object.box,
    };

    setStatus("Resizing field...");
  }

  function updateSelectedObject(updater: (object: FillObject) => FillObject) {
    if (!selectedObjectId) return;

    updateObjects((current) =>
      current.map((object) =>
        object.id === selectedObjectId ? updater(object) : object
      )
    );
  }

  function duplicateSelectedObject() {
    if (!selectedObject) {
      setStatus("Select a field first.");
      return;
    }

    const duplicated: FillObject = {
      ...selectedObject,
      id: createId(),
      box: {
        ...selectedObject.box,
        xPercent: clamp(selectedObject.box.xPercent + 3, 0, 95),
        yPercent: clamp(selectedObject.box.yPercent + 3, 0, 95),
      },
    };

    updateObjects(
      (current) => [...current, duplicated],
      `${getObjectLabel(selectedObject.kind)} duplicated.`
    );

    setSelectedObjectId(duplicated.id);
  }

  function deleteSelectedObject() {
    if (!selectedObjectId) {
      setStatus("Select a field to delete.");
      return;
    }

    const image = selectedObject?.image;
    if (
      image &&
      !sourceUsesImage(image) &&
      !objects.some(
        (object) =>
          object.id !== selectedObjectId && object.image?.id === image.id,
      )
    ) {
      revokeImage(image);
    }

    updateObjects(
      (current) => current.filter((object) => object.id !== selectedObjectId),
      "Selected field deleted."
    );

    setSelectedObjectId(null);
  }

  function resizeSelectedObject(direction: "smaller" | "bigger") {
    if (!selectedObject) {
      setStatus("Select a field first.");
      return;
    }

    const delta = direction === "bigger" ? 3 : -3;
    const minBox = getMinBox(selectedObject.kind);
    const pageRect = activePageRef.current?.getBoundingClientRect();

    updateObjects(
      (current) =>
        current.map((object) => {
          if (object.id !== selectedObject.id) return object;

          if (
            isProportionalFillSignMarkKind(object.kind) &&
            pageRect &&
            pageRect.width > 0 &&
            pageRect.height > 0
          ) {
            return {
              ...object,
              box: scaleProportionalMarkBox(object.box, delta, {
                width: pageRect.width,
                height: pageRect.height,
              }),
            };
          }

          if (
            object.image &&
            (object.kind === "image" || object.kind === "signature") &&
            pageRect &&
            pageRect.width > 0 &&
            pageRect.height > 0
          ) {
            return {
              ...object,
              box: scaleProportionalMediaBox({
                box: object.box,
                deltaWidthPercent: delta,
                page: { width: pageRect.width, height: pageRect.height },
                aspectRatio:
                  object.image.width / Math.max(1, object.image.height),
                minWidthPercent: minBox.width,
                minHeightPercent: minBox.height,
              }),
            };
          }

          return {
            ...object,
            box: {
              ...object.box,
              widthPercent: clamp(
                object.box.widthPercent + delta,
                minBox.width,
                86
              ),
              heightPercent: clamp(
                object.box.heightPercent + delta * 0.55,
                minBox.height,
                45
              ),
            },
          };
        }),
      `Selected field made ${direction}.`
    );
  }

  async function captureDrawnSignature() {
    const canvas = drawCanvasRef.current;

    if (!canvas) return;

    try {
      const importedImage = await canvasToImportedImage(canvas);
      trackImage(importedImage);
      if (
        drawnSignature &&
        !objects.some((object) => object.image?.id === drawnSignature.id)
      ) {
        revokeImage(drawnSignature);
      }
      setDrawnSignature(importedImage);
      setSignatureSource("drawn");
      setActiveTool("signature");
      setStatus("Drawn signature captured. Click the PDF page to place it.");
    } catch (error) {
      console.error(error);
      setStatus("Unable to capture drawn signature.");
    }
  }

  function getCanvasPoint(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();

    return {
      x: ((event.clientX - rect.left) / rect.width) * event.currentTarget.width,
      y:
        ((event.clientY - rect.top) / rect.height) *
        event.currentTarget.height,
    };
  }

  function startDrawing(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget;
    const context = canvas.getContext("2d");

    if (!context) return;

    drawingRef.current = true;
    canvas.setPointerCapture(event.pointerId);

    const point = getCanvasPoint(event);

    context.strokeStyle = "#312e81";
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.moveTo(point.x, point.y);
  }

  function drawSignature(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;

    const context = event.currentTarget.getContext("2d");

    if (!context) return;

    const point = getCanvasPoint(event);

    context.lineTo(point.x, point.y);
    context.stroke();
  }

  function stopDrawing(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;

    drawingRef.current = false;
    event.currentTarget.releasePointerCapture(event.pointerId);
    void captureDrawnSignature();
  }

  function clearDrawnSignature() {
    const canvas = drawCanvasRef.current;
    const context = canvas?.getContext("2d");

    if (canvas && context) {
      context.clearRect(0, 0, canvas.width, canvas.height);
    }

    if (
      drawnSignature &&
      !objects.some((object) => object.image?.id === drawnSignature.id)
    ) {
      revokeImage(drawnSignature);
    }
    setDrawnSignature(null);
    setStatus("Drawn signature cleared.");
  }

  async function handleExport() {
    if (!file) {
      setStatus("Upload a PDF first.");
      return;
    }

    if (objects.length === 0 && formFields.length === 0) {
      setStatus("Fill an existing form field or add at least one overlay before export.");
      return;
    }

    setBusy(true);
    setStatus("Applying fields and exporting PDF...");

    try {
      const prepared = await prepareEntitledExport({
        toolKey: "fill-sign",
        recordExport,
        prepare: () =>
          applyFillSignExport({
            file,
            objects,
            formValues,
            formMode,
          }),
      });
      if (!prepared.allowed) {
        setStatus(prepared.message);
        return;
      }

      downloadBlob(prepared.output.blob, "PDFMantra-fill-sign.pdf");
      const replacementMessage = prepared.output.replacementCount
        ? ` ${prepared.output.replacementCount} unsupported glyph${prepared.output.replacementCount === 1 ? " was" : "s were"} replaced safely.`
        : "";
      setStatus(
        `PDF exported with ${prepared.output.filledFieldCount} existing form field update${
          prepared.output.filledFieldCount === 1 ? "" : "s"
        } and ${objects.length} visual overlay${objects.length === 1 ? "" : "s"}. Typed or drawn signatures are visual marks, not cryptographic digital signatures.${replacementMessage}`,
      );
    } catch (error) {
      console.error(error);
      setStatus(error instanceof Error ? error.message : "PDF export failed.");
    } finally {
      setBusy(false);
    }
  }

  function renderObjectContent(object: FillObject) {
    if (object.kind === "check") {
      return (
        <svg viewBox="0 0 48 48" className="h-full w-full">
          <path
            d="M10 25 L20 35 L39 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    }

    if (object.kind === "cross") {
      return (
        <svg viewBox="0 0 48 48" className="h-full w-full">
          <path
            d="M13 13 L35 35 M35 13 L13 35"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </svg>
      );
    }

    if (object.kind === "dot") {
      return (
        <div className="flex h-full w-full items-center justify-center">
          <span className="block h-4/5 w-4/5 rounded-full bg-slate-950" />
        </div>
      );
    }

    if (object.kind === "whiteout") {
      return (
        <div className="h-full w-full rounded-md border border-slate-300 bg-white" />
      );
    }

    if (object.kind === "image" || (object.kind === "signature" && object.image)) {
      return object.image ? (
        <img
          src={object.image.previewUrl}
          alt={object.kind === "signature" ? "Signature" : "Added image"}
          className="h-full w-full object-contain"
          draggable={false}
        />
      ) : (
        <div className="text-center text-[11px] font-bold text-slate-500">
          Image missing
        </div>
      );
    }

    return (
      <div
        className={`flex h-full w-full items-center justify-center truncate px-2 text-center text-slate-950 ${getTextPreviewClass(
          object.style
        )} ${object.kind === "signature" ? "text-indigo-700" : ""}`}
        style={{
          fontSize: Math.max(10, object.fontSize * 0.82),
        }}
      >
        {object.text || getObjectLabel(object.kind)}
      </div>
    );
  }

  function renderFillObject(object: FillObject) {
    const isSelected = selectedObjectId === object.id;

    return (
      <div
        key={object.id}
        data-fill-object
        className="absolute z-20"
        style={{
          left: `${object.box.xPercent}%`,
          top: `${object.box.yPercent}%`,
          width: `${object.box.widthPercent}%`,
          height: `${object.box.heightPercent}%`,
        }}
        onMouseDown={(event) => {
          event.stopPropagation();
          setSelectedObjectId(object.id);
        }}
      >
        <div
          onMouseDown={(event) => startMove(event, object)}
          className={[
            "group relative h-full w-full cursor-move select-none rounded-lg bg-white/70 text-slate-950 shadow-[0_10px_24px_rgba(79,70,229,0.14)] backdrop-blur-[1px] transition",
            object.kind === "whiteout" ? "bg-white" : "",
            isSelected
              ? "border border-indigo-500 ring-4 ring-indigo-100"
              : "border border-indigo-300/55 hover:border-indigo-400",
          ].join(" ")}
          title="Drag to move"
        >
          <div className="flex h-full w-full items-center justify-center overflow-hidden p-1">
            {renderObjectContent(object)}
          </div>

          {isSelected && (
            <div
              data-fill-selection-controls
              className={[
                "absolute left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-slate-200 bg-white p-1 shadow-[0_10px_28px_rgba(15,23,42,0.16)]",
                object.box.yPercent < 9
                  ? "top-full mt-3"
                  : "bottom-full mb-3",
              ].join(" ")}
            >
              <div
                onMouseDown={(event) => startMove(event, object)}
                className="flex h-6 cursor-move items-center gap-1 rounded-full bg-indigo-50 px-2 text-[10px] font-bold text-indigo-700"
                title="Drag to move"
              >
                <Grip size={11} />
                Move
              </div>
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  duplicateSelectedObject();
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full text-indigo-700 hover:bg-indigo-50"
                title="Duplicate"
                aria-label="Duplicate selected field"
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  deleteSelectedObject();
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full text-red-600 hover:bg-red-50"
                title="Delete"
                aria-label="Delete selected field"
              >
                <Trash2 size={12} />
              </button>
            </div>
          )}

          {isSelected && (
            <>
              {(["nw", "ne", "sw", "se"] as const).map((handle) => {
                const positionClass =
                  handle === "nw"
                    ? "-left-3 -top-3"
                    : handle === "ne"
                      ? "-right-3 -top-3"
                      : handle === "sw"
                        ? "-bottom-3 -left-3"
                        : "-bottom-3 -right-3";

                return (
                  <button
                    key={handle}
                    type="button"
                    onMouseDown={(event) => startResize(event, object, handle)}
                    className={`absolute ${positionClass} h-3.5 w-3.5 rounded-full border-2 border-white bg-indigo-600 shadow-md`}
                    title={
                      isProportionalFillSignMarkKind(object.kind)
                        ? "Resize proportionally"
                        : "Resize"
                    }
                  />
                );
              })}
            </>
          )}
        </div>
      </div>
    );
  }

  function renderToolbarButton(item: (typeof TOOLBAR_ITEMS)[number]) {
    const Icon = item.icon;
    const isActive = activeTool === item.mode;

    return (
      <button
        key={item.mode}
        type="button"
        onClick={() => {
          setActiveTool(item.mode);
          setSelectedObjectId(null);

          if (item.mode === "image" && !objectImage) {
            setStatus("Import an image, then click the PDF page to place it.");
          } else if (item.mode === "signature") {
            setStatus("Choose typed, drawn, or uploaded signature, then click the PDF page.");
          } else if (item.mode === "select") {
            setStatus("Select mode active. Click any added field to move, resize, duplicate, or delete it.");
          } else {
            setStatus(`${item.label} tool active. Click the PDF page to place it.`);
          }
        }}
        className={[
          "inline-flex h-10 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition",
          isActive
            ? "border-[var(--violet-600)] bg-[var(--violet-600)] text-white shadow-[0_12px_28px_rgba(101,80,232,0.22)]"
            : "border-[var(--border-light)] bg-white text-[var(--text-secondary)] hover:border-[var(--border-focus)] hover:bg-[var(--violet-50)] hover:text-[var(--violet-600)]",
        ].join(" ")}
      >
        <Icon size={16} />
        <span className="hidden sm:inline">{item.label}</span>
      </button>
    );
  }

  function renderToolbarGroup(
    label: string,
    modes: ToolMode[],
    compact = false
  ) {
    return (
      <div className="flex items-center gap-1.5 rounded-2xl border border-[var(--border-light)] bg-white p-1 shadow-[0_10px_28px_rgba(15,23,42,0.04)]">
        {!compact && (
          <span className="hidden px-2 text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--text-muted)] xl:inline">
            {label}
          </span>
        )}

        {TOOLBAR_ITEMS.filter((item) => modes.includes(item.mode)).map(
          renderToolbarButton
        )}
      </div>
    );
  }

  const statusIsError =
    status.toLowerCase().includes("unable") ||
    status.toLowerCase().includes("valid") ||
    status.toLowerCase().includes("failed") ||
    status.toLowerCase().includes("first") ||
    status.toLowerCase().includes("before export");

  return (
    <>
      <Header />

      <main className="min-h-screen bg-[var(--bg-base)] text-[var(--text-primary)]">
        <section className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6 lg:px-8">
          <input
            ref={pdfInputRef}
            type="file"
            accept="application/pdf"
            className="hidden"
            onChange={(event) => handlePdfFile(event.target.files?.[0])}
          />

          <input
            ref={signatureImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/jpg,image/webp"
            className="hidden"
            onChange={(event) =>
              handleImageFile(event.target.files?.[0], "signature")
            }
          />

          <input
            ref={objectImageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/jpg,image/webp"
            className="hidden"
            onChange={(event) =>
              handleImageFile(event.target.files?.[0], "object")
            }
          />

          <div className="mb-4 flex flex-col gap-3 rounded-[1.4rem] border border-[var(--border-light)] bg-white px-4 py-4 shadow-[0_18px_55px_rgba(101,80,232,0.07)] lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--violet-50)] text-[var(--violet-600)]">
                <FileSignature size={21} />
              </div>

              <div className="min-w-0">
                <div className="display-font text-xl font-bold tracking-[-0.025em] text-[var(--text-primary)] sm:text-2xl">
                  Fill & Sign PDF
                </div>
                <p className="mt-1 max-w-3xl text-sm leading-6 text-[var(--text-secondary)]">
                  Add text, signatures, dates, marks, whiteout blocks, and images directly on your PDF. Whiteout only covers content; use Redact to remove private information.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => pdfInputRef.current?.click()}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[var(--border-light)] bg-white px-4 text-sm font-bold text-[var(--violet-600)] transition hover:border-[var(--border-focus)] hover:bg-[var(--violet-50)]"
              >
                <Upload size={16} />
                Upload PDF
              </button>

              <button
                type="button"
                onClick={handleExport}
                disabled={
                  busy || !file || (objects.length === 0 && formFields.length === 0)
                }
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--violet-600)] px-4 text-sm font-bold text-white shadow-[0_14px_30px_rgba(101,80,232,0.22)] transition hover:bg-[var(--violet-500)] disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {busy ? (
                  <>
                    <Loader2 className="animate-spin" size={16} />
                    Processing
                  </>
                ) : (
                  <>
                    <Download size={16} />
                    Export PDF
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="rounded-[1.45rem] border border-[var(--border-light)] bg-white shadow-[0_22px_70px_rgba(101,80,232,0.08)]">
            <div className="border-b border-[var(--border-light)] bg-slate-50/70 px-4 py-3 sm:px-5 lg:px-6">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                  <div className="flex flex-wrap gap-2">
                    {renderToolbarGroup("Move", ["select"], true)}
                    {renderToolbarGroup("Text", ["text"], true)}
                    {renderToolbarGroup("Sign", ["signature"], true)}
                    {renderToolbarGroup("Date", ["date"], true)}
                    {renderToolbarGroup("Marks", ["check", "cross", "dot"], true)}
                    {renderToolbarGroup("Tools", ["whiteout", "image"], true)}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={addActiveToolToDefaultSpot}
                      disabled={!canPlaceCurrentTool}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[var(--violet-600)] px-3 text-sm font-bold text-white transition hover:bg-[var(--violet-500)] disabled:cursor-not-allowed disabled:bg-slate-300"
                    >
                      <Plus size={16} />
                      Add to page
                    </button>

                    <button
                      type="button"
                      onClick={undoLastChange}
                      disabled={history.length === 0}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[var(--border-light)] bg-white px-3 text-sm font-semibold text-[var(--text-secondary)] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Undo2 size={16} />
                      Undo
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setMoreOpen((current) => !current)}
                        className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[var(--border-light)] bg-white px-3 text-sm font-semibold text-[var(--text-secondary)] transition hover:bg-slate-50"
                      >
                        <MoreHorizontal size={16} />
                        More
                        <ChevronDown size={14} />
                      </button>

                      {moreOpen && (
                        <div className="absolute right-0 z-50 mt-2 w-64 rounded-2xl border border-[var(--border-light)] bg-white p-2 shadow-[0_24px_70px_rgba(15,23,42,0.14)]">
                          <button
                            type="button"
                            onClick={addSignatureToAllPages}
                            disabled={!file}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--violet-50)] hover:text-[var(--violet-600)] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Copy size={15} />
                            Add signature to all pages
                          </button>

                          <button
                            type="button"
                            onClick={clearObjects}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-[var(--text-secondary)] hover:bg-slate-50"
                          >
                            <RotateCcw size={15} />
                            Clear added fields
                          </button>

                          <button
                            type="button"
                            onClick={clearPdf}
                            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-red-700 hover:bg-red-50"
                          >
                            <Trash2 size={15} />
                            Remove PDF
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setHelpOpen((current) => !current)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-light)] bg-white text-[var(--text-secondary)] transition hover:bg-slate-50"
                        title="Help"
                      >
                        <HelpCircle size={17} />
                      </button>

                      {helpOpen && (
                        <div className="absolute right-0 z-50 mt-2 w-72 rounded-2xl border border-[var(--border-light)] bg-white p-4 text-sm font-medium leading-6 text-[var(--text-secondary)] shadow-[0_24px_70px_rgba(15,23,42,0.14)]">
                          Choose a tool, click the PDF page to place it, then use Select mode to move or resize. Press Delete to remove the selected field. Ctrl+Z works for undo.
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {formFields.length > 0 && (
                  <details
                    open
                    className="rounded-2xl border border-[var(--border-light)] bg-white p-3"
                  >
                    <summary className="cursor-pointer text-sm font-bold text-[var(--text-primary)]">
                      Fill existing PDF form fields ({formFields.length})
                    </summary>
                    <p className="mt-2 text-xs font-semibold leading-5 text-[var(--text-muted)]">
                      These controls update the PDF&apos;s existing AcroForm fields. Signature placeholders are listed, but this tool does not create cryptographic digital signatures.
                    </p>

                    <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {formFields.map((field) => {
                        const value = formValues[field.name] ?? field.value;
                        const label = (
                          <span className="flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                            <span className="truncate">{field.name}</span>
                            <span>{field.kind}</span>
                          </span>
                        );

                        if (field.kind === "checkbox") {
                          return (
                            <label
                              key={field.name}
                              className="flex items-center gap-3 rounded-xl border border-[var(--border-light)] p-3 text-sm font-semibold"
                            >
                              <input
                                type="checkbox"
                                checked={typeof value === "boolean" && value}
                                onChange={(event) =>
                                  updateFormValue(field.name, event.target.checked)
                                }
                                disabled={busy || field.readOnly}
                              />
                              <span className="min-w-0 flex-1">{label}</span>
                            </label>
                          );
                        }

                        if (
                          field.kind === "radio" ||
                          field.kind === "dropdown"
                        ) {
                          const selected = Array.isArray(value)
                            ? value[0] ?? ""
                            : typeof value === "string"
                              ? value
                              : "";
                          return (
                            <label key={field.name} className="block">
                              {label}
                              <select
                                value={selected}
                                onChange={(event) =>
                                  updateFormValue(field.name, event.target.value)
                                }
                                disabled={busy || field.readOnly}
                                className="mt-2 h-11 w-full rounded-xl border border-[var(--border-light)] bg-white px-3 text-sm font-semibold outline-none focus:border-[var(--border-focus)]"
                              >
                                <option value="">Select an option</option>
                                {field.options.map((option) => (
                                  <option key={option} value={option}>
                                    {option}
                                  </option>
                                ))}
                              </select>
                            </label>
                          );
                        }

                        if (field.kind === "text") {
                          return (
                            <label key={field.name} className="block">
                              {label}
                              <input
                                value={typeof value === "string" ? value : ""}
                                onChange={(event) =>
                                  updateFormValue(field.name, event.target.value)
                                }
                                disabled={busy || field.readOnly}
                                className="mt-2 h-11 w-full rounded-xl border border-[var(--border-light)] bg-white px-3 text-sm font-semibold outline-none focus:border-[var(--border-focus)]"
                              />
                            </label>
                          );
                        }

                        return (
                          <div
                            key={field.name}
                            className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold leading-5 text-amber-800"
                          >
                            {label}
                            <div className="mt-2">
                              {field.kind === "signature"
                                ? "Signature placeholder detected. Add a visual signature overlay if appropriate; no certificate-based signing is performed."
                                : "This form field structure is listed but cannot be edited safely in this browser workflow."}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      <label className="flex items-start gap-3 rounded-xl border border-[var(--border-light)] p-3 text-xs font-semibold leading-5 text-[var(--text-secondary)]">
                        <input
                          type="radio"
                          name="form-export-mode"
                          checked={formMode === "preserve"}
                          onChange={() => setFormMode("preserve")}
                          disabled={busy}
                          className="mt-1"
                        />
                        <span>
                          <strong className="block text-[var(--text-primary)]">
                            Preserve interactive fields
                          </strong>
                          Keep the AcroForm editable after export where pdf-lib supports it.
                        </span>
                      </label>
                      <label className="flex items-start gap-3 rounded-xl border border-[var(--border-light)] p-3 text-xs font-semibold leading-5 text-[var(--text-secondary)]">
                        <input
                          type="radio"
                          name="form-export-mode"
                          checked={formMode === "flatten"}
                          onChange={() => setFormMode("flatten")}
                          disabled={busy}
                          className="mt-1"
                        />
                        <span>
                          <strong className="block text-[var(--text-primary)]">
                            Flatten fields deliberately
                          </strong>
                          Convert field appearances to page content so they are no longer editable.
                        </span>
                      </label>
                    </div>
                  </details>
                )}

                {activeTool === "signature" && (
                  <div className="rounded-2xl border border-[var(--border-light)] bg-white p-3">
                    <div className="grid gap-3 lg:grid-cols-[1fr_1fr_1.3fr]">
                      <div>
                        <div className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                          Signature type
                        </div>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {(["typed", "drawn", "uploaded"] as const).map((source) => (
                            <button
                              key={source}
                              type="button"
                              onClick={() => setSignatureSource(source)}
                              className={[
                                "rounded-xl border px-3 py-2 text-sm font-bold capitalize transition",
                                signatureSource === source
                                  ? "border-[var(--violet-600)] bg-[var(--violet-600)] text-white"
                                  : "border-[var(--border-light)] bg-white text-[var(--text-secondary)] hover:bg-[var(--violet-50)]",
                              ].join(" ")}
                            >
                              {source}
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className="block">
                        <span className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                          Typed signature
                        </span>
                        <input
                          value={signerName}
                          onChange={(event) => setSignerName(event.target.value)}
                          className="mt-2 h-11 w-full rounded-xl border border-[var(--border-light)] bg-white px-3 text-sm font-bold text-[var(--text-primary)] outline-none transition focus:border-[var(--border-focus)] focus:ring-4 focus:ring-[rgba(101,80,232,0.12)]"
                          placeholder="Enter name"
                        />
                      </label>

                      <div>
                        <div className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                          Draw / upload
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <canvas
                            ref={drawCanvasRef}
                            width={360}
                            height={110}
                            onPointerDown={startDrawing}
                            onPointerMove={drawSignature}
                            onPointerUp={stopDrawing}
                            onPointerCancel={stopDrawing}
                            className="h-[88px] flex-1 touch-none rounded-xl border border-dashed border-[var(--border-focus)] bg-white"
                          />
                          <div className="flex min-w-[140px] flex-row gap-2 sm:flex-col">
                            <button
                              type="button"
                              onClick={clearDrawnSignature}
                              className="flex-1 rounded-xl border border-[var(--border-light)] bg-white px-3 py-2 text-xs font-bold text-[var(--text-secondary)] hover:bg-slate-50"
                            >
                              Clear draw
                            </button>
                            <button
                              type="button"
                              onClick={() => signatureImageInputRef.current?.click()}
                              className="flex-1 rounded-xl border border-[var(--border-focus)] bg-[var(--violet-50)] px-3 py-2 text-xs font-bold text-[var(--violet-600)] hover:bg-[var(--violet-100)]"
                            >
                              Upload sign
                            </button>
                            {signatureSource === "uploaded" && signatureImage ? (
                              <span className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700">
                                <CheckCircle2 size={14} /> Uploaded · transparent
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 border-t border-[var(--border-light)] pt-4">
                      {signatureLibraryAvailable ? (
                        <>
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                            <label className="min-w-0 flex-1">
                              <span className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                                Save for your account
                              </span>
                              <input
                                value={signatureLabel}
                                onChange={(event) => setSignatureLabel(event.target.value)}
                                maxLength={60}
                                className="mt-2 h-10 w-full rounded-xl border border-[var(--border-light)] px-3 text-sm font-semibold outline-none focus:border-[var(--border-focus)] focus:ring-4 focus:ring-[rgba(101,80,232,0.12)]"
                                placeholder="Signature label"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => void saveCurrentSignature()}
                              disabled={signatureLibraryBusy}
                              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[var(--violet-600)] px-4 text-sm font-bold text-white hover:bg-[var(--violet-500)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {signatureLibraryBusy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                              Save signature
                            </button>
                          </div>

                          {savedSignatures.length > 0 ? (
                            <div className="mt-4">
                              <div className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                                Saved signatures ({savedSignatures.length}/12)
                              </div>
                              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                {savedSignatures.map((signature) => (
                                  <div key={signature.id} className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--border-light)] bg-slate-50 p-2">
                                    <button
                                      type="button"
                                      onClick={() => void selectSavedSignature(signature)}
                                      disabled={signatureLibraryBusy}
                                      className="flex min-w-0 flex-1 items-center gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-100"
                                    >
                                      <span className="flex h-10 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white px-1 text-sm font-semibold italic text-indigo-700">
                                        {signature.previewUrl ? (
                                          <NextImage
                                            src={signature.previewUrl}
                                            alt=""
                                            width={64}
                                            height={36}
                                            unoptimized
                                            className="max-h-9 max-w-full object-contain"
                                          />
                                        ) : (
                                          <span className="truncate">{signature.text}</span>
                                        )}
                                      </span>
                                      <span className="truncate text-xs font-bold text-[var(--text-primary)]">
                                        {signature.label}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void deleteSavedSignature(signature)}
                                      disabled={signatureLibraryBusy}
                                      aria-label={`Delete ${signature.label}`}
                                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-100"
                                    >
                                      <Trash2 size={15} />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <p className="mt-3 text-xs font-medium text-[var(--text-muted)]">
                              Save up to 12 typed, drawn, or uploaded signatures for reuse.
                            </p>
                          )}
                        </>
                      ) : (
                        <a href="/login?next=/tools/fill-sign" className="text-sm font-bold text-[var(--violet-600)] hover:underline">
                          Sign in to save and reuse multiple signatures
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {activeTool === "text" && (
                  <div className="grid gap-3 rounded-2xl border border-[var(--border-light)] bg-white p-3 md:grid-cols-[1fr_180px_180px]">
                    <label>
                      <span className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                        Text
                      </span>
                      <input
                        value={textValue}
                        onChange={(event) => setTextValue(event.target.value)}
                        className="mt-2 h-11 w-full rounded-xl border border-[var(--border-light)] px-3 text-sm font-bold outline-none transition focus:border-[var(--border-focus)] focus:ring-4 focus:ring-[rgba(101,80,232,0.12)]"
                        placeholder="Enter text"
                      />
                    </label>

                    <label>
                      <span className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                        Style
                      </span>
                      <select
                        value={textStyle}
                        onChange={(event) => {
                          const nextStyle = TEXT_STYLES.find(
                            (style) => style.value === event.target.value,
                          );
                          if (nextStyle) setTextStyle(nextStyle.value);
                        }}
                        className="mt-2 h-11 w-full rounded-xl border border-[var(--border-light)] px-3 text-sm font-bold outline-none transition focus:border-[var(--border-focus)] focus:ring-4 focus:ring-[rgba(101,80,232,0.12)]"
                      >
                        {TEXT_STYLES.map((style) => (
                          <option key={style.value} value={style.value}>
                            {style.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      <span className="flex justify-between text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                        Size <span>{fontSize}px</span>
                      </span>
                      <input
                        type="range"
                        min={9}
                        max={42}
                        value={fontSize}
                        onChange={(event) => setFontSize(Number(event.target.value))}
                        className="mt-4 w-full"
                      />
                    </label>
                  </div>
                )}

                {activeTool === "image" && (
                  <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border-light)] bg-white p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-sm font-semibold text-[var(--text-secondary)]">
                      {objectImage
                        ? `Selected image: ${objectImage.fileName}`
                        : "Import an image, then click the PDF page to place it."}
                    </div>
                    <button
                      type="button"
                      onClick={() => objectImageInputRef.current?.click()}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[var(--border-focus)] bg-[var(--violet-50)] px-3 text-sm font-bold text-[var(--violet-600)] hover:bg-[var(--violet-100)]"
                    >
                      <ImageIcon size={16} />
                      Import image
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="px-4 py-4 sm:px-5 lg:px-6">
              {previews.length > 0 && (
                <div className="mb-4 flex items-center gap-3 overflow-x-auto rounded-2xl border border-[var(--border-light)] bg-slate-50 p-3">
                  {previews.map((preview) => {
                    const count = objects.filter(
                      (object) => object.pageNumber === preview.pageNumber
                    ).length;

                    return (
                      <button
                        key={preview.pageNumber}
                        type="button"
                        onClick={() => selectPage(preview.pageNumber)}
                        className={[
                          "min-w-[94px] overflow-hidden rounded-xl border bg-white text-left shadow-sm transition",
                          activePageNumber === preview.pageNumber
                            ? "border-[var(--violet-600)] ring-4 ring-[rgba(101,80,232,0.12)]"
                            : "border-[var(--border-light)] hover:border-[var(--border-focus)]",
                        ].join(" ")}
                      >
                        <div className="flex items-center justify-between px-2 py-1.5 text-[11px] font-bold text-[var(--text-secondary)]">
                          <span>Page {preview.pageNumber}</span>
                          {count > 0 && (
                            <span className="rounded-full bg-[var(--violet-50)] px-1.5 py-0.5 text-[10px] text-[var(--violet-600)]">
                              {count}
                            </span>
                          )}
                        </div>
                        <div className="bg-slate-100 p-1.5">
                          <img
                            src={preview.previewUrl}
                            alt={`Page ${preview.pageNumber}`}
                            className="mx-auto max-h-24 rounded border border-[var(--border-light)] bg-white"
                            draggable={false}
                          />
                        </div>
                      </button>
                    );
                  })}

                  {pageCount > previews.length && (
                    <div className="min-w-[150px] rounded-xl border border-dashed border-[var(--border-light)] bg-white p-3 text-xs font-semibold leading-5 text-[var(--text-muted)]">
                      Showing first {previews.length} page previews. Export still applies fields added to all pages.
                    </div>
                  )}
                </div>
              )}

              <div
                onDrop={(event) => {
                  event.preventDefault();
                  handlePdfFile(event.dataTransfer.files?.[0]);
                }}
                onDragOver={(event) => event.preventDefault()}
                className="flex min-h-[680px] items-start justify-center overflow-auto rounded-[1.35rem] border border-[var(--border-light)] bg-[linear-gradient(135deg,#f8fafc_0%,#eef2ff_100%)] p-4 sm:p-6"
              >
                {busy && previews.length === 0 ? (
                  <div className="mt-28 inline-flex items-center gap-2 rounded-2xl bg-white px-5 py-4 text-sm font-bold text-[var(--text-secondary)] shadow-sm">
                    <Loader2 className="animate-spin text-[var(--violet-600)]" size={18} />
                    Rendering PDF
                  </div>
                ) : !activePreview ? (
                  <button
                    type="button"
                    onClick={() => pdfInputRef.current?.click()}
                    className="mt-20 w-full max-w-xl rounded-[1.7rem] border-2 border-dashed border-[var(--border-focus)] bg-white p-8 text-center shadow-[0_20px_55px_rgba(101,80,232,0.08)] transition hover:bg-[var(--violet-50)]"
                  >
                    <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-[var(--violet-50)] text-[var(--violet-600)]">
                      <PenLine size={30} />
                    </div>

                    <div className="display-font mt-5 text-2xl font-bold tracking-[-0.03em] text-[var(--text-primary)]">
                      Upload a PDF to start
                    </div>

                    <p className="mx-auto mt-2 max-w-md text-sm font-medium leading-6 text-[var(--text-secondary)]">
                      Drop your file here or choose a PDF. Your document stays in the browser while you add fields and export.
                    </p>

                    <div className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--violet-600)] px-4 text-sm font-bold text-white shadow-[0_14px_30px_rgba(101,80,232,0.22)]">
                      <Upload size={16} />
                      Choose PDF
                    </div>
                  </button>
                ) : (
                  <div
                    ref={activePageRef}
                    className="relative inline-block select-none rounded bg-white shadow-[0_28px_80px_rgba(15,23,42,0.22)]"
                    onMouseDown={handlePageMouseDown}
                  >
                    <img
                      src={activePreview.previewUrl}
                      alt={`Active page ${activePageNumber}`}
                      className="block max-h-[980px] max-w-full rounded bg-white"
                      draggable={false}
                    />

                    {activePageObjects.map(renderFillObject)}
                  </div>
                )}
              </div>

              <div
                className={[
                  "mt-3 flex flex-col gap-2 rounded-2xl border px-4 py-3 text-sm font-semibold sm:flex-row sm:items-center sm:justify-between",
                  statusIsError
                    ? "border-red-100 bg-red-50 text-red-700"
                    : "border-[var(--border-focus)] bg-[var(--violet-50)] text-[var(--violet-700)]",
                ].join(" ")}
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={16} />
                  {status}
                </div>
                <div className="text-xs font-bold text-[var(--text-muted)]">
                  {file
                    ? `${pageCount} page${pageCount > 1 ? "s" : ""} • ${
                        objects.length
                      } overlay${objects.length !== 1 ? "s" : ""} • ${
                        formFields.length
                      } existing form field${formFields.length !== 1 ? "s" : ""}`
                    : "No PDF loaded"}
                </div>
              </div>
            </div>
          </div>
        </section>

        {selectedObject && (
          <div className="mx-auto mb-8 w-[calc(100%-2rem)] max-w-5xl rounded-2xl border border-[var(--border-focus)] bg-white p-3 shadow-[0_12px_36px_rgba(15,23,42,0.10)]">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                  Selected
                </div>
                <div className="truncate text-sm font-bold text-[var(--text-primary)]">
                  {getObjectLabel(selectedObject.kind)} on page{" "}
                  {selectedObject.pageNumber}
                </div>
              </div>

              {(selectedObject.kind === "text" ||
                selectedObject.kind === "date" ||
                (selectedObject.kind === "signature" && !selectedObject.image)) && (
                <input
                  value={selectedObject.text}
                  onChange={(event) =>
                    updateSelectedObject((object) => ({
                      ...object,
                      text: event.target.value,
                    }))
                  }
                  className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--border-light)] px-3 text-sm font-bold outline-none transition focus:border-[var(--border-focus)] focus:ring-4 focus:ring-[rgba(101,80,232,0.12)] lg:max-w-md"
                />
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => resizeSelectedObject("smaller")}
                  className="h-10 rounded-xl border border-[var(--border-light)] bg-white px-3 text-sm font-bold text-[var(--text-secondary)] hover:bg-slate-50"
                >
                  Smaller
                </button>
                <button
                  type="button"
                  onClick={() => resizeSelectedObject("bigger")}
                  className="h-10 rounded-xl border border-[var(--border-light)] bg-white px-3 text-sm font-bold text-[var(--text-secondary)] hover:bg-slate-50"
                >
                  Bigger
                </button>
                <button
                  type="button"
                  onClick={duplicateSelectedObject}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border-focus)] bg-[var(--violet-50)] px-3 text-sm font-bold text-[var(--violet-600)] hover:bg-[var(--violet-100)]"
                >
                  <Copy size={15} />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={deleteSelectedObject}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-red-100 bg-red-50 px-3 text-sm font-bold text-red-700 hover:bg-red-100"
                >
                  <Trash2 size={15} />
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </>
  );
}
