# ADR 1453 — Author checkout field mappings in the builder

Durum: Kabul edildi

## Bağlam

The checkout contract stores required buyer inputs as a map to published field IDs. Authors need to select the fields in the same editor that sets the amount and description.

## Karar

An object property can declare the field-mapping control and localized labels for its slots. The editor offers sensitive text fields outside repeats and saves their stable IDs through the existing field options operation. Copying fields together remaps the destination IDs inside the copied set. References outside the set retain their IDs. The editor identifies stored references that are no longer available and allows authors to repair them. Draft checking and publishing validate the exact required slot set and the eligible sources. Conditional runtime visibility continues to be checked against the respondent's active path.

## Sonuçlar

Authors can configure checkout from the editor, and renaming a source field preserves its mapping. Invalid mappings are reported before publishing the form.
