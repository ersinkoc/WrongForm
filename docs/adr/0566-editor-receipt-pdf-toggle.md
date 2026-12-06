# ADR 0566 — Teşekkür PDF ayarının form editöründeki konumu

Durum: Kabul edildi

## Bağlam

Form sahibi, varsayılan onay mesajında PDF indirmeyi form tasarımına bağlı bir ayarla seçebilmeli.

## Karar

Baskı sekmesi, varsayılan onay mesajı türündeyken bir anahtar gösterir. Anahtar mevcut `form.set` işlemiyle `submit.confirmation.showPdfDownload` yaprağını değiştirir. İşlem normal form taslağıyla kaydedilir ve sonraki yayında etkinleşir.

## Sonuçlar

Varsayılan onay mesajının mevcut yazıları, koşullu teşekkür kuralları ve baskı şablonu seçimi korunur. Salt okunur editör ayarın değerini gösterir.
