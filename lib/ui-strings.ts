// Every visitor-facing word the site's own code writes (tool labels, states,
// errors, aria-labels, chrome words) lives here by key. Pages pass
// uiStringsFor(language) to client tools as props; client components never
// hard-code copy and never import lib/site-config.
//
// Strings that need a value interpolated are static templates with {0}, {1}
// placeholders — filled with fmt() — because the strings object crosses the
// server → client boundary, where functions cannot be passed. Byte counts are
// formatted with the exported bytesShort() before being handed to a template.

export type UiStrings = {
  // -- chrome -------------------------------------------------------------
  skipToContent: string;
  menuOpen: string;
  menuClose: string;

  // -- erase tool: give ---------------------------------------------------
  toolTitle: string;
  choosePhoto: string;
  choosePhotoFirst: string;
  pickerOpenHint: string;
  dropNote: string;
  clearMask: string;
  readReportLink: string;
  changePhoto: string;
  dropHere: string;
  formatsLine: string;
  privacyLine: string;
  clearedNote: string;
  clearedLink: string;
  orDropNote: string;
  dropzoneLabel: string;
  moreToolsLine: string;
  moreToolsLink: string;
  faqTitle: string;
  faqTitleCheckout: string;
  contactNextTitle: string;
  contactNextBody: string;
  contactNextCta: string;
  modelNote: string;

  // -- erase tool: mask ---------------------------------------------------
  maskHint: string;
  // the mask step's completion hint (2026-12-30 patrol): shown once a real
  // brush or eraser stroke is on the mask and the run has not started;
  // {0} is the primary button's own label
  maskStrokeHint: string;
  autoDetect: string;
  autoDetectWorking: string;
  brush: string;
  rect: string;
  eraser: string;
  undo: string;
  brushSize: string;
  brushSizeValue: string;
  nothingMarked: string;

  // -- erase tool: run ----------------------------------------------------
  startReady: string;
  startNotReady: string;
  primaryWorking: string;
  resultUnchanged: string;
  working: string;
  workingElapsed: string;
  stagePrepare: string;
  stageDetect: string;
  stageModel: string;
  stageModelCached: string;
  stageInpaint: string;
  stageInpaintOne: string;
  stageExport: string;
  stepRead: string;
  stepModel: string;
  stepRepair: string;
  stepSave: string;
  eta: string;

  // -- erase tool: answer -------------------------------------------------
  resultTitle: string;
  compareHint: string;
  compareShowOriginal: string;
  compareShowClean: string;
  compareOriginal: string;
  compareCleanLabel: string;
  compareSliderHint: string;
  homeTrySample: string;
  homeSampleCredit: string;
  homeCompareNote: string;
  homeMetaQuiet: string;
  homeModeErase: string;
  homeModeMetadata: string;
  homeModeGroup: string;
  homeMetaLink: string;
  download: string;
  exportJpg: string;
  fixMore: string;
  startOver: string;
  resultMeta: string;
  metadataCleared: string;

  // -- erase tool: errors -------------------------------------------------
  errUnsupported: string;
  errDecode: string;
  errMemory: string;
  errInpaint: string;
  budgetSlow: string;
  budgetModel: string;
  errModel: string;
  retryHint: string;
  errNoChange: string;
  engineFallback: string;
  errExport: string;

  // -- tool run failure card (in-place reason + one-click retry) ----------
  // The failed run's visible exit: one line per reasonKey the tool loop can
  // end a run with (the failure catalogue's reasonKey → this copy), the
  // note shown while the automatic retry runs, its after-the-fact line, and
  // the retry button itself.
  failTitle: string;
  failUnsupportedFormat: string;
  failTooLarge: string;
  failTimeout: string;
  failNetwork: string;
  failProvider: string;
  failModelLoad: string;
  failStorage: string;
  failInvalidInput: string;
  failUnknown: string;
  failAutoRetryNote: string;
  failAutoRetried: string;
  retryRun: string;

  // -- metadata report ----------------------------------------------------
  reportTitle: string;
  reportRead: string;
  reportWorking: string;
  reportClean: string;
  reportNone: string;
  reportFileRow: string;
  reportFormatRow: string;
  reportSizeRow: string;
  reportModifiedRow: string;
  reportCameraRow: string;
  reportSoftwareRow: string;
  reportTakenRow: string;
  reportGpsRow: string;
  reportGpsPresent: string;
  reportGpsAbsent: string;
  reportCredentialsRow: string;
  reportCredentialsPresent: string;
  reportCredentialsAbsent: string;
  reportAiRow: string;
  reportAiPresent: string;
  reportAiAbsent: string;
  reportExportClean: string;
  reportExportWorking: string;
  reportExportDone: string;
  reportExportMeta: string;
  reportErrDecode: string;
  reportDownload: string;
  reportPrimary: string;
  reportAnother: string;
  reportChangePhoto: string;
  reportResultLine: string;

  // -- mask editor controls and result labels -------------------------------
  stageSession: string;
  stageDone: string;
  segBrush: string;
  segRect: string;
  segErase: string;
  sizeLabel: string;
  beforeLabel: string;
  afterLabel: string;
  providerWebgpu: string;
  providerWasm: string;

  // -- examples row ---------------------------------------------------------
  examplesLine: string;
  exampleDeskAlt: string;
  examplePrintsAlt: string;
  exampleMetadataAlt: string;
  examplesCredit: string;
  reportExamplesCredit: string;

  // -- cloud refine (the paid lane, one line) ------------------------------
  cloudRefineLine: string;
  cloudRefineCta: string;

  // -- pricing page ----------------------------------------------------------
  billingMonthly: string;
  billingYearly: string;
  planPopular: string;
  perMonth: string;
  priceThen: string;
  priceBilledYearly: string;
  firstMonthNote: string;
  saveLine: string;
  comingSoon: string;
  tableChecked: string;

  // -- contact form ----------------------------------------------------------
  contactFormTitle: string;
  contactEmailLabel: string;
  contactEmailPlaceholder: string;
  contactMessageLabel: string;
  contactMessagePlaceholder: string;
  contactSend: string;
  contactSending: string;
  contactSent: string;
  contactFailed: string;
  contactPrivacyNote: string;

  // -- checkout panel --------------------------------------------------------
  checkoutPanelTitle: string;
  checkoutComingSoon: string;
  checkoutRefundLink: string;
  checkoutOtherPlans: string;

  // -- account panel ---------------------------------------------------------
  accountPanelTitle: string;
  accountLoading: string;
  accountSignedOutTitle: string;
  accountSignedOutNote: string;
  accountSigninError: string;
  accountEmailLabel: string;
  accountPlanLabel: string;
  accountPlanFree: string;
  accountJobsLabel: string;
  accountResetsLabel: string;
  accountRenewsLabel: string;
  accountPeriodMonth: string;
  accountPeriodYear: string;
  accountCancelLink: string;
  accountSignOut: string;
  accountPanelError: string;
};

