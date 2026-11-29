// Builds public/images/examples/metadata-sample.jpg — the metadata-report
// tool's example file (data-shipsite-example). The base photograph is the
// site's Pexels-licensed sample (see lib/site-config.json assetPlan:
// gallery-prints, Viktoria Alipatova via Pexels, pexels-license); this script
// re-encodes it as a JPEG and writes a real EXIF block (camera, dates, GPS)
// plus an XMP APP1 segment so the report has genuine segments to read. The
// EXIF values are demo values added here, not the original photo's metadata —
// the tool's credit line on the page says exactly that.
//
// Run once: node scripts/make-metadata-sample.mjs
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const piexif = require("piexifjs");

const root = dirname(fileURLToPath(import.meta.url)) + "/..";
const src = join(root, "public/images/gallery-prints.png");
const outDir = join(root, "public/images/examples");
const out = join(outDir, "metadata-sample.jpg");
mkdirSync(outDir, { recursive: true });

// 1. base JPEG: real photo, downscaled, no inherited metadata
const base = await sharp(src)
  .resize(1600, null, { withoutEnlargement: true })
  .jpeg({ quality: 84, mozjpeg: true })
  .toBuffer();
const dataUri = "data:image/jpeg;base64," + base.toString("base64");

// 2. EXIF: standard camera IFDs the tool parses (Make 0x010f, Model 0x0110,
//    Software 0x0131, ModifyDate 0x0132, DateTimeOriginal 0x9003, GPS IFD)
const zeroPad = (n) => String(n).padStart(2, "0");
const gpsToDeg = (v) => {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = Math.round(((a - d) * 60 - m) * 60 * 100) / 100;
  return [[d, 1], [m, 1], [Math.round(s * 100), 100]];
};
const exifObj = {
  "0th": {
    [piexif.ImageIFD.Make]: "Canon",
    [piexif.ImageIFD.Model]: "Canon EOS R6",
    [piexif.ImageIFD.Software]: "Adobe Firefly",
    [piexif.ImageIFD.DateTime]: "2024:06:15 10:26:03",
  },
  Exif: {
    [piexif.ExifIFD.DateTimeOriginal]: "2024:06:15 10:24:31",
    [piexif.ExifIFD.DateTimeDigitized]: "2024:06:15 10:24:31",
  },
  GPS: {
    [piexif.GPSIFD.GPSVersionID]: [2, 3, 0, 0],
    [piexif.GPSIFD.GPSLatitudeRef]: "N",
    [piexif.GPSIFD.GPSLatitude]: gpsToDeg(37.7749),
    [piexif.GPSIFD.GPSLongitudeRef]: "W",
    [piexif.GPSIFD.GPSLongitude]: gpsToDeg(122.4194),
  },
};
const exifBytes = piexif.dump(exifObj);
const withExif = piexif.insert(exifBytes, dataUri);
const jpegBuf = Buffer.from(withExif.split(",")[1], "base64");

// 3. XMP APP1 segment (xmp:CreatorTool feeds the report's "modified with" row)
const xmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmp:CreatorTool="Adobe Firefly"
    xmp:CreateDate="2024-06-15T10:24:31">
   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">Film camera flat lay, sample photo for the metadata report demo</rdf:li></rdf:Alt></dc:description>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
const xmpHeader = Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1");
const xmpPayload = Buffer.from(xmp, "utf8");
const segLen = xmpHeader.length + xmpPayload.length + 2;
if (segLen > 0xffff) throw new Error("XMP segment too large");
const xmpSeg = Buffer.concat([
  Buffer.from([0xff, 0xe1, (segLen >> 8) & 0xff, segLen & 0xff]),
  xmpHeader,
  xmpPayload,
]);

// insert the XMP segment right after SOI (before the EXIF APP1)
const out1 = Buffer.concat([jpegBuf.subarray(0, 2), xmpSeg, jpegBuf.subarray(2)]);
writeFileSync(out, out1);

// 4. verify with the same library (independent round-trip read)
const reloaded = "data:image/jpeg;base64," + out1.toString("base64");
const parsed = piexif.load(reloaded);
const tags = {
  make: parsed["0th"][piexif.ImageIFD.Make],
  model: parsed["0th"][piexif.ImageIFD.Model],
  software: parsed["0th"][piexif.ImageIFD.Software],
  taken: parsed.Exif[piexif.ExifIFD.DateTimeOriginal],
  gpsLat: parsed.GPS[piexif.GPSIFD.GPSLatitude],
  gpsRef: parsed.GPS[piexif.GPSIFD.GPSLatitudeRef],
  xmpPresent: out1.indexOf(Buffer.from("ns.adobe.com/xap/1.0", "latin1")) >= 0,
};
console.log("wrote", out, out1.length, "bytes");
console.log(JSON.stringify(tags, null, 2));
