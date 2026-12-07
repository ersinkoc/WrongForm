# ADR 0657 — Mevcut form üzerinde AI düzenlemesini ölç

Durum: Kabul edildi

## Bağlam

Var olan 30 builder vakası boş taslaktan form üretmeyi ölçer. Düzenleme de aynı formun değiştirilmeyen alanlarını korumalıdır.

## Karar

30 ek vaka dolu bir taslakta etiket, zorunluluk, yerleşim, görünürlük, sayfa başlığı veya baskı ayarını değiştirir. Üretim AI öneri akışı kullanılır. Beklenen bütün taslak ile öneri karşılaştırılır. Kayıtlı ve referans sonuçlarında öneri geçerliliği ile beklenen davranış birbirinden ayrı ölçülür.

## Sonuçlar

Önceki 30 üretim vakası ölçülmeye devam eder. Üretim ve düzenleme birleşik 60 referans vaka oluşturur.
