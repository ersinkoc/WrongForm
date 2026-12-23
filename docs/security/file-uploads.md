# File upload policy

| Surface | Permitted type and extension | Maximum input |
| --- | --- | --- |
| Published form attachments and image fields | The form version and field set the allowed MIME types or extensions. The server verifies recognized formats from bytes and checks the result against the field rule. Image fields accept PNG, JPEG and WebP. A general field can accept an unknown format if its rule permits it. | The field limit, up to 2 GiB per file and 8 MiB per resumable request. |
| Drawn or signed images | PNG `.png` from the form capture controls. | One file up to 32 MiB per field and 8 MiB per resumable request. |
| Form media, theme media and image digitization | PNG `.png`, JPEG `.jpg`, `.jpeg`, `.jpe` or `.jfif`, and WebP `.webp`. | 8 MiB per image. Image digitization uses up to 10 pages with a limit of 8 million pixels per page. |
| PDF overlay source and PDF digitization | PDF `.pdf`. | 20 MiB per PDF. |
| DOCX digitization | Word OOXML `.docx`. | 8 MiB compressed; at most 10,000 entries and a 4 MiB central directory. Upload checks the declared 2 MiB ceiling for `word/document.xml` before storage. The extractor reads only that part, enforces the ceiling again and returns at most 64 KiB of text. |
| Form JSON import | The editor reads a local JSON file and sends the validated schema as JSON. The HTTP API receives structured data without a filename. | 1 MiB for the full create-form request. |
| Dataset import | UTF-8 CSV or JSON with typed rows. The HTTP API chooses the parser by content type and receives no filename. | 20 MiB for the full import request. |

Fixed-format private uploads require a matching filename suffix, declared media type and detected file type. A mismatch fails before storage. Names used for display are separate from server-generated storage keys. WrongForm stores binary files in private storage outside its static web directories. General ZIP attachments are stored as opaque bytes. DOCX response attachments used in AI text workflows go through the same bounded extractor as digitization. Structured imports are parsed for their data and do not publish the uploaded file as a download.

When ClamAV is configured, new files that pass validation remain in quarantine until the scanner returns a clean result. A failed connection leaves the file quarantined and schedules a retry. A rejected file is unavailable to recipients. The bundled scan profile sets limits of 2 GiB per stream and 2,047 MiB per file and scan. [Installation and scanner setup](../operations/self-hosting.md#private-file-storage-and-pdf-rendering)

Application-served downloads require the relevant session or a short-lived signed URL. An unknown attachment is served as `application/octet-stream` with download disposition. Application responses set `nosniff` and sandbox the file. Only selected image and PDF representations use inline disposition. [File API and access rules](../specs/07-api.md) · [File handling design](../specs/phases/phase-3-runtime-submissions.md#26-dosya-ve-depolama)

General file fields can accept SVG as a download. A stored SVG type or `.svg` or `.svgz` filename gets an application download link with `application/octet-stream` and attachment disposition. The downloaded bytes retain the original file content. [SVG download policy](../adr/1633-deliver-svg-attachments-as-opaque-downloads.md) Uploaded text and XML types without a stated character set are delivered the same way, because their encoding is not verified. [Text attachment decision](../adr/1668-deliver-unverified-text-as-opaque-bytes.md)
