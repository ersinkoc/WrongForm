# 0061 — Aranabilir Combobox

Durum: Kabul edildi

## Bağlam

Radix Select bir açılır seçim düğmesidir. Radix Primitives kataloğunda düzenlenebilir Combobox bulunmuyor. Form düzenleyicisi ve admin ekranları seçenekleri metinle filtreleyebilmelidir.

## Karar

Yerel `Input` ve WAI-ARIA listbox örüntüsü kullan. Klavye gezinmesi `aria-activedescendant` ile girdide odağı korur. Arama metni geçici tutulur, form değeri yalnız seçenek seçildiğinde değişir. Açılır liste mevcut tema ve yön kapsamında kalır.

## Sonuçlar

Combobox `Field` ile kullanılabilir. Klavye, fare, form reset ve zorunlu seçim gerçek tarayıcı testleriyle doğrulanabilir.

Kaynak [WAI-ARIA Combobox örüntüsü](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/).