export const enUS: UiStrings = {
  skipToContent: "Skip to the tool",
  menuOpen: "Menu",
  menuClose: "Close",

  toolTitle: "Watermark eraser",
  choosePhoto: "Choose a photo",
  choosePhotoFirst: "Choose a photo first",
  pickerOpenHint: "Your file dialog is open — choose the photo you want to clean.",
  dropNote: "PNG, JPEG, WebP or BMP, up to 80 MP.",
  clearMask: "Clear mask",
  readReportLink: "Read metadata report",
  changePhoto: "Choose a different photo",
  dropHere: "Drop a photo here",
  formatsLine: "PNG, JPEG, WebP, BMP or HEIC",
  privacyLine: "Photos never leave your device — processing happens right in your browser.",
  clearedNote: "Photo cleared — want to confirm the metadata is clean too?",
  clearedLink: "Check it →",
  orDropNote: "or drop a photo here",
  dropzoneLabel: "Photo drop zone",
  moreToolsLine: "Check what else your photo reveals — EXIF, GPS and copyright metadata",
  moreToolsLink: "Open metadata check",
  faqTitle: "Questions about SynthID",
  contactNextTitle: "While you are here",
  faqTitleCheckout: "Questions about checkout",
  contactNextBody: "The eraser runs in your browser: drop in a photo, mark the watermark, download the clean copy. No account, nothing uploaded.",
  contactNextCta: "Erase a watermark now",
  modelNote:
    "First run loads the repair model once (103 MB, from this site) and keeps it on your device. After that it works offline.",

  maskHint: "Paint over the watermark to erase",
  maskStrokeHint: "Area painted — press {0} to continue.",
  autoDetect: "Auto-detect",
  autoDetectWorking: "Looking…",
  brush: "Brush",
  rect: "Rectangle",
  eraser: "Eraser",
  undo: "Undo",
  brushSize: "Brush size",
  brushSizeValue: "{0} px",
  nothingMarked: "Mark the watermark first — paint over it, or run Auto-detect.",

  startReady: "Remove the watermark",
  startNotReady: "Mark the watermark first",
  primaryWorking: "Removing the watermark…",
  resultUnchanged: "Nothing was marked — the copy matches the original.",
  working: "Removing…",
  workingElapsed: "{0}s so far",
  stagePrepare: "Reading the photo",
  stageDetect: "Looking for marks",
  stageModel: "Loading the repair model — {0} of {1} MB",
  stageModelCached: "Loading the repair model from your device",
  stageInpaint: "Rebuilding area {0} of {1}",
  stageInpaintOne: "Rebuilding the marked area",
  stageExport: "Preparing your clean copy",
  stepRead: "Read the photo",
  stepModel: "Load the model",
  stepRepair: "Rebuild the marked area",
  stepSave: "Save the result",
  eta: "About {0}s left",

  resultTitle: "Clean copy at {0}×{1}",
  compareHint: "Hold to see the original",
  compareShowOriginal: "Show original",
  compareShowClean: "Show clean copy",
  compareOriginal: "Compare with original",
  compareCleanLabel: "Clean copy",
  compareSliderHint: "Drag to compare the original with the clean copy — arrow keys work too",
  homeTrySample: "Try this sample",
  homeSampleCredit:
    "The clean copy is a real run of this site's on-device model on the CC0 sample shown — nothing staged.",
  homeCompareNote:
    "The CC0 sample with its date stamp in the middle of the image, the clean copy the on-device eraser rebuilt from it on the other — drag the handle to sweep between them.",
  homeModeErase: "Remove a watermark",
  homeModeMetadata: "Check metadata",
  homeModeGroup: "Tool mode",
  download: "Download result",
  exportJpg: "Export clean copy",
  fixMore: "Fix more areas",
  startOver: "Start over",
  resultMeta: "{0} before, {1} after — rebuilt in your browser, nothing uploaded.",
  metadataCleared: "Metadata removed by the export — pixels untouched.",

  errUnsupported: "This file can't be read as an image here — use PNG, JPEG, WebP or BMP.",
  errDecode: "This file can't be opened as an image. Try exporting it as PNG or JPEG and choosing it again.",
  errMemory: "This photo is larger than this device can handle. Try a smaller copy.",
  errInpaint: "The repair step failed on this photo. Try marking a smaller area and running it again.",
  budgetSlow:
    "This device needed longer than the time budget for the full repair, so the marked area was filled with nearby pixels instead. Mark a smaller area and run it again for the sharper result.",
  budgetModel:
    "The repair model did not finish loading in time, so the marked area was filled with nearby pixels instead. Run it again — the model loads once and is usually ready by then — for the sharper result.",
  errModel: "The repair model failed to load. Check your connection and run it again — it loads once.",
  retryHint: "Run it again",
  errNoChange: "The repair ran, but the marked area came back unchanged. Paint the mask wider over the mark, then run it again.",
  engineFallback: "The sharper engine pass didn't finish here — the marked area was rebuilt by the on-device repair pass instead.",
  errExport: "The clean copy could not be written as a download. Try the other format, then run it again.",

  failTitle: "This run didn't finish",
  failUnsupportedFormat: "This file can't be read as an image here — use PNG, JPEG, WebP or BMP (HEIC works too).",
  failTooLarge: "This photo is larger than this device can handle — try a copy under 80 megapixels.",
  failTimeout: "The run took too long and was stopped before it finished. Retrying often gets it through.",
  failNetwork: "The connection dropped mid-run. Check the network, then retry.",
  failProvider: "A processing step failed partway through. Retrying usually clears it.",
  failModelLoad: "The repair model didn't load in time. Retrying usually clears it — the model loads once and stays on the device.",
  failStorage: "This device's storage wasn't ready, so the run couldn't keep its work. Retrying usually works.",
  failInvalidInput: "The repair ran, but the marked area came back unchanged. Paint the mask wider over the mark, then retry.",
  failUnknown: "Something went wrong during the run. Retrying may help.",
  failAutoRetryNote: "That failure looks temporary — the run is retrying itself once, on the same photo…",
  failAutoRetried: "Already retried once automatically and it failed again. ",
  retryRun: "Retry this run",

  reportTitle: "Metadata report",
  reportPrimary: "Read metadata & remove it",
  reportAnother: "Check another photo",
  reportChangePhoto: "Choose another photo",
  reportResultLine: "Clean copy built in your browser — metadata removed, pixels untouched.",
  reportRead: "Read the metadata report",
  reportWorking: "Reading the file…",
  reportClean: "The free erase and the metadata report run on the visitor's device — nothing uploads unless you choose a paid cloud refine.",
  reportNone: "No metadata found — this file is already clean.",
  reportFileRow: "File",
  reportFormatRow: "Format",
  reportSizeRow: "Size",
  reportModifiedRow: "Edited with",
  reportCameraRow: "Camera",
  reportSoftwareRow: "Software",
  reportTakenRow: "Taken",
  reportGpsRow: "GPS location",
  reportGpsPresent: "Present — {0}",
  reportGpsAbsent: "Not present",
  reportCredentialsRow: "Content credentials (C2PA)",
  reportCredentialsPresent: "Present — see row below",
  reportCredentialsAbsent: "Not present",
  reportAiRow: "AI generator traces",
  reportAiPresent: "Found — {0}",
  reportAiAbsent: "None found",
  reportExportClean: "Export clean copy (pixels untouched)",
  reportExportWorking: "Exporting…",
  reportExportDone: "Clean copy exported — metadata removed, pixels untouched.",
  reportExportMeta: "Metadata removed on export — the picture is re-encoded without EXIF, GPS, XMP or C2PA data.",
  reportErrDecode: "This file can't be read as an image here.",
  reportDownload: "Download clean copy",

  stageSession: "Starting the repair engine",
  stageDone: "Done in {0}s — everything ran on this device",
  segBrush: "Brush",
  segRect: "Rectangle",
  segErase: "Eraser",
  sizeLabel: "Size",
  beforeLabel: "Original",
  afterLabel: "Clean copy · original resolution · metadata removed",
  providerWebgpu: "GPU-accelerated",
  providerWasm: "CPU engine",

  examplesLine: "No image? Try one:",
  exampleDeskAlt: "Sample photo with a date stamp",
  examplePrintsAlt: "Sample photo with a corner logo",
  exampleMetadataAlt: "Sample camera photo with EXIF",
  examplesCredit:
    "Sample photos: this site's own test images, dedicated to the public domain (CC0) — free for any use.",
  reportExamplesCredit:
    "Sample photo — a real camera shot with its EXIF intact: the report reads GPS, lens and timestamps straight from the file. Dedicated to the public domain (CC0).",
  homeMetaQuiet:
    "You can also read the metadata a photo carries. Try the sample:",
  homeMetaLink:
    "You can also read and remove a photo's metadata — EXIF, GPS, C2PA →",

  cloudRefineLine: "Cloud refine — sharper rebuilds on big marks. Coming soon.",
  cloudRefineCta: "Learn about cloud refine",

  billingMonthly: "Monthly",
  billingYearly: "Yearly",
  planPopular: "Recommended",
  perMonth: "/mo",
  priceThen: "then {0}/mo",
  priceBilledYearly: "billed {0} yearly",
  firstMonthNote: "first month, new customers only",
  saveLine: "save {0}%",
  comingSoon: "Coming soon",
  tableChecked: "Figures checked {0} against the billing system.",

  contactFormTitle: "Write to the owner",
  contactEmailLabel: "Your email",
  contactEmailPlaceholder: "you@example.com",
  contactMessageLabel: "Your message",
  contactMessagePlaceholder: "What you were doing, what you expected, and what you got.",
  contactSend: "Send the message",
  contactSending: "Sending…",
  contactSent: "Message received — we reply within a few business days.",
  contactFailed: "The message was not stored: {0}",
  contactPrivacyNote: "Stored only to answer you; ask and it is deleted.",

  checkoutPanelTitle: "Your plan",
  checkoutComingSoon: "When billing opens, this step confirms the plan and the total before any charge, and the refund policy below applies from the first payment.",
  checkoutRefundLink: "Refund and cancellation policy",
  checkoutOtherPlans: "Other plans",

  accountPanelTitle: "Your plan",
  accountLoading: "Checking your session…",
  accountSignedOutTitle: "No account yet",
  accountSignedOutNote: "The free tool needs no account — your photos never leave your browser. Paid plans are coming soon.",
  accountSigninError: "Sign-in did not complete. Try again, or write to us through the contact page.",
  accountEmailLabel: "Signed in as",
  accountPlanLabel: "Plan",
  accountPlanFree: "Free — the on-device tool, no billing",
  accountJobsLabel: "{0} of {1} cloud refine jobs left this month",
  accountResetsLabel: "Allowance resets {0}",
  accountRenewsLabel: "Renews {0}",
  accountPeriodMonth: "monthly",
  accountPeriodYear: "yearly",
  accountCancelLink: "Manage or cancel the plan",
  accountSignOut: "Sign out",
  accountPanelError: "The account service did not answer. Try again in a moment.",
};

/** Fill a template's {0}, {1}… placeholders. */
export function fmt(template: string, ...args: Array<string | number>): string {
  return template.replace(/\{(\d+)\}/g, (m, i) => {
    const v = args[Number(i)];
    return v === undefined ? m : String(v);
  });
}

/** Human-readable byte count, e.g. "1.2 MB". */
export function bytesShort(b: number): string {
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}

export function uiStringsFor(_language: string): UiStrings {
  return enUS;
}
