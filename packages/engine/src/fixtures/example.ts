import type { FormSchema } from '@wrongform/schema'

// Normative §14 fixture.
export const exampleSchema = {
  "schemaVersion": 1,
  "settings": {
    "defaultLocale": "tr", "locales": ["tr", "en"], "mode": "wizard",
    "wizard": { "progress": "steps", "allowBack": true, "validateOnNext": true, "summaryPage": true },
    "saveAndResume": { "enabled": true, "emailLink": true, "ttlDays": 30 },
    "limits": { "onePer": "none" },
    "antiAbuse": { "pow": "low", "honeypot": true, "minFillSeconds": 3 },
    "statuses": [
      { "key": "new", "label": { "tr": "Yeni" }, "color": "blue", "final": false },
      { "key": "closed", "label": { "tr": "Kapandı" }, "color": "gray", "final": true }
    ],
    "analytics": { "enabled": true }
  },
  "pages": [
    { "id": "pg_01", "title": { "tr": "Kişisel bilgiler" }, "children": ["nd_01", "nd_02", "nd_03"],
      "next": [{ "when": "child_count == 0", "goto": "pg_03" }] },
    { "id": "pg_02", "title": { "tr": "Çocuklar" }, "children": ["nd_04"] },
    { "id": "pg_03", "title": { "tr": "Onay" }, "children": ["nd_07"] }
  ],
  "nodes": {
    "nd_01": { "id": "nd_01", "kind": "field", "type": "core-fields/radio", "typeVersion": 1, "key": "marital_status",
      "label": { "tr": "Medeni durum", "en": "Marital status" },
      "props": { "options": [{ "value": "single", "label": { "tr": "Bekar" } }, { "value": "married", "label": { "tr": "Evli" } }] },
      "layout": { "span": 6 }, "logic": { "required": true } },
    "nd_02": { "id": "nd_02", "kind": "field", "type": "core-fields/text", "typeVersion": 1, "key": "spouse_name",
      "label": { "tr": "Eşinizin adı" }, "props": {}, "layout": { "span": 6 },
      "logic": { "visible": "marital_status == 'married'", "required": "marital_status == 'married'" } },
    "nd_03": { "id": "nd_03", "kind": "field", "type": "core-fields/number", "typeVersion": 1, "key": "child_count",
      "label": { "tr": "Çocuk sayısı" }, "props": { "min": 0, "max": 10, "decimals": 0 }, "layout": { "span": 4 },
      "logic": { "default": "0" } },
    "nd_04": { "id": "nd_04", "kind": "repeat", "type": "core-fields/repeat", "typeVersion": 1, "key": "children",
      "label": { "tr": "Çocuklar" }, "props": { "min": 0, "max": 10, "count": "child_count", "itemLabel": { "tr": "Çocuk {{ $index + 1 }}" }, "display": "cards" },
      "layout": { "span": 12 }, "children": ["nd_05", "nd_06"] },
    "nd_05": { "id": "nd_05", "kind": "field", "type": "core-fields/text", "typeVersion": 1, "key": "name",
      "label": { "tr": "Ad" }, "props": {}, "layout": { "span": 6 }, "logic": { "required": true } },
    "nd_06": { "id": "nd_06", "kind": "field", "type": "core-fields/date", "typeVersion": 1, "key": "birth_date",
      "label": { "tr": "Doğum tarihi" }, "props": { "max": "$today" }, "layout": { "span": 6 } },
    "nd_07": { "id": "nd_07", "kind": "field", "type": "core-fields/checkbox", "typeVersion": 1, "key": "kvkk_consent",
      "props": { "text": { "tr": "[Aydınlatma metnini](https://ornek.com/kvkk) okudum, onaylıyorum." } },
      "layout": { "span": 12 }, "logic": { "required": true } }
  },
  "variables": [{ "name": "minor_children", "value": "count(filter(children, $item.birth_date > addYears($today, -18)))" }],
  "print": { "paper": "A4", "orientation": "portrait", "marginsMm": { "top": 15, "right": 15, "bottom": 15, "left": 15 }, "showEmpty": false, "showQr": true },
  "submit": { "confirmation": { "kind": "message", "title": { "tr": "Teşekkürler" }, "body": { "tr": "Başvuru no: {{ $submission.number }}" }, "showPdfDownload": true, "showEditLink": false } },
  "plugins": { "core-fields": "^1.0.0" }
} satisfies FormSchema
