# ADR 1693 — Yanlış tipli boş cevapları sunucuda denetle

Durum: Kabul edildi

## Bağlam

Alan tipi kendi `isEmpty` kuralını tanımlar. Onay kutusu `true` dışındaki her değeri boş sayar. Doğrulama boş değerde şema denetimini atladığı için, isteği elle hazırlayan biri isteğe bağlı bir onay kutusuna metin yazabiliyordu. Başka ifadeler bu metni dolu okuyordu ve hesaplanan alanlar değişebiliyordu.

Engine'in tarayıcı paketi 25.000 baytlık sınıra çok yakındır.

## Karar

- Denetim yalnız sunucunun kullandığı `@wrongform/engine/submission` girişindedir. Ortak doğrulama geçtikten sonra çalışır.
- Tipin boş saydığı, ama `valueSchema`'ya uymayan değer `core.value_invalid` ile reddedilir.
- `null`, boşluktan oluşan metin ve yapısal tiplerin nesne veya liste değerleri bu denetime girmez.
- Cevap ağacının JSON denetimi `v.json()` ile yapılır. Önceki özyinelemeli şema derin iç içe değerlerde çok uzun sürüyordu.

## Sonuçlar

Form arayüzü bu değerleri üretmediği için katılımcı bir fark görmez. Tarayıcı önizlemesi elle bozulmuş bir değeri kabul edebilir; sunucu reddeder. Tarayıcı paketi büyümez.
